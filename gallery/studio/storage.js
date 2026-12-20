'use strict';

const sum=(list,fn)=>list.reduce((total,row)=>total+fn(row),0);
const amount=n=>n>=0?bytes(n):t('Нет данных','Unavailable');
const number=n=>n.toLocaleString(t('ru-RU','en-US'));
const colors={files:'#b5814e',others:'#778c84',outside:'#24211f',reserve:'#c7b9a2',free:'#ece7df'};

function breakdown(data,person){
  const {free,total,reserve,accounts}=data;
  const known=total>0&&free>=0;
  const used=sum(accounts,a=>a.used);
  const own=person?.used||0;
  const reserved=known?Math.min(free,reserve):0;
  const available=known?free-reserved:-1;
  const entries=person?[
    ['files',t('Этот аккаунт','This account'),own],
    ['others',t('Другие пользователи','Other users'),used-own]
  ]:[['files',t('Материалы OpenFolio','OpenFolio files'),used]];
  if (known) {
    entries.push(['outside',t('Система и другие данные','System and other data'),Math.max(0,total-free-used)]);
    if(reserve>0) entries.push(['reserve',t('Резерв диска','Disk reserve'),reserved]);
    entries.push(['free',t('Доступно для загрузки','Available for uploads'),available]);
  }
  return {known,used,available,entries,own};
}
const swatch=key=>`<i class="swatch" style="--color:${colors[key]}" aria-hidden="true"></i>`;
const legendRow=([key,label,value])=>`${swatch(key)}<span>${label}</span><strong>${amount(value)}</strong>`;
const capacitySegments=entries=>`<div class="capacity-track" aria-hidden="true">${entries.filter(e=>e[2]>0).map(([key,,value])=>
  `<i style="flex-grow:${value};background:${colors[key]}"></i>`).join('')}</div>`;
function volumeChart(data){
  const {known,entries}=breakdown(data);
  const {total,free}=data;
  let offset=0;
  const arcs=entries.map(([key,,value])=>{
    const length=value/Math.max(1,sum(entries,row=>row[2]))*100;
    const start=offset;
    offset+=length;
    if(!length)return '';
    return `<circle data-arc="${key}" cx="100" cy="100" r="88" pathLength="100" stroke="${colors[key]}" stroke-dasharray="${length} 100" stroke-dashoffset="${-start}"/>`;
  }).join('');
  const percent=known?Intl.NumberFormat(t('ru-RU','en-US'),{maximumFractionDigits:1}).format(100*(total-free)/total)+'%':'—';
  return `<section class="disk-overview" aria-label="${t('Диск с данными OpenFolio','OpenFolio data volume')}">
    <div class="capacity-ring" aria-hidden="true">
      <svg viewBox="0 0 200 200">${known?arcs:'<circle cx="100" cy="100" r="88" stroke="#e6e8eb"/>'}</svg>
      <div><strong>${percent}</strong><span>${t('занято','used')}</span></div>
    </div>
    <div class="disk-legend">
      <h2>${t('Объём диска','Disk capacity')}<span>${amount(total)}</span></h2>
      ${entries.map(row=>`<div data-legend="${row[0]}">${legendRow(row)}</div>`).join('')}
      ${!known?`<p class="muted">${t('Система не сообщает размер диска. Доступны данные OpenFolio.','Disk capacity is unavailable. Showing OpenFolio usage only.')}</p>`:''}
      ${known && data.reserve?`<small>${t('Свободно на диске с учётом резерва','Free on disk including reserve')} ${bytes(free)}</small>`:''}
    </div>
  </section>`;
}
function storageDetails(data) {
  const {used,available}=breakdown(data);
  const copies=Math.max(0,used-data.originals);
  const metrics=[
    [t('Оригиналы','Originals'),bytes(data.originals)],
    [t('Копии для просмотра','Viewing copies'),bytes(copies)],
    [t('Изображения','Images'),number(data.photos)],
    [t('Видео','Videos'),number(data.videos)]
  ];
  return `<section class="file-totals">${metrics.map(([label,value])=>`<div><span>${label}</span><strong>${value}</strong></div>`).join('')}</section>
    ${available===0?`<p class="storage-warning">${t('Свободное место для загрузок закончилось. Проверьте диск и размер резерва.','Uploads have no available space. Check the disk and reserve.')}</p>`:''}
    <div class="storage-heading"><h2>${t('По пользователям','By user')}</h2>
      <a href="#settings/users">${t('Управление','Manage')}${icon('forward')}</a></div>
    <div class="storage-users">${[...data.accounts].sort((a,b)=>b.used-a.used).map(a=>`<button data-id="${a.id}" data-act="edit-person" class="user-usage">
       <span class="avatar">${initials(a)}</span><span class="storage-name">${esc(a.name)}</span>
       <span class="usage-value">${bytes(a.used)}</span>
       <span class="usage-limit">${a.quota?t('из ','of ')+bytes(a.quota):t('Без лимита','No limit')}</span>${icon('edit')}
    </button>`).join('')}</div>
    <p class="settings-note">${t('Объём файлов учитывает все проекты, в том числе материалы, убранные из галерей. Встроенный пример ALTA в расчёт не входит.','Usage includes all projects and files removed from galleries. Built-in ALTA assets are excluded.')}</p>`;
}

function renderStorage(panel,title,data,page) {
  const add=`<button type="button" class="primary" data-act="add-person">${icon('plus')}${t('Добавить','Add user')}</button>`;
  const refresh=ib('refresh-settings','reload',t('Обновить данные','Refresh usage'));
  if(page==='users'){
    panel.innerHTML=settingsTitle(title,add)+`<div class="team">${data.accounts.map(a=>`<button class="member" data-act="edit-person" data-id="${a.id}">
      ${personInfo(a)}<span class="role">${a.disabled?t('Вход отключён','Disabled'):a.admin?t('Администратор','Administrator'):t('Фотограф','Photographer')}</span>${meter(a)}${icon('edit')}</button>`).join('')}</div>
      <a class="disk-summary" href="#settings/storage">${icon('drive')}${t('Хранилище','Storage')}
        <strong>${data.free>=0?t('Доступно ','Available ')+bytes(breakdown(data).available)+t(' из ',' of ')+bytes(data.total):t('Подробнее','Details')}</strong>${icon('forward')}</a>
      <p class="settings-note">${t('Выберите пользователя, чтобы изменить лимит или доступ. Каждый фотограф видит только свои проекты.','Select a user to edit storage or access. Each photographer sees only their projects.')}</p>`;
    return;
  }
  panel.innerHTML=settingsTitle(title,refresh)+volumeChart(data)+storageDetails(data);
  for(const row of panel.querySelectorAll('[data-legend]')){
    const circle=panel.querySelector(`[data-arc="${row.dataset.legend}"]`);
    if(!circle) continue;
    for(const node of [circle,row]){
      node.onpointerenter=()=>{row.classList.add('highlight');circle.classList.add('highlight');};
      node.onpointerleave=()=>{row.classList.remove('highlight');circle.classList.remove('highlight');};
    }
  }
}

function allocation(data,person){
  const {entries,known}=breakdown(data,person);
  return `<section class="allocation">
    <h3>${t('Диск сервера','Server disk')}<strong>${amount(data.total)}</strong></h3>
    ${known?capacitySegments(entries):''}
    <div class="allocation-legend">${entries.map(e=>`<div>${legendRow(e)}</div>`).join('')}</div>
    ${known?'':`<p class="muted">${t('Свободное место определить не удалось.','Free space is unavailable.')}</p>`}
    <label class="quota-field">${t('Лимит аккаунта','Account limit')}
      <span class="unit-field"><input type="number" step="any" min="0" max="4194304" name="quota" placeholder="${t('Без лимита','No limit')}" inputmode="decimal" value="${person.quota?person.quota/GB:''}">
      <span>${t('ГиБ','GiB')}</span></span></label>
    <div id="allowance" aria-live="polite"></div>
  </section>`;
}
function displayAllowance(data,person,input){
  const {own,available,known}=breakdown(data,person);
  const limit=Math.round(input.valueAsNumber*GB)||0;
  const left=limit?Math.max(0,limit-own):Infinity;
  const headroom=known?Math.min(available,left):left;
  const others=data.accounts.filter(a=>a.id!==person.id&&!a.disabled);
  const otherLimits=sum(others,a=>Math.max(0,a.quota-a.used));
  const warnings=[];
  if (limit>0 && limit<own) warnings.push(t('Уже занято больше лимита. Загрузки остановятся, существующие файлы сохранятся.','Current usage exceeds this limit. Uploads will stop. Existing files are safe.'));
  else if (limit>0&&known&&left>available) warnings.push(t('Лимит превышает доступное место на диске.','This limit exceeds the space available on disk.'));
  else if (known&&limit>0&&otherLimits+left>available) warnings.push(t('Свободного места не хватит, если все используют лимиты полностью.','The disk cannot accommodate all quotas in full.'));
  const extra=known&&available>0?`<div class="allowance-track"><i style="width:${Math.max(0,headroom/available*100)}%"></i></div>`:'';
  const label=Number.isFinite(headroom)?t('Можно загрузить ещё ','Can upload another ')+bytes(headroom):t('Без лимита','No limit');
  const remaining=known&&limit>0&&left<=available?`<span>${t('Останется ','Would leave ')}${bytes(available-headroom)}</span>`:'';
  $('#allowance').innerHTML=`<div class="allowance-value">${label}${remaining}</div>${extra}
    ${warnings.map(w=>`<p class="storage-warning">${w}</p>`).join('')}
    <small>${t('Пустое поле снимает лимит. Лимиты не резервируют место.','Leave blank for no limit. Quotas do not reserve disk space.')}</small>`;
}
async function personDialog(id) {
  const ticket=navigation;
  const data=await api('/api/accounts');
  if (ticket!==navigation)return;
  const person=id?data.accounts.find(a=>a.id===id):{used:0,quota:0};
  if(!person)throw Error('not_found');
  const self=id===account.id;
  const title=id?person.name:t('Новый фотограф','New photographer');
  dialog(title,`<div class="person-form">
    ${id?`<span class="muted">${esc(person.email)}</span>`:identityFields(true)}
    ${!id?secretField('password',t('Пароль от 8 символов','Password, 8 characters minimum')):''}
    ${allocation(data,person)}
    ${id&&!self?`<div class="access-fields">${secretField('password',t('Новый пароль, если нужно сменить','New password, if changing'),'new-password',false)}
      <label class="check-line"><input type="checkbox" name="disabled" ${person.disabled?'checked':''}>${t('Отключить вход и завершить сеансы','Disable login and end sessions')}</label></div>`:''}
    </div>${submitRow(id?t('Сохранить','Save'):t('Создать','Create'))}`,async()=>{
      const values=Object.fromEntries(new FormData(modal.querySelector('form')));
      const quota=Math.round(Number(values.quota)*GB);
      if (Number(values.quota)>0&&!quota)throw Error('invalid');
      values.quota=quota;
      values.disabled=!!values.disabled;
      await api('/api/accounts'+(id?'/'+id:''),id?'PUT':'POST',values);
      await route();
    });
  const input=modal.querySelector('[name=quota]');
  input.oninput=()=>displayAllowance(data,person,input);
  input.oninput();
}
Object.assign(actions,{
  'add-person':()=>personDialog(),
  'edit-person':button=>personDialog(button.dataset.id)
});
