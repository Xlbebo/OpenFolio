'use strict';

function sendStyle() {
  const view=$('#preview')?.contentWindow;
  if (!view) return;
  const {style,assets,name}=draft;
  const extra={};
  for (const id of [style.cover,style.logo,style.fontId]) if (id) extra[id]=assets[id];
  updateSlots(view.document);
  view.postMessage({type:'openfolio.style',style:{...style,title:style.title || name},assets:extra},location.origin);
}

// These targets exist only inside the studio frame, never at the shared URL.
function updateSlots(doc) {
  const hero=doc.querySelector('.hero');
  if (!hero) return;
  if (!doc.querySelector('.edit-slots')) {
    const slots=doc.createElement('div');
    slots.className='edit-slots';
    slots.innerHTML=`<button data-slot="cover">${icon('photo')}${t('Добавить обложку','Add cover')}</button>
      <button data-slot="logo">${icon('plus')}${t('Логотип','Logo')}</button>`;
    hero.append(slots);
    slots.querySelector('[data-slot=cover]').onclick=()=>actions.cover();
    slots.querySelector('[data-slot=logo]').onclick=()=>pick('logo');
    if (!draft.items.length) {
      const blank=doc.createElement('button');
      blank.className='empty-grid';
      blank.dataset.slot='media';
      blank.innerHTML=`<i></i><i></i><i></i><i></i><span>${icon('plus')}${t('Добавить фото и видео','Add photos and videos')}</span>`;
      blank.onclick=()=>pick('media');
      doc.querySelector('#empty').before(blank);
      doc.documentElement.classList.add('draft-empty');
    }
  }
  const {cover,logo,mode}=draft.style;
  const showLogo=!draft.style.hideHeading && !logo && (!cover || mode==='logo');
  const slots=hero.querySelector('.edit-slots');
  slots.hidden=!!cover && !showLogo;
  slots.querySelector('[data-slot=cover]').hidden=!!cover;
  slots.querySelector('[data-slot=logo]').hidden=!showLogo;
  hero.classList.toggle('empty-hero',!cover);
  hero.classList.toggle('missing-mark',showLogo && mode==='logo');
}
function sizePreview() {
  const canvas=$('#canvas'), frame=$('#preview'), wrap=$('#wrap');
  if (!canvas || !frame) return;
  const {clientWidth:w,clientHeight:h}=canvas;
  if (!w || !h) return;
  const phone=device==='phone';
  const width=phone?390:Math.max(1280,w);
  const scale=phone && !mobile.matches?Math.min(1,h/844,w/width):Math.min(1,w/width);
  const height=phone && !mobile.matches?844:Math.round(h/scale);
  frame.style.width=width+'px';
  frame.style.height=height+'px';
  frame.style.transform='scale('+scale+')';
  wrap.style.width=width*scale+'px';
  wrap.style.height=height*scale+'px';
  wrap.classList.toggle('phone',phone);
  document.querySelectorAll('[data-device]').forEach(node=>node.setAttribute('aria-pressed',String(node.dataset.device===device)));
}
const previewObserver=new ResizeObserver(()=>requestAnimationFrame(sizePreview));
function renderDesign() {
  space.innerHTML=`<aside id="inspector"></aside>
  <section id="stage">
    <div class="stage-head">
      <span class="template">${t('Панорама','Panorama')}</span>
      <div class="devices segmented">${ib('device','screen',t('Компьютер','Desktop'),'data-device="screen"')}${ib('device','phone',t('Телефон','Phone'),'data-device="phone"')}</div>
      <a id="open-preview" target="_blank" rel="noopener" href="${previewURL()}">${t('Предпросмотр','Preview')}${icon('eye')}</a>
    </div>
    <div id="canvas"><div id="wrap"><iframe id="preview" title="${t('Предпросмотр галереи','Gallery preview')}" src="${previewURL()}"></iframe></div></div>
  </section>`;
  renderInspector();
  $('#preview').addEventListener('load',sendStyle);
  $('#open-preview').onclick=async e=>{
    if (revision===saved) return;
    e.preventDefault();
    const page=window.open('about:blank','_blank');
    try {
      await flush();
      if (page) {page.opener=null;page.location.replace(previewURL());}
      else location.assign(previewURL());
    } catch (error) {page?.close();report(error);}
  };
  previewObserver.observe($('#canvas'));
  sizePreview();
}
function segments(key,options,label='') {
  return `<div class="segmented" data-group="${key}" role="group" aria-label="${esc(label)}">${options.map(([value,text])=>
    `<button data-act="choice" data-value="${value}" aria-pressed="${draft.style[key]===value}">${text}</button>`).join('')}</div>`;
}
const sliderDefaults={shade:36,focus:55,scale:100,rotation:0,columns:4,gap:6};
function slider(key,label,min,max,unit='') {
  const value=draft.style[key], initial=sliderDefaults[key];
  const percent=n=>(n-min)*100/(max-min)+'%';
  const reset=t('Сбросить','Reset')+' '+label.toLowerCase()+' ('+initial+unit+')';
  return `<div class="slider"><label for="range-${key}">${label}</label>
    <div class="track">
      <input id="range-${key}" type="range" min="${min}" max="${max}" value="${value}" data-style="${key}" data-unit="${unit}" style="--level:${percent(value)}">
      <div class="reset-line"><button data-act="reset-slider" data-key="${key}" style="left:${percent(initial)}" ${attrs(reset)}></button></div>
    </div>
    <output for="range-${key}">${value}${unit}</output></div>`;
}
function setSlider(key,value) {
  const input=$('#range-'+key);
  input.value=value;
  input.dispatchEvent(new Event('input',{bubbles:true}));
}
function field(key,label,hint='') {
  const value=esc(draft.style[key]);
  const input=key==='subtitle'?`<textarea rows="2" data-style="subtitle" maxlength="240" placeholder="${hint}">${value}</textarea>`:
    `<input type="${key==='website'?'url':'text'}" data-style="${key}" value="${value}" maxlength="${key==='website'?1024:240}" placeholder="${esc(hint)}">`;
  return `<label class="field">${label}${input}</label>`;
}
function section(id,title,content,expanded) {
  return `<details id="${id}" ${expanded?'open':''}><summary>${title}${icon('down')}</summary><div class="settings">${content}</div></details>`;
}
function renderInspector() {
  const panel=$('#inspector');
  if (!panel) return;
  const scroll=panel.scrollTop;
  const opened=new Set([...panel.querySelectorAll('details[open]')].map(e=>e.id));
  const open=id=>panel.children.length?opened.has(id):['cover','identity','grid'].includes(id);
  const style=draft.style, cover=draft.assets[style.cover], logo=draft.assets[style.logo];
  const sizes=[['short',t('Низкая','Short')],['normal',t('Средняя','Medium')],['tall',t('Высокая','Tall')]];
  const palette=['#ffffff','#f7f4f0','#d3c7b7','#8d9788','#383634','#0f0e0d'];
  const toggle=(key,label)=>`<label class="option">${label}<input type="checkbox" role="switch" data-toggle="${key}" ${style[key]?'':'checked'}></label>`;
  const custom=draft.assets[style.fontId];
  const fonts=[['rubik','Rubik'],['fraunces','Fraunces']];
  if(custom)fonts.push(['custom',esc(custom.file)]);
  panel.innerHTML=
    section('grid',t('Основное','Essentials'),`
      <div class="setting"><span>${t('Язык галереи','Gallery language')}</span>${segments('language',[['ru','Русский'],['en','English']],t('Язык галереи','Gallery language'))}</div>
      ${segments('layout',[['mosaic',icon('mosaic')+t('Мозаика','Mosaic')],['tiles',icon('grid')+t('Сетка','Grid')]],t('Раскладка','Layout'))}
      ${slider('columns',t('Столбцы','Columns'),2,6)}
      ${slider('gap',t('Интервал','Spacing'),0,24,' px')}`,open('grid'))+
    section('theme',t('Стиль страницы','Page style'),`
      <div class="setting"><span>${t('Шрифт','Typeface')}</span></div>
      <div class="type-picker">${segments('font',fonts,t('Шрифт','Typeface'))}${ib('font','plus',t('Загрузить шрифт','Upload font'))}</div>
      <div class="setting"><span>${t('Фон','Background')}</span>
        <div class="color-value"><input type="color" data-style="background" value="${style.background}" ${attrs(t('Выбрать цвет','Choose color'))}>
        <input id="hex" maxlength="7" spellcheck="false" aria-label="HEX" value="${style.background}"></div></div>
      <div class="palette">${palette.map(c=>`<button data-act="color" data-color="${c}" ${attrs(c)} style="background:${c}" aria-pressed="${style.background===c}"></button>`).join('')}</div>
      <div class="setting"><span>${t('Кнопки','Buttons')}</span>${segments('buttons',[['square',t('Прямые','Square')],['soft',t('Мягкие','Soft')],['round',t('Круглые','Round')]],t('Форма кнопок','Button shape'))}</div>`,open('theme'))+
    section('cover',t('Обложка','Cover'),`
      ${toggle("hideCover",t("Показывать панораму","Show panorama"))}
      <div class="settings-group" ${style.hideCover?"hidden":""}><div class="cover-field"><button class="cover-pick ${cover?'':'placeholder'}" data-act="cover">
       ${cover?`<img src="${cover.src}" alt="" style="object-position:50% ${style.focus}%">`:''}
       <span>${icon(cover?'swap':'plus')}${cover?t('Заменить','Replace'):t('Выбрать обложку','Choose cover')}</span>
      </button>
      ${cover?ib('no-cover','close',t('Убрать обложку','Remove cover')):''}</div>
      <div class="setting"><span>${t('Высота','Height')}</span>${segments('height',sizes,t('Высота обложки','Cover height'))}</div>
      ${slider('shade',t('Затемнение','Shade'),0,85,'%')}
      ${slider('focus',t('Позиция по вертикали','Vertical position'),0,100,'%')}</div>`,open('cover'))+
    section('identity',t('Заголовок','Heading'),`
      ${toggle('hideHeading',t('Показывать заголовок','Show heading'))}
      <div class="settings-group" ${style.hideHeading?'hidden':''}>${segments('mode',[['title',t('Текст','Text')],['logo',t('Логотип','Logo')]],t('Тип заголовка','Heading type'))}
      ${style.mode==='logo'?(logo?`<div class="logo-row">
          <button data-act="logo" class="logo-pick" ${attrs(t('Заменить логотип','Replace logo'))}><img src="${logo.src}" alt=""></button>
          <button data-act="logo" class="subtle">${t('Заменить','Replace')}</button>
          ${ib('rotate','rotate',t('Повернуть на 90°','Rotate 90°'))}
          ${ib('no-logo','bin',t('Убрать логотип','Remove logo'))}</div>
          ${slider('rotation',t('Поворот','Rotation'),-180,180,'°')}`:
          `<button class="placeholder logo-empty" data-act="logo">${icon('plus')}${t('Загрузить логотип','Upload logo')}</button>`):field('title',t('Название','Title'),draft.name)}
      ${slider('scale',t('Размер','Size'),50,150,'%')}</div>
      ${toggle('hideCaption',t('Подпись','Caption'))}
      <div ${style.hideCaption?'hidden':''}>${field('subtitle',t('Подпись','Caption'),t('Короткое описание','Short description'))}</div>`,open('identity'))+
    section('author',t('Автор','Author'),toggle('hideAuthor',t('Ссылка на автора','Author link'))+`<div class="settings-group" ${style.hideAuthor?'hidden':''}>`+field('author',t('Текст ссылки','Link label'))+
      field('website',t('Сайт фотографа','Photographer website'),'https://')+
      `<p class="muted">${t('Ссылка появится в конце галереи. Оставьте адрес пустым, чтобы скрыть её.','The link appears below the gallery. Leave the address blank to hide it.')}</p></div>`,open('author'));
  panel.scrollTop=scroll;
  rotateThumbnail(style.rotation);
  panel.oninput=e=>{
    const input=e.target, key=input.dataset.style;
    if (!key || key==='website') return;
    const value=input.type==='range'?Number(input.value):input.value;
    if (input.type==='range') {
      input.closest('.slider').querySelector('output').textContent=value+input.dataset.unit;
      input.style.setProperty('--level',(value-input.min)*100/(input.max-input.min)+'%');
    }
    if (key==='rotation') rotateThumbnail(value);
    if (key==='focus' && $('.cover-pick img')) $('.cover-pick img').style.objectPosition='50% '+value+'%';
    if (key==='background') syncPalette(value);
    applyStyle(key,value);
  };
  panel.onchange=e=>{
    const input=e.target;
    if(input.dataset.toggle){
      applyStyle(input.dataset.toggle,!input.checked);
      renderInspector();
      return;
    }
    if(input.id==='hex'){
      const color='#'+input.value.trim().replace(/^#/,'').toLowerCase();
      if(/^#[a-f0-9]{6}$/.test(color))applyStyle('background',color);
      syncPalette(draft.style.background);
      return;
    }
    if (input.dataset.style!=='website') return;
    let value=input.value.trim();
    if (value && !/^https?:\/\//i.test(value)) value='https://'+value;
    try {
      if (value && !new URL(value).hostname) throw Error();
    } catch {
      input.value=draft.style.website;
      notify(message('url'));
      return;
    }
    input.value=value;
    applyStyle('website',value);
  };
}
function rotateThumbnail(value) {
  const img=$('.logo-pick img');
  if (!img) return;
  img.style.rotate=value+'deg';
  img.style.scale=1-.4*Math.abs(Math.sin(value*Math.PI/180));
}
function syncPalette(color) {
  document.querySelectorAll('[data-color]').forEach(el=>el.setAttribute('aria-pressed',String(color===el.dataset.color)));
  $('[data-style=background]').value=$('#hex').value=color;
}
function applyStyle(key,value) {
  if (draft.style[key]===value) return;
  draft.style[key]=value;
  changed();
  sendStyle();
}
function setCover(id) {
  if(id&&draft.style.hideCover)applyStyle('hideCover',false);
  applyStyle('cover',id);
  if (tab==='design') renderInspector();
  else renderFiles();
}
Object.assign(actions,{
  device:button=>{device=button.dataset.device;sizePreview();},
  color:button=>{syncPalette(button.dataset.color);applyStyle('background',button.dataset.color);},
  choice:async button=>{
    const group=button.parentElement;
    const key=group.dataset.group, value=button.dataset.value;
    if (value===draft.style[key]) return;
    applyStyle(key,value);
    for (const option of group.children) option.setAttribute('aria-pressed',String(option===button));
    if (key==='mode') renderInspector();
    if (key==='language') {
      await flush();
      if ($('#preview')) $('#preview').src=previewURL();
    }
  },
  'reset-slider':button=>setSlider(button.dataset.key,sliderDefaults[button.dataset.key]),
  rotate:()=>setSlider('rotation',draft.style.rotation>90?draft.style.rotation-270:draft.style.rotation+90),
  'no-cover':()=>setCover(''),
  font:()=>pick('font'),
  logo:()=>pick('logo'),
  'no-logo':()=>{
    draft.style.logo='';
    draft.style.rotation=0;
    applyStyle('mode','title');
    renderInspector();
  },
  cover:()=>{
    if (!draft.items.length) return pick('cover');
    const choices=draft.items.map(item=>draft.assets[item.id]);
    dialog(t('Обложка','Cover'),`<button type="button" class="secondary" data-act="upload-cover">${icon('upload')}${t('Загрузить фото или видео','Upload photo or video')}</button>
      <div class="picks">${choices.map(asset=>`<button type="button" data-act="use-cover" data-id="${asset.id}" aria-pressed="${asset.id===draft.style.cover}" ${attrs(asset.file)}>
      <img src="${asset.src}" alt="" loading="lazy">${asset.kind==='video'?icon('movie'):''}</button>`).join('')}</div>`,null,true);
  },
  'upload-cover':()=>{modal.close();pick('cover');},
  'use-cover':button=>{modal.close();setCover(button.dataset.id);}
});
