'use strict';

const $ = selector => document.querySelector(selector);
const topbar = $('#top'), space = $('#workspace'), modal = $('#modal');
const mobile = matchMedia('(max-width: 760px)');
let english = localStorage.getItem('polka.studio.locale') === 'en';
const t = (ru, en) => english ? en : ru;
const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths = {
  projects:'M3 5.5Q3 4 4.5 4H9l2.5 3h8Q21 7 21 8.5v10Q21 20 19.5 20h-15Q3 20 3 18.5Z M3 10h18',
  settings:'M11 3h2l.8 2.2 2 .8 2.2-1 1.6 1.6-1 2.2.9 2L22 11v2l-2.5.8-.9 2 1 2.2-1.6 1.6-2.2-1-2 .9L13 22h-2l-.8-2.5-2-.9-2.2 1L4.4 18l1-2.2-.9-2L2 13v-2l2.5-.8.9-2-1-2.2L6 4.4l2.2 1 2-.9Z M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  activity:'M2 12h5l3-8 4 16 3-8h5',
  transfer:'M7 3v17m-4-4 4 4 4-4 M17 21V4m-4 4 4-4 4 4',
  globe:'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0 M2 12h20 M12 2c-5.3 5-5.3 15 0 20 5.3-5 5.3-15 0-20',
  shield:'M12 2 4 5v6c0 5 3 8 8 11 5-3 8-6 8-11V5Z M9 12l2 2 4-4',
  search:'M3 10.5a7.5 7.5 0 1 0 15 0 7.5 7.5 0 1 0-15 0 M16 16l5 5',
  drop:'M12 2C10 6 5 10 5 14a7 7 0 0 0 14 0c0-4-5-8-7-12Z M8.5 14a3.5 3.5 0 0 0 3.5 3.5',
  uploadFolder:'M3 18V5h6l2 2h10v11 M12 21V11m-4 4 4-4 4 4',
  save:'M4 12.5 9.5 18 20 6',
  chart:'M3 4v16h18 M6 14l4-5 4 3 6-7',
  timer:'M4 14a8 8 0 1 0 16 0 8 8 0 1 0-16 0 M10 2h4 M12 6V2 M12 14l3-4',
  warning:'M10.5 4a1.7 1.7 0 0 1 3 0l8 14a1.5 1.5 0 0 1-1.5 2H4a1.5 1.5 0 0 1-1.5-2Z M12 9v4 M12 16.5h.01',
  back:'M20 12H4m7-7-7 7 7 7', down:'m6 9 6 6 6-6',
  plus:'M12 4v16M4 12h16', close:'M5 5l14 14m0-14L5 19', check:'m4 12 5 5L20 6',
  eye:'M2 12s3.7-7 10-7 10 7 10 7-3.7 7-10 7S2 12 2 12Z M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  rotate:'M20 5v6h-6m6 0a8 8 0 1 0-3 7', stats:'M4 20V10m8 10V4m8 16v-7', upload:'M4 15v5h16v-5M12 15V3m-5 5 5-5 5 5',
  photo:'M3 4h18v16H3z M3 16l5-5 5 5 3-3 5 5 M15 8.5a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  folder:'M2 5h8l2 2h10v13H2z', grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  edit:'M4 16 17 3l4 4L8 20l-5 1z M14 6l4 4', bin:'M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7',
  files:'M3 3h18v14H3z M6 21h12 M3 14l5-5 5 5 3-3 5 5 M15 7h1',
  design:'M3 6h3m5 0h10M3 18h10m5 0h3 M6 6a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0 M13 18a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  notes:'M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9l-6 4V5a1 1 0 0 1 1-1Z M7 9h10m-10 4h6',
  screen:'M2 4h20v13H2z M12 17v4m-5 0h10', phone:'M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2z M11 19h2',
  link:'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 4a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  copy:'M9 9h12v12H9z M5 15H3V3h12v2', movie:'M6 3l14 9-14 9Z',
  reload:'M20 10a8.5 8.5 0 1 0-.8 7M20 4v6h-6', move:'M2 5h8l2 2h10v13H2z M8 13h8m-3-3 3 3-3 3',
  swap:'M3 8h17l-4-4M21 16H4l4 4', mosaic:'M3 4h6v6H3z M13 4h8v6h-8z M3 14h9v6H3z M16 14h5v6h-5z'
};
const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`;
const attrs = label => `title="${esc(label)}" aria-label="${esc(label)}"`;
const ib = (action, symbol, label, extra='') => `<button type="button" class="icon" data-act="${action}" ${attrs(label)} ${extra}>${icon(symbol)}</button>`;
const brand = () => `<a class="brand" href="#" ${attrs(t('Все проекты','All projects'))}><img src="/studio/logo.svg" alt="OpenFolio"></a>`;
const date = (seconds, time=false) => new Date(seconds*1000).toLocaleString(t('ru-RU','en-GB'),{
  day:'numeric', month:'short',year:'numeric',...(time?{hour:'2-digit',minute:'2-digit'}:{})
});
const endpoint = () => '/api/projects/'+draft.id;
const previewURL = () => '/preview/'+draft.id+'/';
let draft, tab, busy=false, device=mobile.matches?'phone':'screen', toastTimer, revision=0, saved=0, pending, saveTimer, errorCode, navigation=0;
function notify(text) {
  const toast=$('#toast');
  toast.textContent=text;
  toast.hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>toast.hidden=true,4200);
}
function message(code) {
  return ({
    domain:t('Введите имя домена без https://, порта и пути.','Enter a domain without https://, a port or a path.'),
    slug:t('Адрес должен содержать от 2 до 64 латинских букв или цифр. Внутри можно использовать дефис и подчёркивание.','Use 2–64 letters or digits, with optional hyphens or underscores inside.'),
    slug_taken:t('Этот адрес уже занят. Выберите другой.','This address is taken. Choose another.'),
    font:t('Не удалось открыть шрифт. Поддерживаются TTF, OTF, WOFF и WOFF2 до 8 МиБ.','Could not open font. Use TTF, OTF, WOFF or WOFF2 up to 8 MiB.'),
    settings_conflict:t('Настройки изменились в другой вкладке. Обновите страницу.','Settings changed in another tab. Please reload.'),
    reserve:t('Резерв должен быть меньше объёма диска.','The reserve must be smaller than the disk.'),
    reserve_reached:t('На диске осталось только резервное место. Обратитесь к администратору.','The disk has reached its reserve. Contact the administrator.'),
    link_password:t('Пароль для галереи должен содержать не менее 4 символов.','Use at least 4 characters for gallery passwords.'),
    playback:t('Не удалось подготовить копию видео. Проверьте FFmpeg с libx264 и место на диске.','Could not prepare the video. Check FFmpeg with libx264 and available disk space.'),
    sign_in:t('Сеанс завершён. Войдите снова.','Your session expired. Sign in again.'),
    credentials:t('Проверьте почту и пароль.','Check your email and password.'),
    email:t('Проверьте адрес почты.','Check the email address.'),
    email_taken:t('Этот адрес уже используется.','This email is already in use.'),
    password:t('Нужно не менее 8 символов без пробелов по краям.','Use at least 8 characters excluding outer spaces.'),
    current_password:t('Текущий пароль не подходит.','Incorrect current password.'),
    too_many:t('Слишком много попыток. Повторите через минуту.','Too many attempts. Try again in a minute.'),
    forbidden:t('Недостаточно прав.','Permission denied.'),
    quota:t('Недостаточно места в хранилище аккаунта. Увеличьте лимит или обратитесь к администратору.','Account storage limit reached. Increase the quota or contact your administrator.'),
    conflict:t('Проект изменён в другой вкладке. Перезагрузите страницу, чтобы увидеть последнюю версию.','Changed in another tab. Reload to see the latest version.'),
    format:t('Не удалось прочитать файл. Проверьте формат.','Cannot read the file. Check its format.'),
    ffmpeg:t('Для приёма видео установите FFmpeg с ffprobe.','Install FFmpeg with ffprobe to upload videos.'),
    size:t('Проверьте размер файла. Лимит для логотипа составляет 16 МБ, для остальных файлов 64 ГБ.','Size limit is 16 MB for logos and 64 GB for other files.'),
    pixels:t('Предел для снимка составляет 80 Мп.','Image exceeds 80 MP.'),
    url:t('Проверьте адрес сайта в разделе «Автор».','Check the website in the Author section.'),
    empty:t('Сначала добавьте фото или видео.','Add photos or videos first.'),
    disk:t('Проверьте свободное место и доступ к диску.','Check storage space and permissions.'),
    not_found:t('Проект не найден.','Project not found.'),
    invalid:t('Проверьте заполненные поля.','Check the form fields.')
  })[code] || t('Нет связи с сервером. Повторите попытку.','Connection failed. Please try again.');
}
const report = error => notify(message(error.message));
async function api(url, method='GET', value) {
  const init={method,cache:'no-store'};
  if (value) {
    init.headers={'Content-Type':'application/json'};
    init.body=JSON.stringify(value);
  }
  const response=await fetch(url,init);
  const data=await response.json();
  if (data.error==='sign_in' && account) {account=null; location.reload();}
  if (!response.ok) throw Error(data.error);
  return data;
}
function status() {
  const state=$('#state'), publish=$('#publish');
  if (!draft || !state) return;
  const changing=revision!==saved;
  const label=errorCode?t('Не сохранено','Unsaved'):changing?t('Сохраняю…','Saving…'):t('Черновик сохранён','Draft saved');
  state.innerHTML=(errorCode?icon('reload'):changing?'':icon('check'))+`<span>${label}</span>`;
  state.title=errorCode?message(errorCode):label;
  state.classList.toggle('error',!!errorCode);
  state.disabled=!errorCode;
  publish.textContent=draft.link?t('Сохранить','Save'):t('Опубликовать','Publish');
  publish.disabled=busy || !!(draft.link&&draft.liveVersion===draft.version&&!changing);
  $('#live').hidden=!draft.link;
  $('#live').disabled=busy;
}
function changed() {
  revision++;
  errorCode=null;
  status();
  clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>flush().catch(report),440);
}
async function flush() {
  clearTimeout(saveTimer);
  if (pending) await pending;
  if (saved===revision || !draft) return;
  const run=async()=>{
    while (saved!==revision) {
      const current=revision;
      const {name,version,items,folders,style,feedbackOff}=draft;
      const meta=await api(endpoint(),'PUT',{name,version,items,folders,style,feedbackOff});
      Object.assign(draft,meta);
      saved=current;
      errorCode=null;
      status();
    }
  };
  pending=run();
  try { await pending; }
  catch(e) { errorCode=e.message; status(); throw e; }
  finally { pending=null; }
}

function dialog(title,content,submit,wide=false) {
  modal.classList.toggle('wide',wide);
  modal.innerHTML=`<form><div class="dialog-head"><h2 id="modal-title">${esc(title)}</h2>${ib('close','close',t('Закрыть','Close'))}</div>${content}</form>`;
  modal.querySelector('form').onsubmit=async e=>{
    e.preventDefault();
    if (!submit) return;
    const button=e.submitter || modal.querySelector('[type=submit]');
    if (!button || button.disabled || e.target.hasAttribute('aria-busy')) return;
    e.target.setAttribute('aria-busy','true');
    button.disabled=true;
    try {
      if (await submit(button)!==false) modal.close();
    } catch (error) {
      const msg=modal.querySelector('.inline-error') || document.createElement('p');
      msg.className='inline-error';
      msg.textContent=message(error.message);
      e.target.append(msg);
    } finally { button.disabled=false; e.target.removeAttribute('aria-busy'); }
  };
  if (!modal.open) modal.showModal();
}
const submitRow = label => `<div class="dialog-foot"><button type="button" data-act="close">${t('Отмена','Cancel')}</button><button type="submit" class="primary">${label}</button></div>`;
function askName(label,initial,action,submit,max=80) {
  dialog(label,`<input id="name" required autocomplete="off" maxlength="${max}" aria-label="${esc(label)}" value="${esc(initial)}" autofocus>${submitRow(action)}`,()=>{
    const field=$('#name');
    if (!field.value.trim()) {field.focus();return false;}
    return submit(field.value.trim());
  });
  $('#name').select();
}
function renderHeader() {
  document.documentElement.lang=t('ru','en');
  document.title=(draft?draft.name:t('Проекты','Projects'))+' — OpenFolio';
  topbar.className=draft?'editor-header':'home-header';
  if (!draft) {
    const hash=location.hash.slice(1);
    const current=settingsPage(hash)?'settings':hash==='links'?'links':'';
    const links=[['','projects',t('Проекты','Projects')],['links','link',t('Публичные ссылки','Public links')],['settings','settings',t('Настройки','Settings')]];
    const capacity=account.disk;
    const total=capacity?.total>0?capacity.total:account.quota;
    const used=capacity?.total>0?total-capacity.free:account.used;
    const summary=total?bytes(used)+t(' из ',' of ')+bytes(total):usageText(account);
    topbar.innerHTML=brand()+`<nav class="rail-nav" aria-label="${t('Кабинет','Studio')}">${links.map(([id,glyph,label])=>
      `<a class="${id==='settings'?'settings-link':''}" href="#${id}" ${id===current?'aria-current="page"':''}>${icon(glyph)}<span>${label}</span></a>`).join('')}</nav>
      <div id="subnav"></div>
      <div class="rail-foot">
        <a class="rail-storage" href="#settings/${account.admin?'storage':'profile'}"><span>${icon('drive')}${t('Хранилище','Storage')}</span>
          <strong>${summary}</strong>
          ${total?`<i><b style="width:${Math.min(100,used*100/total)}%"></b></i>`:''}</a>
        <div class="connection"><span id="online" role="status"></span><span>v${esc(account.version)}</span></div>
      </div>`;
    onlineStatus(true);
    return;
  }
  const tabs=[['files',t('Материалы','Media')],['design',t('Оформление','Design')],['notes',t('Обратная связь','Feedback')],['stats',t('Статистика','Statistics')]];
  topbar.innerHTML=`<div class="trail"><a class="back icon" href="#" ${attrs(t('Проекты','Projects'))}>${icon('back')}</a>
    <button id="title" data-act="rename"><span>${esc(draft.name)}</span>${icon('edit')}</button></div>
    <nav class="project-nav">${tabs.map(([id,text])=>`<button data-tab="${id}" aria-pressed="${tab===id}">${icon(id)}${text}</button>`).join('')}</nav>
    <div class="head-actions"><button id="state" data-act="retry"></button>
      <button id="live" class="secondary" data-act="access" ${attrs(t('Изменить доступ','Edit access'))}>${icon('link')}<span>${t('Изменить доступ','Edit access')}</span></button>
      <button id="publish" class="primary" data-act="publish"></button></div>`;
  status();
}
function onlineStatus(ok) {
  const node=$('#online');
  if(!node)return;
  node.classList.toggle('offline',!ok);
  node.textContent=ok?t('Сервер в сети','Server online'):t('Нет связи','Disconnected');
}
async function checkConnection() {
  if(!$('#online')||document.hidden)return;
  try {
    const res=await fetch('/api/session',{cache:'no-store',signal:AbortSignal.timeout(6000)});
    onlineStatus(res.ok);
  }catch{onlineStatus(false);}
}
setInterval(checkConnection,30000);
addEventListener('online',checkConnection);
addEventListener('offline',()=>onlineStatus(false));
async function home(ticket) {
  const projects=await api('/api/projects');
  if (ticket!==navigation) return;
  const card=p=>{
    const expired=p.expires>0 && Date.now()>=p.expires*1000;
    const label=!p.link?t('Черновик','Draft'):expired?t('Срок ссылки истёк','Link expired'):p.liveVersion===p.version?t('Опубликован','Published'):t('Есть изменения','Unpublished changes');
    return `<a class="card" href="#${p.id}">
      <div class="card-picture">${p.thumb?`<img src="${p.thumb}" loading="lazy" alt="">`:icon('photo')}
        <span class="badge">${label}</span></div>
      <div class="card-name"><h2>${esc(p.name)}</h2></div>
      <div class="card-info"><span>${p.count} ${t('файл'+(p.count%10===1 && p.count%100!==11?'':p.count%10>=2 && p.count%10<=4 && ![12,13,14].includes(p.count%100)?'а':'ов'),p.count===1?'file':'files')}</span><span>${date(p.modified)}</span></div></a>`;
  };
  space.className='home';
  space.innerHTML=`<section class="library"><div class="library-title"><h1>${t('Проекты','Projects')} <sup>${projects.length}</sup></h1>
    ${projects.length?`<button class="primary" data-act="create">${icon('plus')}${t('Новый проект','New project')}</button>`:''}</div>
    ${projects.length?`<div class="cards">${projects.map(card).join('')}</div>`:`<button class="create-first" data-act="create">${icon('plus')}${t('Создать первую галерею','Create your first gallery')}</button>`}
</section>`;
}

async function route() {
  if (leavingSettings()) return;
  if (space.classList.contains('preferences')) $('#toast').hidden=true;
  const ticket=++navigation;
  if (busy) {
    history.replaceState(null,'','#'+draft.id);
    notify(t('Дождитесь окончания загрузки.','Please wait for the upload to finish.'));
    return;
  }
  try {await flush();}
  catch(e) {history.replaceState(null,'','#'+draft.id);report(e);return;}
  if (ticket!==navigation) return;
  modal.close();
  const id=location.hash.slice(1);
  try {
    const session=await api('/api/session');
    if (ticket!==navigation) return;
    account=session.account;
    if (!account) {draft=null;renderLogin(session.setup);return;}
    if (account.language) english=account.language==='en';
    Object.assign(account,{available:session.available,version:session.version,disk:session.disk,origin:session.origin});
    const settings=settingsPage(id);
    const next=id && id!=='links' && !settings?await api('/api/projects/'+encodeURIComponent(id)):null;
    if (ticket!==navigation) return;
    draft=next;
    revision=saved=0;
    errorCode=null;
    resetFiles();
    previewObserver.disconnect();
    tab=draft?.items.length?'design':'files';
    renderHeader();
    space.scrollTop=0;
    if(id==='links')await renderLinks(ticket);
    else if (settings) await renderSettings(settings,ticket);
    else if (draft) renderTab();
    else await home(ticket);
  } catch(e) {
    report(e);
    if (id) {history.replaceState(null,'',location.pathname);route();}
  }
}
function renderTab() {
  previewObserver.disconnect();
  space.className=tab;
  space.replaceChildren();
  if (tab==='design') renderDesign();
  if (tab==='files') renderFiles();
  if (tab==='notes') renderComments();
  if (tab==='stats') renderStats();
}
async function switchTab(next) {
  if (busy || next===tab) return;
  await flush();
  tab=next;
  renderHeader();
  renderTab();
}
async function renderComments() {
  const key=draft.id;
  space.innerHTML=`<aside class="section-side"><h2>${t('Комментарии','Comments')}</h2>
    <label class="option">${t('Разрешить комментарии','Allow comments')}<input type="checkbox" role="switch" id="allowNotes" ${draft.feedbackOff?'':'checked'}></label>
    <p class="muted">${t('Настройка действует для всех ссылок после публикации. Прежние сообщения сохраняются.','Applies to all links after publishing. Existing messages are kept.')}</p></aside>
    <section class="inbox"><div class="row-title"><h1>${t('Обратная связь','Feedback')}</h1>${ib('refresh','reload',t('Обновить','Refresh'))}</div><div id="feedback"></div></section>`;
  $('#allowNotes').onchange=e=>{draft.feedbackOff=!e.target.checked;changed();};
  try {
    const comments=await api(endpoint()+'/comments');
    if (draft?.id!==key || tab!=='notes') return;
    $('#feedback').innerHTML=comments.length?comments.map(({photo,time,text})=>`<article>
      <a target="_blank" rel="noopener" href="${photo.large}"><img src="${photo.src}" alt="${esc(photo.file)}"></a>
      <div><h3>${esc(photo.file)}</h3><time>${date(time,true)}</time><p>${esc(text)}</p></div></article>`).join(''):
      `<p class="muted">${t('Здесь появятся комментарии к кадрам из опубликованной галереи.','Comments on photos in your published gallery will appear here.')}</p>`;
  } catch(e) {report(e);}
}
function calendarDay(day) {
  const part=n=>String(n).padStart(2,'0');
  return `${day.getFullYear()}-${part(day.getMonth()+1)}-${part(day.getDate())}`;
}
const actions={
  close:()=>modal.close(),
  create:()=>askName(t('Название проекта','Project name'),'',t('Создать','Create'),async name=>{
    const project=await api('/api/projects','POST',{name});
    location.hash=project.id;
  },100),
  rename:()=>askName(t('Название проекта','Project name'),draft.name,t('Сохранить','Save'),name=>{
    draft.name=name;
    changed();
    renderHeader();
    if (tab==='design') sendStyle();
  },100),
  locale:()=>{
    // Before sign-in the language is local to this browser.
    english=!english;
    localStorage.setItem('polka.studio.locale',t('ru','en'));
    route();
  },
  retry:()=>flush(),
  refresh:()=>tab==='stats'?renderStats():renderComments(),
};
document.addEventListener('click',async e=>{
  const target=e.target.closest('button,a');
  if (!target || target.disabled) return;
  try {
    if (target.dataset.tab) await switchTab(target.dataset.tab);
    else if (target.dataset.act) await actions[target.dataset.act](target,e);
  } catch(error) {report(error);}
});
modal.addEventListener('close',()=>{if(!modal.open)modal.replaceChildren();});
modal.addEventListener('click',e=>{
  if (e.target===modal) modal.close();
});
window.addEventListener('hashchange',route);
window.addEventListener('DOMContentLoaded',route);
window.addEventListener('beforeunload',event=>{
  if (busy || revision!==saved || settingsDraft) { event.preventDefault(); event.returnValue=true; }
});
document.addEventListener('visibilitychange',()=>{
  if (document.hidden) flush().catch(report);
});
