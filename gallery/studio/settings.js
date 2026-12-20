'use strict';

Object.assign(paths,{
  profile:'M3 21v-1a9 7 0 0 1 18 0v1M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
  server:'M3 3h18v7H3z M3 14h18v7H3z M6 6.5h1 M6 17.5h1 M11 6.5h7 M11 17.5h7',
  forward:'m9 6 6 6-6 6'
});
const settingsPages=()=>[
  ['profile','profile',t('Мой профиль','My profile')],
  ['storage','drive',t('Хранилище','Storage')],
  ['users','users',t('Пользователи','Users')],
  ['server','server',t('Сервер','Server')],
  ['images','photo',t('Миниатюры','Thumbnails')]
];
function settingsPage(hash) {
  if (hash==='account') return 'profile';
  if (hash==='users') return account.admin?'users':'profile';
  if (hash!=='settings' && !hash.startsWith('settings/')) return '';
  const tab=hash.split('/')[1];
  return !account.admin?'profile':settingsPages().some(([id])=>tab===id)?tab:'profile';
}
const personInfo=a=>`<div class="person"><span class="avatar">${initials(a)}</span><div>
  <h3>${esc(a.name)}</h3><span class="muted">${esc(a.email)}</span></div></div>`;
const prefRow=(key,value,hint='')=>`<div class="pref-row"><div><h3>${key}</h3>
  ${hint?`<p>${hint}</p>`:''}</div><div class="pref-value">${value}</div></div>`;
const settingsTitle=(title,extra='')=>`<div class="settings-title"><h1>${title}</h1>${extra}</div>`;
let settingsDraft;
async function renderSettings(id,ticket) {
  const pages=settingsPages().slice(0,account.admin?5:1);
  const title=pages.find(([key])=>key===id)[2];
  document.title=title+' — OpenFolio';
  const label=t('Настройки','Settings');
  const nav=pages.map(([key,symbol,text],i)=>`${i===1?`<h3>${t('Администрирование','Administration')}</h3>`:''}
    <a href="#settings/${key}" ${id===key?'aria-current="page"':''}>${icon(symbol)}${text}</a>`).join('');
  space.className='preferences';
  if(account.admin)$('#subnav').innerHTML=`<aside class="settings-menu"><div role="navigation" aria-label="${label}">${nav}</div></aside>`;
  space.innerHTML=`<div class="settings-layout">
    ${account.admin?`<label class="mobile-settings">${icon('settings')}${label}${icon('down')}
      <select id="settingsPicker" aria-label="${label}">${pages.map(([key,,name])=>`<option value="${key}" ${id===key?'selected':''}>${name}</option>`).join('')}</select>
    </label>`:''}
    <section id="preferences"></section></div>`;
  if ($('#settingsPicker')) $('#settingsPicker').onchange=e=>location.hash='settings/'+e.target.value;
  space.scrollTop=0;
  const panel=$('#preferences');
  panel.setAttribute('aria-busy','true');
  try {
    if (id==='profile') renderProfile(panel,title);
    else if (['users','storage'].includes(id)) {
      const data=await api('/api/accounts');
      if (ticket===navigation) renderStorage(panel,title,data,id);
    } else {
      const data=await api('/api/admin/settings');
      if (ticket===navigation) renderConfiguration(panel,title,data,id);
    }
  } catch(e) {
    if(ticket===navigation) panel.innerHTML=settingsTitle(title)+`<p class="inline-error">${message(e.message)}</p>
      <button class="secondary" data-act="refresh-settings">${t('Повторить','Retry')}</button>`;
  } finally {if(ticket===navigation) panel.removeAttribute('aria-busy');}
}

function renderProfile(panel,title){
  const language=`<select id="studioLanguage" aria-label="${t('Язык кабинета','Studio language')}">
    <option value="ru" ${english?'':'selected'}>Русский</option><option value="en" ${english?'selected':''}>English</option></select>`;
  panel.innerHTML=settingsTitle(title)+`<div class="identity">${personInfo(account)}
    ${ib('edit-profile','edit',t('Изменить имя','Edit name'))}</div>
    <div class="pref-section">
      ${prefRow(t('Язык кабинета','Studio language'),language,t('Язык клиентской галереи выбирается в оформлении проекта.','Choose the client language in each project’s design settings.'))}
      ${prefRow(t('Пароль','Password'),`<button class="secondary" data-act="change-password">${t('Сменить пароль','Change password')}</button>`)}
    </div>
    <section class="pref-section profile-usage">
      <h2>${t('Моё хранилище','My storage')}</h2>
      ${meter(account)}
      <p class="muted">${account.available>=0?t('Доступно для загрузки ','Available for uploads ')+bytes(account.available)+'. ':''}${t('Учитываются оригиналы и копии для просмотра. Файлы, убранные из галереи, остаются на диске.','Originals and viewing copies count. Files removed from a gallery remain on disk.')}</p>
    </section>
    <button class="logout" data-act="logout">${icon('logout')}${t('Выйти из аккаунта','Sign out')}</button>`;
  $('#studioLanguage').onchange=async e=>{
    e.target.disabled=true;
    try{await savePreferences(account.name,e.target.value);}
    catch(err){e.target.disabled=false;e.target.value=t('ru','en');report(err);}
  };
}
async function savePreferences(name,language){
  await api('/api/session/preferences','PUT',{name,language});
  localStorage.setItem('polka.studio.locale',language);
  await route();
  notify(t('Профиль обновлён','Profile updated'));
}
Object.assign(actions,{
  'refresh-settings':()=>route(),
  'edit-profile':()=>askName(t('Имя в кабинете','Display name'),account.name,t('Сохранить','Save'),name=>savePreferences(name,t('ru','en'))),
});

function serverPanel({system,config}){
  const os=({darwin:'macOS',windows:'Windows',linux:'Linux'})[system.os]||system.os;
  const tools=system.ffmpeg&&system.ffprobe;
  const hardware=[
    [t('Система','System'),esc(os)+' / '+esc(system.arch)],
    [t('Логические ядра','Logical processors'),system.cpu],
    [t('Оперативная память','Memory'),system.memory>0?bytes(system.memory):t('Нет данных','Unavailable')],
    [t('Видеофайлы','Video support'),tools?t('FFmpeg и ffprobe доступны','FFmpeg and ffprobe available'):t('Не установлен ','Missing ')+[!system.ffmpeg?'FFmpeg':'',!system.ffprobe?'ffprobe':''].filter(Boolean).join(', ')],
    [t('Каталог данных','Data directory'),`<code>${esc(system.path)}</code>`],
    [t('Доступ','Network access'),`<span id="currentOrigin">${esc(account.origin)||t('Только этот компьютер','This computer only')}</span>`]
  ];
  const workers=`<select aria-label="${t('Одновременная обработка','Concurrent jobs')}" name="workers">${[1,2,3,4].map(n=>`<option value="${n}" ${n===config.workers?'selected':''}>${n}</option>`).join('')}</select>`;
  const reserve=`<label class="unit-field"><input type="number" name="reserve" min="0" step="any" required inputmode="decimal" aria-label="${t('Резерв','Reserve')}" value="${config.reserve/GB}"><span>${t('ГиБ','GiB')}</span></label>`;
  return `<section class="pref-section host-info"><h2>${t('О системе','System information')}</h2>
    <dl>${hardware.map(([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
    ${!tools?`<p class="muted">${t('Чтобы загружать видео, установите оба инструмента и добавьте их в PATH.','Install both tools and add them to PATH to upload videos.')}</p>`:''}
  </section>
  <section class="pref-section"><h2>${t('Домен','Domain')}</h2>
    ${system.originOverride?`<p class="muted">${t('Адрес задан параметром запуска -origin.','The public address is set by the -origin flag.')}</p>`:`
      <label class="field">${t('Адрес для публичных ссылок','Public link domain')}
        <input name="domain" inputmode="url" autocomplete="off" autocapitalize="off" maxlength="253" spellcheck="false" value="${esc(config.domain)}" placeholder="photos.example.com"></label>
      <p class="settings-note">${t('Оставьте поле пустым для работы на этом компьютере. При смене домена старые ссылки перестанут открываться.','Leave blank for local use. Changing domains will break links to the old address.')}</p>
      <details class="domain-help"><summary>${t('Как подключить домен','Connect a domain')}${icon('down')}</summary>
        <ol><li>${t('В DNS добавьте запись A для своего домена с публичным IP сервера.','Create an A record pointing to your server’s public IP.')}</li>
          <li>${t('Направьте порты 80 и 443 на Caddy на том же сервере. Сохраните этот блок в Caddyfile и примените конфигурацию.','Forward ports 80 and 443 to Caddy on the same server. Apply this block in your Caddyfile.')}</li></ol>
        <pre id="proxyExample"></pre>
        <p>${t('Сохраните настройки и откройте кабинет по новому адресу через мобильную сеть. DNS и HTTPS настраиваются отдельно.','Save settings and open the new studio URL on a cellular connection. DNS and HTTPS require separate setup.')}</p>
        <code id="domainCheck"></code>
      </details>`}
  </section>
  <section class="pref-section"><h2>${t('Ресурсы','Resources')}</h2>
    ${prefRow(t('Резерв свободного места','Keep free'),reserve,t('OpenFolio остановит загрузки, если они затронут резерв диска. Ноль отключает ограничение.','OpenFolio blocks uploads that would use the reserve. Set zero to disable it.'))}
    <p id="reserveNote" role="status"></p>
    ${prefRow(t('Параллельная обработка','Concurrent jobs'),workers,t('Сколько файлов можно обрабатывать одновременно. Для маломощного NAS выберите один.','Number of files processed at once. Choose one for a low-power NAS.'))}
  </section>`;
}
function imagePanel({config,defaults}){
  const options=(key,title,description,sizes)=>{
    const quality=key+'Quality',initial=defaults[quality];
    const px=t('пикс.','px');
    return `<section class="pref-section derivative">
      <h2>${title}</h2><p class="muted">${description}</p>
      <div class="copy-controls">
        <label class="field">${t('Длинная сторона','Long edge')}
          <select name="${key}">${[...new Set([...sizes,config[key]])].sort((a,b)=>a-b).map(n=>`<option value="${n}" ${n===config[key]?'selected':''}>${n} ${px}</option>`).join('')}</select>
        </label>
        <div class="slider"><label for="${quality}">${t('Качество JPEG','JPEG quality')}<output for="${quality}">${config[quality]}%</output></label>
          <input type="range" min="55" max="98" step="1" name="${quality}" id="${quality}" value="${config[quality]}">
          <div class="reset-line"><button type="button" data-original="${quality}" style="left:${(initial-55)/43*100}%" ${attrs(t('Вернуть ','Reset to ')+initial+'%')}></button></div>
        </div>
      </div>
    </section>`;
  };
  return `<p class="settings-intro">${t('Эти настройки применяются к новым загрузкам. Оригиналы и уже созданные копии останутся без изменений.','Changes apply to new uploads. Originals and existing copies stay unchanged.')}</p>
    ${options('thumbnail',t('Сетка галереи','Gallery grid'),t('Небольшие копии фотографий для быстрого просмотра всей серии.','Small copies help the whole collection load quickly.'),[480,640,840,1080,1280])}
    ${options('preview',t('Крупный просмотр','Full screen'),t('Для открытой фотографии и обложки. Чем больше размер, тем лучше видны детали на больших экранах.','For individual photos and covers. A larger size preserves more detail on big screens.'),[1600,1920,2400,3200,3840])}
    <p class="settings-note">${t('Изображения с прозрачностью сохраняются в PNG. На них влияет только размер.','Images with transparency use PNG. Only the size setting affects them.')}</p>`;
}

function renderConfiguration(panel,title,data,page){
  const server=page==='server';
  panel.innerHTML=settingsTitle(title)+`<form id="config">
    ${server?serverPanel(data):imagePanel(data)}
    <div class="config-actions">
      <button type="button" class="subtle" id="useDefaults">${icon('reload')}${t('По умолчанию','Restore defaults')}</button>
      <button type="submit" class="primary" disabled>${t('Сохранить','Save changes')}</button>
    </div><p class="inline-error" role="alert"></p>
  </form>`;
  const form=$('#config'),save=form.querySelector('button[type=submit]');
  const fields=[...form.querySelectorAll('select,input')];
  const resources=fields.filter(f=>f.name!=='domain');
  let original=data.config;
  const current=()=>{
    const result={...original};
    for (const field of fields) result[field.name]=field.name==='domain'?field.value.trim().toLowerCase():field.name==='reserve'?Math.round(Number(field.value)*GB):Number(field.value);
    return result;
  };
  const fill=(field,source)=>field.value=source[field.name]/(field.name==='reserve'?GB:1);
  const hash=location.hash;
  const sync=()=>{
    const next=current();
    const dirty=fields.some(f=>!f.validity.valid || next[f.name]!==original[f.name]);
    settingsDraft=dirty?hash:null;
    save.disabled=!dirty;
    $('#useDefaults').disabled=resources.every(f=>f.validity.valid && next[f.name]===data.defaults[f.name]);
    form.querySelector('.inline-error').textContent='';
    if(server) {
      if($('#proxyExample')){
        const domain=next.domain||'photos.example.com';
        $('#proxyExample').textContent=domain+' {\n    reverse_proxy 127.0.0.1:'+data.system.port+'\n}';
        $('#domainCheck').textContent='https://'+domain+'/studio/';
      }
      const low=data.system.free>=0 && next.reserve>=data.system.free && next.reserve>0;
      $('#reserveNote').textContent=low?t('Резерв исчерпает всё свободное место. Загрузки будут приостановлены.','The reserve will use all free space. Uploads will be blocked.'):'';
    }
    for (const range of form.querySelectorAll('input[type=range]')){
      range.style.setProperty('--level',(range.value-range.min)/(range.max-range.min)*100+'%');
      range.closest('.slider').querySelector('output').value=range.value+'%';
    }
  };
  form.oninput=sync;
  form.onchange=sync;
  $('#useDefaults').onclick=()=>{resources.forEach(field=>fill(field,data.defaults));sync();};
  for (const b of form.querySelectorAll('[data-original]')) b.onclick=()=>{
    fill(form.elements.namedItem(b.dataset.original),data.defaults);sync();
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if(save.disabled)return;
    const values=current();
    form.inert=true;
    try{
      const updated=await api('/api/admin/settings','PUT',values);
      if(!form.isConnected)return;
      original=updated;
      if(server&&!data.system.originOverride){
        account.origin=updated.domain?'https://'+updated.domain:'';
        $('#currentOrigin').textContent=account.origin||t('Только этот компьютер','This computer only');
      }
      sync();
      notify(t('Настройки сохранены','Settings saved'));
    }catch(error){form.querySelector('.inline-error').textContent=message(error.message);}
    finally{form.inert=false;}
  };
  sync();
}
function leavingSettings(){
  if(!settingsDraft)return false;
  const goTo=location.hash;
  history.replaceState(null,'',settingsDraft);
  if ($('#settingsPicker')) $('#settingsPicker').value=settingsPage(settingsDraft.slice(1));
  dialog(t('Не сохранять изменения?','Discard changes?'),`<p>${t('Настройки сервера останутся прежними.','The server will keep its previous settings.')}</p>
    ${submitRow(t('Не сохранять','Discard'))}`,()=>{
      settingsDraft=null;
      history.replaceState(null,'',goTo||location.pathname);
      return route();
    });
  return true;
}
