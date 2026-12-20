'use strict';

const linkAddress=slug=>(account.origin||location.origin)+'/g/'+slug+'/';
const past=link=>link.expires>0&&link.expires*1000<=Date.now();
let linkList=[];
function shareBar(slug){
  const href=linkAddress(slug);
  return `<div class="share"><input id="address" readonly aria-label="URL" value="${esc(href)}">
    ${ib('copy','copy',t('Скопировать','Copy'),`data-slug="${esc(slug)}"`)}
    <a class="icon" target="_blank" rel="noopener" href="${esc(href)}" ${attrs(t('Открыть','Open'))}>${icon('eye')}</a></div>`;
}
const localNotice=()=>account.origin?'':`<p class="notice">${t('Пока ссылка открывается только на этом компьютере.','This link currently works only on this computer.')}</p>`;
function linkRow(link){
  const until=past(link)?t('Срок истёк','Expired'):link.expires?t('До ','Until ')+date(link.expires-1):t('Бессрочно','No expiry');
  const label=link.blocked?t('Только просмотр','View only'):link.download?t('Скачивание по паролю','Download password'):t('Скачивание разрешено','Downloads on');
  return `<article class="link-row">
    <div><a href="#${link.project}" class="link-name">${esc(link.name)}</a>
      <a target="_blank" rel="noopener" class="link-path" href="${esc(linkAddress(link.slug))}">/g/${esc(link.slug)}/</a>
      ${link.note?`<p>${esc(link.note)}</p>`:''}</div>
    <div class="link-status"><strong class="${past(link)?'expired':''}">${link.view?icon('lock'):icon('globe')}${until}</strong><span>${label}</span></div>
    <div class="link-options">${ib('copy','copy',t('Скопировать ссылку','Copy link'),`data-slug="${link.slug}"`)}
    ${ib('edit-link','edit',t('Изменить доступ','Edit access'),`data-slug="${link.slug}"`)}</div>
  </article>`;
}
async function renderLinks(ticket){
  const links=await api('/api/links');
  if(ticket!==navigation)return;
  linkList=links;
  const title=t('Публичные ссылки','Public links');
  document.title=title+' — OpenFolio';
  space.className='home links';
  space.innerHTML=`<section class="library">
    <div class="library-title"><h1>${title}<sup>${links.length}</sup></h1>
      ${links.length?`<button data-act="add-link" class="primary">${icon('plus')}${t('Новая ссылка','New link')}</button>`:''}</div>
    ${links.length?`<div class="link-filters"><label>${icon('search')}<input type="search" id="linkSearch" placeholder="${t('Проект или адрес','Project or address')}" aria-label="${t('Поиск','Search')}"></label>
      <select id="linkFilter" aria-label="${t('Состояние ссылок','Link status')}"><option value="all">${t('Все ссылки','All links')}</option>
      <option value="active">${t('Активные','Active')}</option><option value="expired">${t('Истёкшие','Expired')}</option></select></div>`:''}
    <div id="linkList"></div>${links.length?localNotice():''}</section>`;
  if(!links.length){
    $('#linkList').innerHTML=`<section class="blank-state">${icon('link')}<h2>${t('Здесь будут ссылки на галереи','Your gallery links will appear here')}</h2>
      <p>${t('Откройте проект и нажмите «Опубликовать».','Open a project and choose Publish.')}</p><a class="primary" href="#">${t('К проектам','Go to projects')}</a></section>`;
    return;
  }
  const filter=()=>{
    const mode=$('#linkFilter').value;
    const search=$('#linkSearch').value.toLowerCase().trim();
    const shown=links.filter(link=>(mode==='all'||past(link)===(mode==='expired'))&&[link.name,link.note,linkAddress(link.slug)].join(' ').toLowerCase().includes(search));
    $('#linkList').innerHTML=shown.map(linkRow).join('')||`<p class="blank-state">${t('Ничего не найдено','No results')}</p>`;
  };
  $('#linkFilter').onchange=$('#linkSearch').oninput=filter;
  filter();
}
async function openAccess(){
  await flush();
  const id=draft.id;
  const links=await api('/api/links');
  if(draft?.id!==id)return;
  linkList=links.filter(l=>l.project===id);
  if(!linkList.length)return editLink(null);
  if(linkList.length===1)return editLink(linkList[0]);
  dialog(t('Доступ к галерее','Gallery access'),`<div class="share-list">${linkList.map(linkRow).join('')}</div>
    <button class="secondary" data-act="add-link">${icon('plus')}${t('Ещё одна ссылка','Add another link')}</button>${localNotice()}`,null,true);
}
function editLink(link,extra=false,selected){
  const project=draft;
  const creating=!link;
  const policy=link||{revision:0,expires:0};
  const until=policy.expires?calendarDay(new Date(policy.expires*1000-1)):'';
  const options=extra&&!project?[...new Map(linkList.map(l=>[l.project,l])).values()]:[];
  const row=(key,label)=>{
    const checked=!!policy[key];
    return `<div class="policy-row"><label>${label}<input type="checkbox" role="switch" data-enable="${key}" ${checked?'checked':''}></label>
      <div class="policy-field" ${checked?'':'hidden'}>${key==='expires'?`<input type="date" name="expires" aria-label="${label}" value="${until}" max="9999-12-30" required>
        <div class="quick-dates">${[1,7,30,90,365].map((n,i)=>`<button type="button" data-days="${n}">${t(['День','Неделя','30 дней','90 дней','Год'],['Day','Week','30 days','90 days','Year'])[i]}</button>`).join('')}</div>
        <small class="muted">${t('Включая выбранный день по вашему времени.','Includes this date in your time zone.')}</small>`:
        `<span class="secret-field"><input name="${key}" aria-label="${label}" type="password" ${checked?'':'required'} minlength="4" maxlength="128" autocomplete="new-password" placeholder="${checked?t('Установлен. Введите новый для замены','Enter a new password to change it'):t('Минимум 4 символа','At least 4 characters')}">
          ${ib('reveal','eye',t('Показать пароль','Show password'))}</span>`}</div></div>`;
  };
  const enabled=!policy.blocked;
  dialog(creating?extra?t('Новая ссылка','New link'):t('Опубликовать галерею','Publish gallery'):t('Изменить доступ','Edit access'),`
    ${options.length?`<label class="field">${t('Проект','Project')}<select name="project">${options.map(l=>`<option value="${l.project}">${esc(l.name)}</option>`).join('')}</select></label>`:''}
    ${link?shareBar(link.slug):''}
    ${past(policy)?`<p class="expired">${t('Срок действия ссылки истёк. Измените дату или отключите ограничение.','This link has expired. Change or remove the deadline.')}</p>`:''}
    <div class="address-fields">
      <label class="field">${t('Свой URL-адрес','Custom address')}
        <span class="slug"><span>/g/</span><input name="slug" placeholder="${t('Автоматически','Automatic')}" maxlength="64" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(policy.slug||'')}"></span></label>
      <label class="field">${t('Заметка для себя','Private note')}<input name="note" value="${esc(policy.note)}" maxlength="240" placeholder="${t('Например, для редакции','For example, for the editor')}"></label>
    </div>
    <div id="policy">
      ${row('view',t('Пароль на просмотр','Viewing password'))}
      <div class="policy-row"><label>${t('Разрешить скачивание','Allow downloads')}<input type="checkbox" role="switch" name="allowDownload" ${enabled?'checked':''}></label></div>
      ${row('download',t('Пароль на скачивание','Download password'))}
      ${row('expires',t('Срок действия','Expiration date'))}
    </div>
    ${localNotice()}
    ${link?`<button type="button" class="more-link" data-act="add-link" data-project="${link.project}">${icon('plus')}${t('Ещё одна ссылка','Add another link')}</button>`:''}
    <div class="dialog-foot share-controls">
      ${link?`<button type="button" class="danger" data-act="unpublish" data-slug="${link.slug}">${t('Отключить ссылку','Disable link')}</button>`:''}
      <button type="submit" class="primary" id="saveAccess">${!creating?t('Сохранить доступ','Save access'):extra?t('Создать ссылку','Create link'):t('Опубликовать','Publish')}</button>
    </div>`,async button=>{
      const data={revision:policy.revision,expires:0,slug:field('slug').value.trim(),note:field('note').value.trim(),blocked:!field('allowDownload').checked};
      if(link)data.target=link.slug;
      for(const key of ['view','download']){
        const input=field(key);
        if(key==='download'&&data.blocked)continue;
        if(input.disabled)data[key]='';
        else if(input.value)data[key]=input.value;
      }
      if(!field('expires').disabled){
        const date=field('expires').value;
        const end=new Date(date+'T00:00:00');
        end.setDate(end.getDate()+1);
        data.expires=date===until?policy.expires:end.getTime()/1000;
      }
      const target=project||link||options.find(l=>l.project===field('project').value);
      const key=project?.id||target.project;
      const action=link?'access':extra?'share':'publish';
      const text=button.textContent;
      button.textContent=t('Сохраняю…','Saving…');
      try{
        const result=await api('/api/projects/'+key+'/'+action,'POST',{version:target.version,access:data});
        if(project&&project===draft){Object.assign(project,result);status();}
        if(!form.isConnected||!modal.open)return false;
        const slug=result.address;
        if(!project)await route();
        showAddress(slug);
        return false;
      }finally{button.textContent=text;}
    });
  const form=modal.querySelector('form');
  const field=name=>form.elements.namedItem(name);
  if(options.length&&selected)field('project').value=selected;
  const sync=e=>{
    for(const toggle of form.querySelectorAll('[data-enable]')){
      const key=toggle.dataset.enable,input=field(key);
      const hidden=key==='download'&&!field('allowDownload').checked;
      toggle.closest('.policy-row').hidden=hidden;
      input.disabled=input.closest('.policy-field').hidden=hidden||!toggle.checked;
      if(e?.target===toggle&&toggle.checked)input.focus();
    }
  };
  form.oninput=sync;
  for(const button of form.querySelectorAll('[data-days]'))button.onclick=()=>{
    const day=new Date();
    day.setDate(day.getDate()+Number(button.dataset.days)-1);
    field('expires').value=calendarDay(day);
  };
  sync();
}
function showAddress(slug){
  dialog(t('Ссылка на галерею','Gallery link'),`${shareBar(slug)}${localNotice()}
    <div class="dialog-foot"><button type="button" data-act="access-result" data-slug="${slug}">${t('Изменить доступ','Edit access')}</button>
      <button type="button" class="primary" data-act="close">${t('Готово','Done')}</button></div>`);
}
Object.assign(actions,{
  publish:async()=>{
    await flush();
    if(!draft.items.length)return notify(message('empty'));
    if(!draft.link)return editLink(null);
    const project=draft;
    const button=$('#publish');
    button.disabled=true;
    button.textContent=t('Сохраняю…','Saving…');
    try{
      const meta=await api(endpoint()+'/publish','POST',{version:project.version});
      if(project!==draft)return;
      project.liveVersion=meta.liveVersion;
      project.link=meta.link;
      notify(t('Галерея обновлена','Gallery updated'));
    }finally{status();}
  },
  access:openAccess,
  'add-link':button=>editLink(null,true,button.dataset.project),
  'edit-link':button=>editLink(linkList.find(l=>l.slug===button.dataset.slug)),
  'access-result':async button=>{
    linkList=await api('/api/links');
    const link=linkList.find(l=>l.slug===button.dataset.slug);
    if(link)editLink(link);
  },
  unpublish:button=>{
    const link=linkList.find(l=>l.slug===button.dataset.slug);
    const last=linkList.filter(l=>l.project===link.project).length===1;
    dialog(t('Отключить ссылку?','Disable link?'),`<p>${last?t('Это последняя ссылка. Галерея будет снята с публикации, а проект сохранится.','This is the last link. The project will be unpublished and kept in your studio.'):t('Этот адрес перестанет работать. Другие ссылки останутся доступны.','This URL will stop working. Other links stay available.')}</p>${submitRow(t('Отключить','Disable'))}`,async()=>{
      const result=await api('/api/projects/'+link.project+'/revoke','POST',{version:link.version,access:{target:link.slug,revision:link.revision}});
      if(draft){Object.assign(draft,result);status();}else await route();
    });
  },
  copy:async button=>{
    const text=linkAddress(button.dataset.slug);
    try{await navigator.clipboard.writeText(text);}
    catch{
      const tmp=document.createElement('textarea');
      tmp.value=text;(modal.open?modal:document.body).append(tmp);tmp.select();
      const ok=document.execCommand('copy');tmp.remove();if(!ok)return;
    }
    button.innerHTML=icon('check');
    setTimeout(()=>button.innerHTML=icon('copy'),1600);
  }
});
