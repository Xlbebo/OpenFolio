const {chromium,webkit}=require('playwright');
const assert=require('node:assert/strict');
const runServer=require('./app.cjs');

// Simulate a full shoot with renamed copies of the bundled JPEGs. Use an
// isolated data directory so no browser actions can change a working library.
async function test(){
  const server=await runServer();
  const {origin}=server;
  let browser;
  try {
    browser=await (process.env.WEBKIT?webkit:chromium).launch();
    const page=await browser.newPage({viewport:{width:1440,height:940},reducedMotion:'reduce'});
    await server.signIn(page);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/studio/');
    await page.click('[data-act=create]');
    await page.fill('#name','300 frames');
    await page.click('dialog [type=submit]');
    await page.waitForSelector('#dropzone');
    const key=new URL(page.url()).hash.slice(1);
    const chooser=page.waitForEvent('filechooser');
    await page.click('[data-act=upload]');
    await (await chooser).setFiles([]);
    const start=Date.now();
    await page.evaluate(async()=>{
      const sample=await (await fetch('/api/projects/alta')).json();
      const originals=await Promise.all(sample.items.map(async item=>{
        const url=sample.assets[item.id].original;
        return (await fetch(url)).blob();
      }));
      const transfer=new DataTransfer();
      for (let i=0;i<300;i++) {
        const name='frame-'+String(i+1).padStart(3,'0')+'.jpg';
        transfer.items.add(new File([originals[i%originals.length]],name,{type:'image/jpeg'}));
      }
      const input=document.querySelector('#files');
      input.files=transfer.files;
      input.dispatchEvent(new Event('change'));
    });
    await page.waitForSelector('#progress:not([hidden])');
    await page.waitForSelector('#progress[hidden]',{state:'attached',timeout:300000});
    const seconds=((Date.now()-start)/1000).toFixed(1);
    const draft=await (await page.request.get(origin+'/api/projects/'+key)).json();
    assert.equal(draft.items.length,300);
    assert.equal(new Set(draft.items.map(item=>item.id)).size,300);
    assert.equal(draft.assets[draft.items[299].id].file,'frame-300.jpg');
    await page.click('#publish');
    await page.click('dialog [type=submit]');
    const link=await page.locator('#address').inputValue();
    await page.goto(link);
    await page.waitForSelector('.frame');
    assert.equal(await page.locator('.frame').count(),300);
    const likes=page.locator('.frame .like');
    for (const i of [0,149,299]) await likes.nth(i).click();
    await page.locator('#actions .favorites').click();
    assert.equal(await page.locator('.frame').count(),3);
    const names=await page.locator('.frame img').evaluateAll(list=>list.map(n=>n.alt));
    assert.deepEqual(names,['frame-001.jpg','frame-150.jpg','frame-300.jpg']);
    const [download]=await Promise.all([page.waitForEvent('download'),page.click('#download')]);
    assert.equal(await download.failure(),null);
    const ids=new URL(download.url()).searchParams.get('ids').split(',');
    assert.deepEqual(ids,[0,149,299].map(i=>draft.items[i].id));
    assert.deepEqual(errors,[]);
    console.log('Passed 300 JPEG uploads in '+seconds+'s, publishing, favorites and ZIP.');
  } finally {
    await browser?.close();
    await server.stop();
  }
}
test().catch(error=>{console.error(error);process.exitCode=1;});
