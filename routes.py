"""HTTP routes shared by the editor and client galleries."""
import json
import re
from urllib.parse import parse_qs, quote, urlsplit
from zipfile import ZipFile

from studio import PUBLIC, Problem, check, dump


class ProjectRoutes:
    def respond(self,body,mime='application/json',status=200):
        if not isinstance(body,bytes):
            body=dump(body).encode()
        self.send_response(status)
        self.send_header('Content-Type',mime+'; charset=utf-8')
        self.send_header('Content-Length',str(len(body)))
        self.send_header('Cache-Control','no-store')
        self.end_headers()
        if self.command!='HEAD':
            self.wfile.write(body)

    def json_input(self,limit=4*1024*1024):
        check(self.headers.get_content_type()=='application/json','content_type',415)
        length=int(self.headers.get('Content-Length',0))
        check(0<length<=limit,'size',413)
        payload=json.loads(self.rfile.read(length))
        check(isinstance(payload,dict))
        return payload

    def send_asset(self,path,mime,name,download):
        size=path.stat().st_size
        start,end=0,size-1
        byte_range=self.headers.get('Range')
        if byte_range:
            match=re.fullmatch(r'bytes=(\d*)-(\d*)',byte_range)
            if not match or not any(match.groups()):
                return self.send_error(416)
            first,last=match.groups()
            if first:
                start=int(first)
                if last:
                    end=min(end,int(last))
            else:
                start=max(0,size-int(last))
            if start>end:
                self.send_response(416)
                self.send_header('Content-Range',f'bytes */{size}')
                self.end_headers()
                return
        self.send_response(206 if byte_range else 200)
        self.send_header('Content-Type',mime)
        self.send_header('Accept-Ranges','bytes')
        self.send_header('Content-Length',str(end-start+1))
        if byte_range:
            self.send_header('Content-Range',f'bytes {start}-{end}/{size}')
        if download:
            self.send_header('Content-Disposition',"attachment; filename*=UTF-8''"+quote(name))
        self.end_headers()
        if self.command=='HEAD':
            return
        with path.open('rb') as f:
            f.seek(start)
            remaining=end-start+1
            while remaining:
                chunk=f.read(min(remaining,1024*1024))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining-=len(chunk)

    def projects(self):
        try:
            self.project_route()
        except (BrokenPipeError,ConnectionResetError):
            return
        except Problem as e:
            self.respond({'error':e.code},status=e.status)
        except (KeyError,ValueError,TypeError,RecursionError):
            self.respond({'error':'invalid'},status=400)
        except OSError:
            self.respond({'error':'disk'},status=500)

    def project_route(self):
        url=urlsplit(self.path)
        path=url.path.rstrip('/')
        params=parse_qs(url.query)
        method='GET' if self.command=='HEAD' else self.command
        store=self.server.library
        if method!='GET':
            check(self.headers.get('Origin') in (None,'http://'+self.headers.get('Host','')),'origin',403)
        if path=='/api/projects':
            if method=='GET':
                return self.respond(store.list())
            if method=='POST':
                return self.respond(store.create(self.json_input()),status=201)
        route=re.fullmatch(r'/api/projects/([a-z0-9]+)(?:/(upload|publish|unpublish|comments))?',path)
        if route:
            key,action=route.groups()
            if method=='GET' and action=='comments':
                return self.respond(store.comments(key))
            if method=='GET' and not action:
                return self.respond(store.get(key))
            if method=='POST' and action=='upload':
                size=int(self.headers.get('Content-Length',0))
                return self.respond(store.upload(key,self.rfile,size,params['name'][0],params['role'][0]),status=201)
            if (method=='PUT' and not action) or (method=='POST' and action in ('publish','unpublish')):
                return self.respond(store.change(key,self.json_input(),action or 'save'))
        resource=re.fullmatch(r'/(preview|g)/([a-z0-9]+)/files/([a-z0-9]+)/(preview|large|original)',path)
        if resource and method=='GET':
            version,key,uid,kind=resource.groups()
            return self.send_asset(*store.resource(key,version=='g',uid,kind),params.get('download')==['1'])
        route=re.fullmatch(r'/(preview|g)/([a-z0-9]+)(?:/(archive|comments))?',path)
        if route:
            version,key,action=route.groups()
            live=version=='g'
            if not action and method=='GET':
                project=store.get(key,live)
                project['preview']=not live
                project['base']=f'/{version}/{key}/'
                template=(PUBLIC/'index.html').read_text()
                content=dump(project).replace('<',r'\u003c')
                html=template.replace('  <link rel="preload" href="/assets/cover.webp" as="image">','')
                html=html.replace('<script defer src="/project.js"></script>',
                    '<script type="application/json" id="project-data">'+content+'</script>\n  <script defer src="/managed.js"></script>')
                html=html.replace('src="/assets/cover.webp"','').replace('src="/assets/alta.svg"','hidden')
                html=html.replace('ALTA — Зимняя кампания 2026','Gallery').replace('alt="ALTA"','alt=""')
                return self.respond(html.encode(),'text/html')
            if action=='archive' and method=='GET':
                ids=params.get('ids',[''])[0].split(',') if params.get('ids') else []
                name,files=store.archive(key,live,ids,params.get('flat')==['1'])
                self.send_response(200)
                self.send_header('Content-Type','application/zip')
                self.send_header('Content-Disposition',"attachment; filename*=UTF-8''"+quote(name))
                self.end_headers()
                if self.command!='HEAD':
                    with ZipFile(self.wfile,'w',allowZip64=True) as archive:
                        for src,dest in files:
                            archive.write(src,dest)
                return
            if action=='comments' and method=='POST' and live:
                store.comment(key,live,self.json_input(16384))
                return self.respond(b'',status=204)
        raise Problem(404,'not_found')
