"""Private project drafts, immutable assets and gallery snapshots for the local studio."""
import json
import mimetypes
import os
import re
import secrets
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import quote, urlsplit
from zipfile import ZipFile

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / 'gallery'
DEFAULTS = {
    'title': '', 'subtitle': '', 'language': 'ru', 'mode': 'title',
    'cover': '', 'logo': '', 'height': 'normal', 'shade': 36, 'focus': 55,
    'scale': 100, 'font': 'swiss', 'background': '#ffffff', 'gap': 6,
    'columns': 4, 'layout': 'mosaic', 'buttons': 'round', 'author': '', 'website': ''
}
CHOICES = {
    'mode': ('title','logo'), 'height': ('short','normal','tall'),
    'font': ('swiss','humanist','serif','mono'), 'language': ('ru','en'),
    'buttons': ('round','soft','square'), 'layout': ('mosaic','tiles')
}
RANGES = {'shade':(0,85), 'scale':(50,150), 'focus':(0,100), 'gap':(0,24), 'columns':(2,6)}
IMAGE_TYPES = {'JPEG':'image/jpeg','PNG':'image/png','WEBP':'image/webp'}
VIDEO_TYPES = {'.mp4':'video/mp4','.m4v':'video/mp4','.webm':'video/webm'}
TRANSCODERS = threading.BoundedSemaphore(2)


class Problem(Exception):
    def __init__(self, status, code):
        super().__init__(code)
        self.status, self.code = status, code


def check(ok, code='invalid', status=400):
    if not ok:
        raise Problem(status, code)


def clean(value, length=100, required=False):
    check(isinstance(value, str) and len(value)<=length)
    check(not required or value.strip())
    return value.strip()


def filename(value):
    name = re.sub(r'[\x00-\x1f/\\:*?"<>|]', '_',value).strip(' .')
    return name[:160] or 'Untitled'


def dump(value):
    return json.dumps(value,ensure_ascii=False,separators=(',',':'))


def token():
    return secrets.token_hex(12)


def new_project(title):
    return {'name':title,'items':[],'folders':[], 'style':dict(DEFAULTS,title=title)}


def process_file(path, name, directory, key, role):
    """Derive previews once. Uploaded originals are never re-encoded."""
    kind = VIDEO_TYPES.get(Path(name).suffix.lower())
    if kind:
        check(role != 'logo','format')
        check(shutil.which('ffprobe') and shutil.which('ffmpeg'),'ffmpeg',422)
        try:
            demuxer = 'matroska,webm' if kind == 'video/webm' else 'mov'
            media = ['-v','error','-protocol_whitelist','file','-f',demuxer,'-i',str(path)]
            info = subprocess.check_output(['ffprobe',*media,'-select_streams','v:0',
                '-show_entries','stream=width,height,codec_name','-of','json'], timeout=30,stderr=subprocess.DEVNULL)
            stream = json.loads(info)['streams'][0]
            check(stream['codec_name'] in ('h264','vp8','vp9','av1','hevc'), 'format')
            check(0 < stream['width']*stream['height'] <= 40_000_000,'format')
            poster=directory/(key+'.jpg')
            subprocess.run(['ffmpeg','-nostdin',*media,'-vf',"scale=1280:1280:force_original_aspect_ratio=decrease",
                '-frames:v','1','-q:v','3',str(poster)], check=True,timeout=60,stderr=subprocess.DEVNULL)
            with Image.open(poster) as image:
                width,height=image.size
            return {'mime':kind,'kind':'video','width':width,'height':height,'preview':poster.name}
        except (OSError,ValueError,KeyError,IndexError,subprocess.SubprocessError) as err:
            raise Problem(422,'format') from err
    try:
        with Image.open(path,formats=list(IMAGE_TYPES)) as img:
            mime=IMAGE_TYPES[img.format]
            check(img.width*img.height<=80_000_000,'pixels',422)
            width,height=img.size
            if img.getexif().get(274) in (5,6,7,8):
                width,height=height,width
            img.draft('RGB',(2000,2000))
            img=ImageOps.exif_transpose(img)
            img=img.convert('RGBA' if 'A' in img.getbands() or 'transparency' in img.info else 'RGB')
            img.thumbnail((2400,2400))
            img.save(directory/(key+'.large.webp'),'WEBP',quality=90)
            img.thumbnail((840,840))
            img.save(directory/(key+'.webp'),'WEBP',quality=83)
        return {'mime':mime,'kind':'image','width':width,'height':height,
                'preview':key+'.webp','large':key+'.large.webp'}
    except (OSError,ValueError,Image.DecompressionBombError) as err:
        raise Problem(422,'format') from err


class Library:
    def __init__(self, root):
        self.root=Path(root)
        self.files=self.root/'files'
        self.files.mkdir(parents=True,exist_ok=True)
        self.db=self.root/'library.sqlite3'
        with self.connect() as db:
            db.executescript('''
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY, draft TEXT NOT NULL, version INTEGER NOT NULL,
                    published TEXT, link TEXT UNIQUE, live_version INTEGER, modified INTEGER
                );
                CREATE TABLE IF NOT EXISTS assets (
                    project TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(project,id)
                );
                CREATE TABLE IF NOT EXISTS feedback (
                    project TEXT NOT NULL, photo TEXT NOT NULL, id TEXT NOT NULL,
                    comment TEXT NOT NULL, modified INTEGER, PRIMARY KEY(project,photo,id)
                );
            ''')
            if not db.execute('SELECT 1 FROM projects LIMIT 1').fetchone():
                self.seed(db)

    @contextmanager
    def connect(self):
        db=sqlite3.connect(self.db,timeout=15)
        db.row_factory=sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def seed(self,db):
        sample=json.loads((ROOT/'demo.json').read_text())
        model=new_project('ALTA')
        model['folders']=[{'id':f['id'],'name':f['name'][0]} for f in sample['folders']]
        model['style'].update(cover='hero',logo='mark',subtitle=sample['title'][0],mode='logo')
        for photo in sample['photos']:
            key=str(photo['id'])
            model['items'].append({'id':key,'folder':photo['folder']})
            self.add_demo_file(db,key,photo['src'],photo['width'],photo['height'],'media',photo['focus'])
        self.add_demo_file(db,'mark','assets/alta.svg',228,62,'logo')
        self.add_demo_file(db,'hero','assets/cover.webp',2400,1600,'cover')
        db.execute('INSERT INTO projects(id,draft,version,modified) VALUES(?,?,1,?)',('alta',dump(model),int(time.time())))

    def add_demo_file(self,db,key,path,w,h,role,focus=50):
        asset={'builtin':path,'file':Path(path).name,'mime':mimetypes.guess_type(path)[0] or 'image/webp',
               'role':role,'kind':'image','width':w,'height':h,'focus':focus,'size':(PUBLIC/path).stat().st_size}
        db.execute('INSERT INTO assets VALUES(?,?,?)',('alta',key,dump(asset)))

    def row(self,db,identifier,live=False):
        column='link' if live else 'id'
        rec=db.execute('SELECT * FROM projects WHERE '+column+'=?',(identifier,)).fetchone()
        check(rec and (not live or rec['published']), 'not_found',404)
        return rec

    def assets(self,db,project):
        return {r['id']:json.loads(r['data']) for r in db.execute('SELECT * FROM assets WHERE project=?',(project,))}

    @staticmethod
    def refs(model):
        return {i['id'] for i in model['items']} | {model['style'][key] for key in ('cover','logo')} - {''}

    def public_asset(self,asset,key,base):
        result={k:asset[k] for k in ('kind','file','width','height','size')}
        prefix=base+'files/'+key+'/'
        return dict(result,id=key,src=prefix+'preview',large=prefix+'large',original=prefix+'original',
                    focus=asset.get('focus',50),alt=[asset['file'],asset['file']])

    def model(self,db,row,live=False):
        data=json.loads(row['published' if live else 'draft'])
        base='/g/'+row['link']+'/' if live else '/preview/'+row['id']+'/'
        assets=self.assets(db,row['id'])
        media={k:self.public_asset(assets[k],k,base) for k in self.refs(data)}
        if not live:
            data.update(id=row['id'],version=row['version'],modified=row['modified'],liveVersion=row['live_version'],
                        link='/g/'+row['link']+'/' if row['link'] else None, assets=media)
        else:
            data.update(id=row['link'],assets=media)
        return data

    def list(self):
        with self.connect() as db:
            result=[]
            for row in db.execute('SELECT * FROM projects ORDER BY modified DESC,rowid DESC'):
                data=json.loads(row['draft'])
                key=data['style']['cover']
                result.append({'id':row['id'],'name':data['name'],'count':len(data['items']),
                               'thumb':'/preview/'+row['id']+'/files/'+key+'/preview' if key else '',
                               'version':row['version'],'liveVersion':row['live_version'],'modified':row['modified'],
                               'link':'/g/'+row['link']+'/' if row['link'] else None})
            return result

    def get(self,identifier,live=False):
        with self.connect() as db:
            return self.model(db,self.row(db,identifier,live),live)

    def create(self,payload):
        title=clean(payload.get('name'),100,True)
        key=token()
        with self.connect() as db:
            db.execute('INSERT INTO projects(id,draft,version,modified) VALUES(?,?,1,?)',
                       (key,dump(new_project(title)),int(time.time())))
        return self.get(key)

    def validate(self,raw,assets):
        model=new_project(clean(raw.get('name'),100,True))
        style=raw.get('style')
        check(isinstance(style,dict))
        for key in DEFAULTS:
            value=style.get(key,DEFAULTS[key])
            if key in CHOICES:
                check(value in CHOICES[key])
            elif key in RANGES:
                low,high=RANGES[key]
                check(type(value) is int and low<=value<=high)
            else:
                value=clean(value,1024 if key=='website' else 240)
            model['style'][key]=value
        s=model['style']
        check(re.fullmatch(r'#[0-9a-fA-F]{6}',s['background']))
        if s['website']:
            url=urlsplit(s['website'])
            check(url.scheme in ('http','https') and url.hostname,'url')
        folders={''}
        for f in raw['folders']:
            fid=clean(f['id'],60,True)
            check(fid not in folders)
            folders.add(fid)
            model['folders'].append({'id':fid,'name':clean(f['name'],80,True)})
        ids=set()
        for item in raw['items']:
            key=clean(item['id'],60,True)
            folder=clean(item.get('folder',''),60)
            check(key in assets and assets[key]['role']=='media' and key not in ids and folder in folders)
            ids.add(key)
            model['items'].append({'id':key,'folder':folder})
        check(not s['logo'] or s['logo'] in assets and assets[s['logo']]['role']=='logo')
        check(not s['cover'] or s['cover'] in ids or s['cover'] in assets and assets[s['cover']]['role']=='cover')
        if not s['cover'] and model['items']:
            s['cover']=model['items'][0]['id']
        return model

    def change(self,key,payload,action):
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            row=self.row(db,key)
            check(payload.get('version')==row['version'],'conflict',409)
            now=int(time.time())
            if action=='save':
                content=dump(self.validate(payload,self.assets(db,key)))
                db.execute('UPDATE projects SET draft=?,version=version+1,modified=? WHERE id=?',(content,now,key))
            elif action=='publish':
                check(json.loads(row['draft'])['items'],'empty')
                db.execute('UPDATE projects SET link=?,published=draft,live_version=version,modified=? WHERE id=?',
                           (row['link'] or token(),now,key))
            elif action=='unpublish':
                db.execute('UPDATE projects SET link=NULL,published=NULL,live_version=NULL,modified=? WHERE id=?',(now,key))
            else:
                raise Problem(404,'not_found')
            row=self.row(db,key)
            return {'version':row['version'],'liveVersion':row['live_version'],
                    'link':'/g/'+row['link']+'/' if row['link'] else None}

    def upload(self,key,reader,length,name,role):
        check(role in ('media','cover','logo') and 0<length<=(16*1024**2 if role=='logo' else 64*1024**3),'size',413)
        with self.connect() as db:
            self.row(db,key)
        name=filename(name)
        uid=token()
        directory=self.files/key
        directory.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=directory) as tmp:
            work=Path(tmp)
            original=work/(uid+'.bin')
            rest=length
            with original.open('xb') as f:
                while rest:
                    data=reader.read(min(rest,1024**2))
                    check(data,'incomplete')
                    f.write(data)
                    rest-=len(data)
                f.flush()
                os.fsync(f.fileno())
            with TRANSCODERS:
                result=process_file(original,name,work,uid,role)
            result.update(file=name,original=original.name,size=length,role=role)
            for path in work.iterdir():
                path.replace(directory/path.name)
            with self.connect() as db:
                db.execute('INSERT INTO assets VALUES(?,?,?)',(key,uid,dump(result)))
        return self.public_asset(result,uid,'/preview/'+key+'/')

    def resource(self,identifier,live,uid,kind):
        with self.connect() as db:
            row=self.row(db,identifier,live)
            if live:
                check(uid in self.refs(json.loads(row['published'])),'not_found',404)
            rec=db.execute('SELECT data FROM assets WHERE project=? AND id=?',(row['id'],uid)).fetchone()
            check(rec,'not_found',404)
            a=json.loads(rec[0])
            if a.get('builtin'):
                return PUBLIC/a['builtin'],a['mime'],a['file']
            which=kind if kind in a else 'preview'
            path=self.files/row['id']/a[which]
            mime=a['mime'] if which=='original' else ('image/jpeg' if path.suffix=='.jpg' else 'image/webp')
            return path,mime,a['file']

    def archive(self,identifier,live,ids,flat=False):
        with self.connect() as db:
            row=self.row(db,identifier,live)
            model=json.loads(row['published' if live else 'draft'])
            assets=self.assets(db,row['id'])
        wanted=set(ids)
        entries=[i for i in model['items'] if not wanted or i['id'] in wanted]
        check(entries and (not wanted or len(entries)==len(wanted)))
        folders={f['id']:filename(f['name']) for f in model['folders']}
        files=[]
        used=set()
        for item in entries:
            asset=assets[item['id']]
            path=PUBLIC/asset['builtin'] if 'builtin' in asset else self.files[row['id']]/asset['original']
            name=Path(asset['file'])
            parent=Path() if flat or not item['folder'] else Path(folders[item['folder']])
            dest=parent/name
            counter=2
            while str(dest).casefold() in used:
                dest=parent/(name.stem+' ('+str(counter)+')'+name.suffix)
                counter+=1
            used.add(str(dest).casefold())
            files.append((path,str(dest)))
        return filename(model['name'])+('-favorites' if ids else '')+'.zip',files

    def comment(self,identifier,live,payload):
        with self.connect() as db:
            row=self.row(db,identifier,live)
            model=json.loads(row['published' if live else 'draft'])
            uid=clean(payload['photo'],60,True)
            check(any(x['id']==uid for x in model['items']))
            note=clean(payload['comment'],1000)
            identity=clean(payload['id'],60,True)
            check(re.fullmatch('[a-zA-Z0-9-]+',identity))
            args=(row['id'],uid,identity)
            if note:
                db.execute('INSERT OR REPLACE INTO feedback VALUES(?,?,?,?,?)',(*args,note,int(time.time())))
            else:
                db.execute('DELETE FROM feedback WHERE project=? AND photo=? AND id=?',args)

    def comments(self,key):
        with self.connect() as db:
            self.row(db,key)
            assets=self.assets(db,key)
            return [dict(photo=self.public_asset(assets[r['photo']],r['photo'],'/preview/'+key+'/'),
                         text=r['comment'],time=r['modified']) for r in db.execute(
                            'SELECT * FROM feedback WHERE project=? ORDER BY modified DESC',(key,))]
