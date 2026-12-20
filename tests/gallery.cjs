const {chromium, webkit} = require('playwright');
const runServer = require('./app.cjs');
const assert = require('node:assert/strict');

async function gallery(browser, origin, width, height, flat, english = false) {
  const page = await browser.newPage({
    viewport:{width,height}, reducedMotion:'reduce', hasTouch:width < 700
  });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(4500);
  const control = query => page.locator(query);
  const click = query => control(query).first().click();
  const box = query => control(query).first().boundingBox();
  const visible = query => control(query).first().isVisible();
  await page.goto(origin+'/?folders='+(flat?0:1)+'&lang='+(english?'en':'ru'));
  await control('.frame').first().waitFor();
  assert.ok(await visible('#bar'));
  assert.equal(await visible('#folders'), !flat);
  assert.equal(await control('#shareButton,#selection,#options').count(),0);
  assert.equal(await control('#dock .gallery-actions button').count(),2);
  const compact=width<=700;
  const archiveButton=compact?'#dock .download':'#download';
  const allText = english ? 'Download' : 'Скачать';
  const chosenText = english ? 'Download favorites' : 'Скачать избранное';
  const checkLabel = async text => {
    for (const selector of ['#actions .download','#dock .download']) {
      assert.equal(await control(selector).getAttribute('aria-label'),text);
    }
  };
  const zip = async (selector,kind,files) => {
    const [download] = await Promise.all([page.waitForEvent('download'),click(selector)]);
    assert.equal(await download.failure(),null);
    assert.equal(download.suggestedFilename(),'ALTA-'+kind+'.zip');
    const query = new URL(download.url()).searchParams;
    assert.equal(query.get('flat') === '1',flat);
    assert.deepEqual(query.get('files').split(','),files);
  };
  const allNames = await control('.frame img').evaluateAll(imgs=>imgs.map(i=>i.src.split('/').pop()));
  await checkLabel(allText);
  await zip(archiveButton,'all',allNames);
  assert.equal(await control('#folders button').count(),flat?0:4);
  assert.equal(await control('.frame').count(),12);
  const photoStart = (await box('#photos')).y;
  const hero = await box('.hero');
  assert.ok(photoStart - hero.height >= (compact && flat?18:56));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  assert.equal((await box('.like')).height,44);
  if(compact){
    assert.ok(!await visible('#actions'));
    await control('#dock').waitFor({state:'visible'});
  }else{
  assert.ok(!await visible('#dock'));
  const actions = await box('#actions');
  const threshold = Math.ceil(actions.y+actions.height);
  await page.evaluate(y=>scrollTo(0,y),threshold-4);
  await page.waitForFunction(()=>document.querySelector('#actions').getBoundingClientRect().bottom > 0);
  assert.ok(!await visible('#dock'));
  await page.evaluate(y=>scrollTo(0,y),threshold+1);
  await control('#dock').waitFor({state:'visible'});
  }
  const dock = await box('#dock');
  assert.ok(Math.abs((dock.x+dock.width/2)-width/2)<1);
  await page.evaluate(()=>scrollTo(0,document.body.scrollHeight));
  assert.deepEqual(await box('#dock'),dock);
  await zip('#dock .download','all',allNames);
  await page.evaluate(()=>scrollTo(0,0));
  await control('#dock').waitFor({state:compact?'visible':'hidden'});
  const covers = () => page.evaluate(()=>[...document.querySelectorAll('.frame')].every(frame=>{
    const image = frame.querySelector('img');
    const a=frame.getBoundingClientRect(), b=image.getBoundingClientRect();
    return a.width>0 && a.height>0 && Math.abs(a.width-b.width)<1 && Math.abs(a.height-b.height)<1 && getComputedStyle(image).objectFit==='cover';
  }));
  assert.ok(await covers());
  assert.equal(await control('#layout,#modes,[data-layout]').count(),0);
  assert.equal(await control('#photos').getAttribute('data-grid'),'mosaic');
  await page.evaluate(()=>window.galleryTools=document.getElementById('toolbox'));
  await page.evaluate(()=>window.scrollTo(0,0));
  if (!flat) {
    await click('#folders button:nth-child(2)');
    assert.equal(await control('.frame').count(),4);
    assert.ok(await covers());
    await click('#folders button:first-child');
  }
  const monochrome=selector=>page.waitForFunction(sel=>{
    const button=document.querySelector(sel);
    const style=getComputedStyle(button.querySelector('svg'));
    const color=getComputedStyle(button).color;
    return style.fill===color && style.color===color && !/^rgb\(2\d\d, [0-9]{1,2},/.test(color);
  },selector);
  await click('.like');
  await monochrome('.like');
  await monochrome('#actions .favorites');
  await monochrome('#toolbox .favorites');
  await checkLabel(allText);
  if (!flat) {
    await click('#folders button:nth-child(3)');
    await zip(archiveButton,'all',allNames);
    await click('#folders button:first-child');
  }
  await click('.frame:nth-child(2) .open');
  assert.ok(await visible('#viewer'));
  assert.ok(await page.evaluate(()=>document.querySelector('#viewerDock #toolbox')===window.galleryTools));
  const current = await box('#photoStage img');
  await click('#comment');
  assert.ok(await visible('#editor'));
  await control('#note').fill('Комментарий к фото');
  assert.deepEqual(await box('#photoStage img'),current);
  assert.equal(await control('#favoritePhoto').getAttribute('aria-pressed'),'false');
  assert.equal(await control('#actions .count').textContent(),'1');
  for (const arrow of ['#previous','#nextPhoto']) {
    assert.equal(await control(arrow).evaluate(b=>getComputedStyle(b).backgroundColor),'rgba(0, 0, 0, 0)');
    assert.ok((await box(arrow)).width >= 44);
  }
  await page.keyboard.press('Escape');
  assert.ok(await visible('#viewer'));
  assert.ok(!await visible('#editor'));
  await page.keyboard.press('ArrowRight');
  assert.match(await control('#position').innerText(),/^3 /);
  await page.keyboard.press('ArrowLeft');
  await click('#comment');
  assert.equal(await control('#note').inputValue(),'Комментарий к фото');
  const comment = page.waitForResponse(r=>r.url().endsWith('/comments'));
  await click('#editor button');
  const res = await comment;
  assert.equal(res.status(),204);
  assert.equal(res.request().postDataJSON().file,allNames[1]);
  assert.equal(res.request().postDataJSON().comment,'Комментарий к фото');
  await control('#editor').waitFor({state:'hidden'});
  await click('#nextPhoto');
  await click('#favoritePhoto');
  await monochrome('#favoritePhoto');
  await click('#previous');
  await page.keyboard.press('Escape');
  assert.ok(!await visible('#viewer'));
  assert.ok(await page.evaluate(()=>document.querySelector('#dock #toolbox')===window.galleryTools));
  await page.reload();
  await control('.frame').first().waitFor();
  assert.equal(await control('#actions .count').textContent(),'2');
  await page.evaluate(()=>scrollTo(0,document.body.scrollHeight));
  await control('#dock').waitFor({state:'visible'});
  await zip('#dock .download','all',allNames);
  await click('#dock .favorites');
  await control('#dock').waitFor({state:compact?'visible':'hidden'});
  assert.equal(await control('.frame').count(),2);
  assert.equal(await control('#favorites').getAttribute('aria-pressed'),'true');
  await checkLabel(chosenText);
  assert.ok(await covers());
  const expanded=await box(compact?'#dock':'#actions');
  assert.ok(expanded.x>=0 && expanded.x+expanded.width<=width);
  await zip(archiveButton,'favorites',[allNames[0],allNames[2]]);
  await click('.like'); assert.ok(await covers());
  await checkLabel(chosenText);
  await click('.like'); assert.ok(await visible('#empty'));
  await checkLabel(chosenText);
  assert.ok(await control(archiveButton).isDisabled());
  await click('#back');
  await checkLabel(allText);
  await zip(archiveButton,'all',allNames);
  assert.equal(await control('.frame').count(),12);
  assert.deepEqual(errors,[]);
  console.log('Passed', width, height, flat?'flat':'folders',english?'EN':'RU');
  await page.close();
}

async function test(){
  const server=await runServer();
  const {origin}=server;
  let browser;
  try {
    browser = await (process.env.WEBKIT ? webkit : chromium).launch();
    for (const settings of [[1440,940,false],[1280,720,true],[820,970,false,true],[390,844,false],[375,780,true],[320,640,true,true]]) {
      await gallery(browser,origin,...settings);
    }
  } finally {
    await browser?.close();
    await server.stop();
  }
}
test().catch(error=>{console.error(error);process.exitCode=1;});
