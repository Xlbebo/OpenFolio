'use strict';

const $ = selector => document.querySelector(selector);
const topbar = $('#top'), space = $('#workspace'), modal = $('#modal');
const mobile = matchMedia('(max-width: 760px)');
let english = localStorage.getItem('polka.studio.locale') === 'en';
const t = (ru, en) => english ? en : ru;
const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths = {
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
const brand = () => `<a class="brand" href="#" ${attrs(t('Все проекты','All projects'))}><img src="/studio/mark.svg" alt="">Polka</a>`;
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
  const label=errorCode?t('Не сохранено','Unsaved'):changing?t('Сохраняю…','Saving…'):t('Сохранено','Saved');
  state.innerHTML=(errorCode?icon('reload'):changing?'':icon('check'))+`<span>${label}</span>`;
  state.title=errorCode?message(errorCode):label;
  state.classList.toggle('error',!!errorCode);
  state.disabled=!errorCode;
  const updated=draft.link && draft.liveVersion===draft.version && !changing;
  publish.innerHTML= updated ? icon('link')+t('Ссылка','Share') : draft.link?t('Обновить','Update'):t('Опубликовать','Publish');
  publish.disabled=busy;
  $('#live').hidden=!draft.link || updated;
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
      const {name,version,items,folders,style}=draft;
      const meta=await api(endpoint(),'PUT',{name,version,items,folders,style});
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
  document.title=(draft?draft.name:t('Проекты','Projects'))+' — Polka';
  topbar.className=draft?'editor-header':'home-header';
  if (!draft) {
    const inSettings=!!settingsPage(location.hash.slice(1));
    topbar.innerHTML=brand()+`<div class="account-links">
      ${inSettings?`<a class="settings-link" href="#">${icon('back')}${t('Проекты','Projects')}</a>`:
        `<a class="settings-link" href="#settings" ${attrs(t('Настройки','Settings'))}>${icon('design')}${t('Настройки','Settings')}</a>`}
      <a class="avatar" href="#settings/profile" ${attrs(t('Мой профиль','My profile'))}>${initials(account)}</a></div>`;
    return;
  }
  const tabs=[['files',t('Материалы','Media')],['design',t('Оформление','Design')],['notes',t('Обратная связь','Feedback')],['stats',t('Статистика','Statistics')]];
  topbar.innerHTML=`<div class="trail">${brand()}<a class="back icon" href="#" ${attrs(t('Проекты','Projects'))}>${icon('back')}</a>
    <button id="title" data-act="rename"><span>${esc(draft.name)}</span>${icon('edit')}</button></div>
    <nav>${tabs.map(([id,text])=>`<button data-tab="${id}" aria-pressed="${tab===id}">${icon(id)}${text}</button>`).join('')}</nav>
    <div class="head-actions"><button id="state" data-act="retry"></button>
      ${ib('access','link',t('Ссылка на галерею','Gallery link'),'id="live" hidden')}
      <button id="publish" class="primary" data-act="access"></button></div>`;
  status();
}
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
    <button class="primary" data-act="create">${icon('plus')}${t('Новый проект','New project')}</button></div>
    ${projects.length?`<div class="cards">${projects.map(card).join('')}</div>`:`<button class="create-first" data-act="create">${icon('plus')}${t('Создать первую галерею','Create your first gallery')}</button>`}
    <a class="quota-line" href="#settings/profile">${icon('drive')}${usageText(account)}</a></section>`;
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
    account.available=session.available;
    const settings=settingsPage(id);
    const next=id && !settings?await api('/api/projects/'+encodeURIComponent(id)):null;
    if (ticket!==navigation) return;
    draft=next;
    revision=saved=0;
    errorCode=null;
    resetFiles();
    previewObserver.disconnect();
    tab=draft?.items.length?'design':'files';
    renderHeader();
    if (settings) await renderSettings(settings,ticket);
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
  space.innerHTML=`<section class="inbox"><div class="row-title"><h1>${t('Обратная связь','Feedback')}</h1>${ib('refresh','reload',t('Обновить','Refresh'))}</div><div id="feedback"></div></section>`;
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
async function access() {
  await flush();
  const project=draft, policy=await api(endpoint()+'/access');
  if (project!==draft) return;
  const live=!!draft.link, edited=draft.version!==draft.liveVersion;
  const expired=policy.expires && Date.now()>=policy.expires*1000;
  const link=live?location.origin+draft.link:'';
  const text=!live?t('После публикации вы получите ссылку на галерею.','Publishing creates a link to this gallery.'):
    expired?t('Срок действия ссылки истёк. Продлите доступ или отключите ограничение.','This link has expired. Extend or remove the deadline.'):
    edited?t('У клиента пока предыдущая версия. При обновлении ссылка останется прежней.','Clients still see the previous version. Updating keeps the same link.'):
    t('По этой ссылке открывается опубликованная версия.','This link opens the published gallery.');
  const until=policy.expires?calendarDay(new Date(policy.expires*1000-1)):'';
  const row=(key,label,symbol)=>{
    const checked=!!policy[key];
    const field=key==='expires'?
      `<input type="date" name="expires" aria-label="${t('Последний день доступа','Last day of access')}" value="${until}" max="9999-12-30" required>
        <small class="muted">${t('Включая выбранный день по вашему времени.','Includes the selected date in your time zone.')}</small>`:
      `<span class="secret-field"><input name="${key}" aria-label="${label}" type="password" ${checked?'':'required'} minlength="4" maxlength="128" autocomplete="new-password"
          placeholder="${checked?t('Уже установлен. Введите новый для замены','Already set. Enter a new one to change it'):t('Минимум 4 символа','At least 4 characters')}">
        ${ib('reveal','eye',t('Показать пароль','Show password'))}</span>`;
    return `<div class="policy-row"><label>${icon(symbol)}${label}
      <input role="switch" type="checkbox" data-enable="${key}" ${checked?'checked':''}></label>
      <div class="policy-field" ${checked?'':'hidden'}>${field}</div></div>`;
  };
  dialog(t('Ссылка на галерею','Gallery link'),`<p>${text}</p>
    ${live?`<div class="share"><input id="address" readonly aria-label="URL" value="${esc(link)}">${ib('copy','copy',t('Скопировать','Copy'))}
    <a class="icon" target="_blank" rel="noopener" href="${draft.link}" ${attrs(t('Открыть','Open'))}>${icon('eye')}</a></div>`:''}
    <div id="policy">
      ${row('view',t('Пароль на просмотр','Viewing password'),'eye')}
      ${row('download',t('Пароль на скачивание','Download password'),'lock')}
      ${row('expires',t('Срок действия','Expiration date'),'calendar')}
    </div>
    <p class="notice">${t('Пока ссылка открывается только на этом компьютере.','The link currently works only on this computer.')}</p>
    <div class="dialog-foot share-controls">
      ${live?`<button type="button" class="danger" data-act="unpublish">${t('Снять с публикации','Unpublish')}</button>`:''}
      ${live?`<button type="button" id="saveAccess" class="${edited?'secondary':'primary'}" hidden>${t('Сохранить доступ','Save access')}</button>`:''}
      ${edited?`<button type="submit" class="primary" ${draft.items.length?'':'disabled'}>${live?t('Обновить','Update'):t('Опубликовать','Publish')}</button>`:''}
    </div>
    ${draft.items.length?'':`<p>${message('empty')}</p>`}`,async button=>{
      const next={revision:policy.revision,expires:0};
      for (const key of ['view','download']) {
        const input=form.elements.namedItem(key);
        if (input.disabled) next[key]='';
        else if (input.value) next[key]=input.value;
      }
      const dateField=form.elements.namedItem('expires');
      if (!dateField.disabled) {
        const day=new Date(dateField.value+'T00:00:00');
        day.setDate(day.getDate()+1);
        next.expires=dateField.value===until?policy.expires:day.getTime()/1000;
      }
      const caption=button.textContent;
      const video=Object.values(project.assets).some(a=>a.kind==='video');
      button.textContent=video && !form.elements.namedItem('download').disabled?
        t('Подготовка видео…','Preparing video…'):t('Сохраняю…','Saving…');
      try {
        await setPublished(true,next,button.id==='saveAccess');
        if (project===draft && modal.open && form.isConnected) await access();
      } finally {button.textContent=caption;}
      return false;
    });
  const form=modal.querySelector('form');
  const save=$('#saveAccess');
  const sync=event=>{
    let changed=false;
    for (const toggle of form.querySelectorAll('[data-enable]')) {
      const key=toggle.dataset.enable, input=form.elements.namedItem(key);
      const box=input.closest('.policy-field');
      input.disabled=box.hidden=!toggle.checked;
      if (event?.target===toggle && toggle.checked) input.focus();
      if (!!policy[key]!==toggle.checked || (toggle.checked && input.value!==(key==='expires'?until:''))) changed=true;
    }
    if (save) {
      save.hidden=!changed;
      save.type=changed?'submit':'button';
    }
  };
  form.oninput=sync;
  sync();
}
async function setPublished(live,access,accessOnly=false) {
  const project=draft;
  const action=!live?'unpublish':accessOnly?'access':'publish';
  const meta=await api(endpoint()+'/'+action,'POST',{version:project.version,access});
  if (project!==draft) return;
  Object.assign(draft,meta);
  status();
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
  access,
  unpublish:()=>dialog(t('Отключить ссылку?','Disable link?'),`<p>${t('Старая ссылка перестанет работать. При следующей публикации появится новая.','The current link will stop working. Publishing again creates a new one.')}</p>${submitRow(t('Отключить','Disable'))}`,()=>setPublished(false)),
  copy:async()=>{
    $('#address').select();
    try {await navigator.clipboard.writeText($('#address').value);}
    catch {if (!document.execCommand('copy')) return;}
    $('[data-act=copy]').innerHTML=icon('check');
  }
};
document.addEventListener('click',async e=>{
  const target=e.target.closest('button,a');
  if (!target || target.disabled) return;
  try {
    if (target.dataset.tab) await switchTab(target.dataset.tab);
    else if (target.dataset.act) await actions[target.dataset.act](target,e);
  } catch(error) {report(error);}
});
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

async function renderStats() {
  const id=draft.id;
  space.innerHTML=`<section class="inbox"><div class="row-title"><h1>${t('Статистика','Statistics')}</h1>${ib('refresh','reload',t('Обновить','Refresh'))}</div><div id="metrics"></div></section>`;
  try {
    const {total,week}=await api(endpoint()+'/stats');
    if (draft?.id!==id || tab!=='stats') return;
    const metrics=$('#metrics');
    const names={
      views:t('Открытия галереи','Gallery views'),
      singles:t('Скачано файлов','File downloads'),
      archives:t('Скачано архивов','ZIP downloads')
    };
    const number=n=>n.toLocaleString(t('ru-RU','en-US'));
    metrics.innerHTML=`<div class="totals">${Object.entries(names).map(([key,title])=>
      `<button data-metric="${key}"><span>${title}</span><strong>${number(total[key])}</strong></button>`).join('')}</div>
      <div class="row-title"><h2 id="metric-title"></h2><span class="muted">${t('7 дней','7 days')}</span></div>
      <div id="week"></div>
      <p class="muted">${t('Сверху показаны итоги за всё время. Каждое открытие опубликованной ссылки учитывается отдельно. Предпросмотры не учитываются.','Totals cover all time. Each visit to the published link counts separately. Previews are excluded.')}</p>`;
    function plot(key) {
      metrics.querySelectorAll('button').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.metric===key)));
      $('#metric-title').textContent=names[key];
      const peak=Math.max(...week.map(d=>d[key]));
      if (!peak) {
        const blank=document.createElement('p');
        blank.className='quiet-week muted';
        blank.textContent=key==='views'?t('За последние 7 дней галерею ещё не открывали.','No gallery visits in the past 7 days.'):
          key==='archives'?t('За последние 7 дней архивы не скачивали.','No ZIP downloads in the past 7 days.'):
          t('За последние 7 дней отдельные файлы не скачивали.','No individual file downloads in the past 7 days.');
        $('#week').replaceChildren(blank);
        return;
      }
      $('#week').innerHTML=week.map(d=>{
        const date=new Date(d.day+'T12:00:00').toLocaleDateString(t('ru-RU','en-GB'),{day:'numeric',month:'short'});
        return `<div class="day"><span>${number(d[key])}</span><i style="height:${Math.max(.5,100*d[key]/peak)}%"></i><time datetime="${d.day}">${date}</time></div>`;
      }).join('');
    }
    for (const button of metrics.querySelectorAll('button')) button.onclick=()=>plot(button.dataset.metric);
    plot('views');
  } catch(e) {report(e);}
}
