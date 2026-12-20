const {chromium,webkit}=require('playwright');
const assert=require('node:assert/strict');
const runServer=require('./app.cjs');
const {readFileSync}=require('node:fs');

async function test(){
  const server=await runServer();
  const {origin}=server;
  let browser;
  try {
    browser=await (process.env.WEBKIT?webkit:chromium).launch();
    const owner=await browser.newPage({viewport:{width:1280,height:840},reducedMotion:'reduce'});
    const client=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
    const errors=[];
    for (const p of [owner,client]) {
      p.setDefaultTimeout(7500);
      p.on('pageerror',err=>errors.push(err.message));
    }
    const shot=async(locator,id)=>{
      if(process.env.POLKA_SHOTS)await locator.screenshot({path:process.env.POLKA_SHOTS+'/'+id+'.jpg',quality:94});
    };
    await server.signIn(owner);
    await owner.goto(origin+'/studio/#alta');
    await owner.click('#publish');
    for (const key of ['view','download','expires']) await owner.check('[data-enable='+key+']');
    await owner.fill('#modal [name=view]','client-view');
    await owner.fill('#modal [name=download]','client-save');
    await owner.fill('#modal [name=expires]','2042-06-15');
    await shot(owner.locator('#modal'),'policy');
    await owner.click('#modal [type=submit]');
    const link=await owner.locator('#address').inputValue();
    const endpoint=origin+'/api/projects/alta';
    const get=async path=>(await owner.request.get(endpoint+path)).json();
    const policy=await get('/access');
    assert.deepEqual(policy,{slug:new URL(link).pathname.split('/')[2],note:'',blocked:false,view:true,download:true,expires:new Date('2042-06-16T00:00:00').getTime()/1000,revision:1});
    const blocked=await client.goto(link);
    assert.equal(blocked.status(),401);
    assert.doesNotMatch(await blocked.text(),/project-data|ALTA|client-save|client-view/);
    await client.waitForSelector('#accessGate input');
    await shot(client,'gate');
    for(const tail of ['files/241/original','files/241/large','files/241/preview','archive?type=all','access']){
      assert.equal((await client.request.get(link+tail)).status(),401);
    }
    assert.equal((await client.request.post(link+'comments',{data:{}})).status(),401);
    assert.equal((await client.request.post(link+'unlock',{data:{scope:'download',password:'client-save'}})).status(),401);
    assert.equal((await get('/stats')).total.views,0);
    const enter=async password=>{
      await client.fill('.gate-form input',password);
      await client.click('.gate-form [type=submit]');
    };
    await enter('oops');
    await client.locator('[role=alert]').waitFor();
    await enter('client-view');
    await client.locator('.like').first().waitFor();
    assert.equal((await client.request.get(link+'files/241/large')).status(),200);
    for(const tail of ['files/241/original','files/241/original?download=1','archive?type=all','archive?type=favorites&ids=241']){
      assert.equal((await client.request.get(link+tail,{headers:{Range:'bytes=0-31'}})).status(),403);
      assert.equal((await client.request.head(link+tail)).status(),403);
    }
    await client.locator('.like').first().click();
    await client.locator('.open').first().click();
    await client.click('#saveFile');
    await client.waitForSelector('#downloadGate');
    await shot(client,'download');
    await client.keyboard.press('Escape');
    assert.ok(await client.isVisible('#viewer'));
    await client.click('#exit');
    await client.click('#dock .favorites');
    await client.click('#dock .download');
    await enter('incorrect');
    await client.waitForSelector('#downloadGate [role=alert]');
    const pending=client.waitForEvent('download');
    await enter('client-save');
    const zip=await pending;
    assert.equal(await zip.failure(),null);
    const bytes=readFileSync(await zip.path());
    assert.ok(bytes.includes(readFileSync('gallery/media/Ascent/ALTA_0241.jpg')));
    assert.ok(!bytes.includes(readFileSync('gallery/media/Ascent/ALTA_0248.jpg')));
    await client.locator('.open').first().click();
    const single=client.waitForEvent('download');
    await client.click('#saveFile');
    assert.deepEqual(readFileSync(await (await single).path()),readFileSync('gallery/media/Ascent/ALTA_0241.jpg'));
    await owner.click('#modal [data-act=close]');
    await owner.fill('[data-style=subtitle]','Unpublished');
    await owner.click('#live');
    await owner.fill('#modal [name=view]','rotated');
    await owner.click('#saveAccess');
    await owner.waitForSelector('#saveAccess',{state:'hidden'});
    const record=await get('');
    assert.notEqual(record.liveVersion,record.version);
    assert.equal((await client.request.get(link)).status(),401);
    assert.equal((await client.request.post(link+'unlock',{data:{scope:'view',password:'client-view'}})).status(),401);
    assert.equal((await client.request.post(link+'unlock',{data:{scope:'view',password:'rotated'}})).status(),204);
    assert.doesNotMatch(await (await client.request.get(link)).text(),/Unpublished/);
    assert.equal((await client.request.get(link+'files/241/original')).status(),403);
    const update=access=>owner.request.post(endpoint+'/access',{data:{version:record.version,access}});
    assert.equal((await update({revision:1,view:''})).status(),409);
    assert.equal((await update({revision:2,expires:1000})).status(),200);
    assert.equal((await client.goto(link)).status(),410);
    await client.waitForSelector('#accessGate h1');
    assert.equal(await client.locator('input').count(),0);
    for(const path of ['files/241/preview','archive?type=all','access']){
      assert.equal((await client.request.get(link+path)).status(),410);
    }
    assert.equal((await client.request.post(link+'unlock',{data:{scope:'view',password:'rotated'}})).status(),410);
    assert.equal((await update({revision:3,expires:0,view:'',download:''})).status(),200);
    assert.equal((await client.request.get(link+'files/241/original')).status(),200);
    assert.deepEqual(errors,[]);
    console.log('Passed protected links, selected ZIP, original, password rotation, draft isolation and expiry.');
  }finally{await browser?.close();await server.stop();}
}
test().catch(error=>{console.error(error);process.exitCode=1;});
