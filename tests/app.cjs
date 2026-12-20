const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { once } = require('node:events');

module.exports = async function runServer() {
  const root = mkdtempSync(join(tmpdir(), 'openfolio-test-'));
  const server = spawn('./bin/openfolio', ['-port', '0', '-data', root], {stdio:['ignore','pipe','inherit']});
  const first = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(()=>{throw Error('OpenFolio failed to start');})
  ]);
  return {
    root,
    origin:new URL(first[0].toString().trim()).origin,
    async signIn(page) {
      const result=await page.request.post(this.origin+'/api/session/setup',{data:{
        name:'Studio',email:'studio@example.test',password:'local-test-only'
      }});
      if (result.status()!==201) throw Error(await result.text());
    },
    async stop() {
      if (server.exitCode===null && server.signalCode===null) {
        const closed=once(server,'exit');
        server.kill('SIGINT');
        await closed;
      }
      rmSync(root,{recursive:true,force:true});
    }
  };
};
