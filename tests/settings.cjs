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
    const page=await browser.newPage({viewport:{width:1366,height:900},reducedMotion:'reduce'});
    const errors=[];
    page.setDefaultTimeout(6000);
    page.on('pageerror',error=>errors.push(error.message));
    const api=async path=>(await page.request.get(origin+path)).json();
    const shot=async(name,el=page)=>{if(process.env.POLKA_SHOTS)await el.screenshot({path:process.env.POLKA_SHOTS+'/'+name+'.jpg',quality:90});};
    const go=async (key,selector)=>{
      if (page.viewportSize().width<=760) await page.selectOption('#settingsPicker',key);
      else await page.click('.settings-menu a[href="#settings/'+key+'"]');
      await page.waitForSelector(selector);
    };
    const save=async()=>{
      const res=page.waitForResponse(r=>r.url().endsWith('/api/admin/settings')&&r.request().method()==='PUT');
      await page.click('#config [type=submit]');
      assert.equal((await res).status(),200);
      await page.waitForSelector('#config [type=submit]:disabled');
    };
    const fit=async()=>{
      const overflow=await page.evaluate(()=>[...document.querySelectorAll('#top,#workspace,.settings-layout,#preferences,.disk-legend,.member,.pref-row,.config-actions,dialog[open]')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>[e.id,e.className,e.scrollWidth,e.clientWidth]));
      assert.deepEqual(overflow,[]);
    };
    await server.signIn(page);
    const add=await page.request.post(origin+'/api/accounts',{data:{email:'anna@example.test',name:'Анна Волкова',password:'photo-password',quota:50*1024**3}});
    assert.equal(add.status(),201);
    const image=readFileSync('gallery/media/Ascent/ALTA_0241.jpg');
    const upload=async()=>await page.request.post(origin+'/api/projects/alta/upload?name=frame.jpg&role=media',{data:image});
    const first=await upload();
    assert.equal(first.status(),201);
    const firstURL=(await first.json()).src;
    const edge=async src=>page.evaluate(async url=>{
      const img=new Image();img.src=url;await img.decode();
      return Math.max(img.naturalHeight,img.naturalWidth);
    },src);
    await page.goto(origin+'/studio/');
    await page.waitForSelector('.card');
    assert.equal(await page.locator('#top .locale').count(),0);
    await page.click('.rail-storage');
    await page.waitForSelector('.capacity-ring');
    assert.equal(await edge(firstURL),840);
    const initial=await api('/api/accounts');
    assert.ok(initial.total>0 && initial.free>0 && initial.free<=initial.total);
    assert.equal(initial.photos,1);
    assert.equal(initial.originals,image.length);
    assert.ok(initial.accounts[0].used>initial.originals);
    assert.equal(await page.locator('.user-usage').count(),2);
    await shot('disk');
    await page.locator('.user-usage').nth(1).click();
    await page.waitForSelector('.allocation-legend');
    assert.match(await page.locator('.allocation-legend').innerText(),/Другие пользователи/);
    await page.fill('input[name=quota]','2');
    assert.match(await page.innerText('#allowance'),/2 ГиБ/);
    await shot('allocation',page.locator('#modal'));
    await page.fill('input[name=quota]','4194304');
    assert.ok(await page.isVisible('#allowance .storage-warning'));
    await page.fill('input[name=quota]','12');
    await page.click('#modal [type=submit]');
    await page.waitForSelector('#modal',{state:'hidden'});
    assert.equal((await api('/api/accounts')).accounts[1].quota,12*1024**3);
    await go('server','.host-info');
    await shot('server');
    await page.fill('[name=domain]','Photos.Example.org');
    await page.click('.domain-help summary');
    assert.match(await page.innerText('#proxyExample'),/photos\.example\.org \{\n\s+reverse_proxy 127\.0\.0\.1:\d+/);
    await page.selectOption('[name=workers]','1');
    await page.fill('[name=reserve]','0.25');
    await save();
    const config=(await api('/api/admin/settings')).config;
    assert.equal(config.workers,1);
    assert.equal(config.domain,'photos.example.org');
    assert.equal((await api('/api/session')).origin,'https://photos.example.org');
    assert.equal(config.reserve,2**28);
    await go('images','.derivative');
    await shot('images');
    await page.selectOption('[name=thumbnail]','480');
    await page.selectOption('[name=preview]','1600');
    await page.locator('#thumbnailQuality').press('ArrowRight');
    assert.equal(await page.inputValue('#thumbnailQuality'),'85');
    await page.click('[data-original=thumbnailQuality]');
    assert.equal(await page.inputValue('#thumbnailQuality'),'84');
    await save();
    await page.reload();
    await page.waitForSelector('.derivative');
    assert.equal(await page.inputValue('[name=thumbnail]'),'480');
    const second=await upload();
    const asset=await second.json();
    assert.equal(await edge(asset.src),480);
    assert.equal(await edge(asset.large),1600);
    assert.equal(await edge(firstURL),840);
    assert.deepEqual(await (await page.request.get(origin+asset.original)).body(),image);
    await page.click('#useDefaults');
    await page.click('.settings-menu a[href="#settings/profile"]');
    await page.waitForSelector('#modal[open]');
    await page.click('#modal [data-act=close]');
    assert.equal(await page.inputValue('[name=thumbnail]'),'840');
    await save();
    assert.equal((await api('/api/admin/settings')).config.workers,1);
    await go('profile','#studioLanguage');
    await page.click('[data-act=edit-profile]');
    await page.fill('#name','Студия');
    await page.click('#modal [type=submit]');
    await page.waitForSelector('#modal',{state:'hidden'});
    assert.equal((await api('/api/session')).account.name,'Студия');
    await page.selectOption('#studioLanguage','en');
    await page.locator('html[lang=en]').waitFor({state:'attached'});
    await page.evaluate(()=>localStorage.removeItem('polka.studio.locale'));
    await page.reload();
    await page.waitForSelector('#studioLanguage');
    assert.equal(await page.locator('html').getAttribute('lang'),'en');
    await page.selectOption('#studioLanguage','ru');
    await page.locator('html[lang=ru]').waitFor({state:'attached'});
    for (const width of [390,320,768,860,1024]){
      await page.setViewportSize({width,height:844});
      await fit();
      for(const [key,selector] of [['storage','.capacity-ring'],['users','.team'],['server','.host-info'],['images','.derivative'],['profile','#studioLanguage']]){
        await go(key,selector);
        await fit();
        if(width===390)await shot(key+'-mobile');
        if(width===320&&key==='users'){
          await page.click('[data-act=add-person]');
          await page.waitForSelector('.allocation');
          await fit();
          await page.click('#modal [data-act=close]');
        }
      }
    }
    assert.deepEqual(errors,[]);
    console.log('Passed volume summary, quota allocation, processing settings, derivative sizes, profile, language and responsive layouts.');
  }finally{await browser?.close();await server.stop();}
}
test().catch(error=>{console.error(error);process.exitCode=1;});
