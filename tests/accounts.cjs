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
    const admin=await browser.newPage({viewport:{width:1440,height:900}});
    const user=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
    const errors=[];
    const submit=page=>page.locator('form [type=submit]').first().click();
    for(const p of [admin,user]){
      p.setDefaultTimeout(5000);
      p.on('pageerror',err=>errors.push(err.message));
    }
    const screenshot=async(p,id)=>{
      if(process.env.POLKA_SHOTS)await p.screenshot({path:process.env.POLKA_SHOTS+'/'+id+'.jpg',quality:92});
    };
    const studio=origin+'/studio/';
    await admin.goto(studio);
    await admin.waitForSelector('#login [name=name]');
    await screenshot(admin,'setup');
    await admin.fill('#login [name=name]','Studio');
    await admin.fill('#login [name=email]','owner@example.test');
    await admin.fill('#login [name=password]','my-test-secret');
    await submit(admin);
    await admin.waitForSelector('.card');
    assert.equal(await admin.locator('.card').count(),1);
    assert.equal((await user.request.get(origin+'/api/projects')).status(),401);
    assert.equal((await user.request.get(origin+'/preview/alta/')).status(),401);
    await admin.click('.settings-link');
    await admin.click('.settings-menu a[href="#settings/users"]');
    await admin.click('[data-act=add-person]');
    await admin.fill('#modal [name=name]','Ирина Лебедева');
    await admin.fill('#modal [name=email]','photographer@example.test');
    await admin.fill('#modal [name=password]','photographer-test');
    await admin.fill('#modal [name=quota]','0.00072');
    await submit(admin);
    await admin.locator('.member').nth(1).waitFor();
    await screenshot(admin,'users');
    await user.goto(studio);
    await user.waitForSelector('#login');
    await screenshot(user,'signin');
    await user.fill('#login [name=email]','photographer@example.test');
    await user.fill('#login [name=password]','photographer-test');
    await submit(user);
    await user.waitForSelector('.create-first');
    assert.equal((await user.request.get(origin+'/api/admin/settings')).status(),403);
    assert.equal((await user.request.put(origin+'/api/admin/settings',{data:{}})).status(),403);
    assert.equal((await user.request.get(origin+'/api/accounts')).status(),403);
    for(const suffix of ['/api/projects/alta','/api/projects/alta/access','/api/projects/alta/stats','/api/projects/alta/comments','/preview/alta/','/preview/alta/archive','/preview/alta/files/241/original']) {
      assert.equal((await user.request.get(origin+suffix)).status(),404);
    }
    await user.click('.create-first');
    await user.fill('#name','Test project');
    await submit(user);
    await user.waitForSelector('#dropzone');
    const key=new URL(user.url()).hash.slice(1);
    const files=origin+'/api/projects/'+key;
    assert.equal((await admin.request.get(files)).status(),404);
    const post=()=>user.request.post(files+'/upload?name=test.jpg&role=media',{data:readFileSync('gallery/media/Ascent/ALTA_0241.jpg')});
    const first=await post();
    assert.equal(first.status(),201);
    const usage=(await (await user.request.get(origin+'/api/session')).json()).account;
    assert.ok(usage.used>(await first.json()).size && usage.used<usage.quota);
    const results=await Promise.all([post(),post()]);
    assert.deepEqual(results.map(r=>r.status()),[413,413]);
    assert.equal((await results[0].json()).error,'quota');
    const pick=user.waitForEvent('filechooser');
    await user.locator('[data-act=upload]').first().click();
    await (await pick).setFiles('gallery/media/Ascent/ALTA_0241.jpg');
    await user.waitForSelector('#modal .failures');
    assert.match(await user.locator('#modal').textContent(),/Недостаточно места/);
    await user.click('#modal [data-act=close]');
    await user.click('.back');
    await user.click('.avatar');
    await user.waitForSelector('.usage');
    await screenshot(user,'profile');
    const other=await browser.newContext();
    const old={email:'photographer@example.test',password:'photographer-test'};
    assert.equal((await other.request.post(origin+'/api/session/login',{data:old})).status(),200);
    await user.click('[data-act=change-password]');
    await user.fill('#modal [name=current]',old.password);
    await user.fill('#modal [name=password]','new-password-for-test');
    await submit(user);
    await user.waitForSelector('#modal',{state:'hidden'});
    assert.equal((await other.request.get(files)).status(),401);
    assert.equal((await other.request.post(origin+'/api/session/login',{data:old})).status(),401);
    assert.equal((await user.request.get(files)).status(),200);
    await other.close();
    await admin.locator('.member').nth(1).click();
    await admin.fill('#modal [name=quota]','10');
    await submit(admin);
    await admin.waitForSelector('#modal',{state:'hidden'});
    assert.equal((await post()).status(),201);
    await admin.locator('.member').nth(1).click();
    await admin.check('#modal [name=disabled]');
    await submit(admin);
    await admin.waitForSelector('#modal',{state:'hidden'});
    assert.equal((await user.request.get(files)).status(),401);
    assert.deepEqual(errors,[]);
    console.log('Passed setup, two accounts, privacy, upload limits, quota change and revocation.');
  }finally{await browser?.close();await server.stop();}
}
test().catch(error=>{console.error(error);process.exitCode=1;});
