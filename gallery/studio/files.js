'use strict';

const selected=new Set();
let folder='', anchor;
function resetFiles() {
  folder='';
  anchor=null;
  selected.clear();
}
const currentFolder=()=>draft.folders.find(f=>f.id===folder);
const visibleItems=()=>draft.items.filter(item=>!folder || item.folder===folder);
function renderFiles() {
  const pos=$('#collection')?.scrollTop || 0;
  const scroll=$('#folders')?.scrollLeft || 0;
  const group=currentFolder();
  const items=visibleItems();
  const all=t('Все материалы','All media');
  const folderButton=(key,name,count)=>`<button data-act="folder" data-folder="${esc(key)}" aria-pressed="${folder===key}">
    ${icon(key?'folder':'grid')}<span>${esc(name)}</span><small>${count}</small></button>`;
  space.innerHTML=`<aside class="folder-panel">
    <div class="upload-actions">
      <button data-act="upload" class="primary">${icon('upload')}${t('Загрузить файлы','Upload files')}</button>
      <button class="import button" data-act="directory" ${attrs(t('Загрузить папку','Upload folder'))}>${icon('uploadFolder')}<span>${t('Загрузить папку','Upload folder')}</span></button>
    </div>
    <div class="row-title"><h2>${t('Папки','Folders')}</h2>
      ${ib('new-folder','plus',t('Новая папка','New folder'))}</div>
    <div id="folders">${folderButton('',all,draft.items.length)}${draft.folders.map(f=>folderButton(f.id,f.name,draft.items.filter(i=>i.folder===f.id).length)).join('')}</div>
    <div class="new-destination" data-drop-new>${icon('plus')}${t('Создать папку','Create folder')}</div>
    </aside>
    <section id="collection">
      <div class="row-title"><h1>${esc(group?.name || all)}</h1>
        ${group?ib('rename-folder','edit',t('Переименовать','Rename'))+ib('remove-folder','bin',t('Удалить папку','Remove folder')):''}
        <span class="media-count">${items.length}</span></div>
      ${account.quota?`<a href="#settings/profile" class="remaining">${icon('drive')}${t('Доступно ','Available ')}${bytes(account.available)} ${t('из ','of ')}${bytes(account.quota)}</a>`:''}
      <div class="selection" id="selection" ${items.length?'':'hidden'}></div>
      ${items.length?`<div class="thumbs">${items.map(item=>{
        const a=draft.assets[item.id];
        return `<button data-act="select" data-media="${a.id}" draggable="false" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight" aria-pressed="${selected.has(a.id)}" title="${esc(a.file)}">
          <span class="thumb"><img src="${a.src}" loading="lazy" decoding="async" draggable="false" alt="">
            <span class="tick">${icon('check')}</span>
            ${a.kind==='video'?icon('movie'):''}
            ${draft.style.cover===a.id?`<span class="tag">${t('Обложка','Cover')}</span>`:''}</span>
          <span class="filename">${esc(a.file)}</span></button>`;
      }).join('')}</div>`:`<div id="dropzone"><button data-act="upload">${icon('files')}
        <strong>${t('Добавьте фотографии и видео','Add photos and videos')}</strong>
        <span>JPEG, PNG, WebP, MP4, WebM</span></button>
        </div>`}
    </section>`;
  $('#collection').scrollTop=pos;
  $('#folders').scrollLeft=scroll;
  selectionBar();
}
function selectionBar() {
  const bar=$('#selection');
  const count=selected.size;
  if (!count) {
    bar.innerHTML=`<button data-act="select-all">${t('Выбрать все','Select all')}</button>
      <span class="muted hint">${t('Перетащите кадры, чтобы изменить порядок','Drag files to reorder')}</span>`;
    return;
  }
  bar.innerHTML=`<button data-act="clear">${icon('close')}${t('Выбрано','Selected')} ${count}</button>
    ${count===1?`<button data-act="make-cover">${icon('photo')}${t('На обложку','Use as cover')}</button>`:''}
    <button data-act="move">${icon('move')}${t('В папку','Move')}</button>
    ${ib('remove','bin',t('Убрать из проекта','Remove from project'))}`;
}
function paintSelection() {
  for (const tile of document.querySelectorAll('[data-media]')) tile.setAttribute('aria-pressed',String(selected.has(tile.dataset.media)));
  selectionBar();
}
function moveToFolder(ids,key) {
  const members=new Set(ids);
  let moved=0;
  draft.items.forEach(item=>{
    if (members.has(item.id) && item.folder!==key) {item.folder=key;moved++;}
  });
  if (!moved) return;
  selected.clear();
  anchor=null;
  changed();
  renderFiles();
  const destination=draft.folders.find(f=>f.id===key)?.name;
  notify((destination?t('В папке «'+destination+'»','Moved to “'+destination+'”'):t('Без папки','No folder'))+'  ('+moved+')');
}
function newDestination(ids) {
  askName(t('Новая папка','New folder'),'',t('Создать и переместить','Create and move'),name=>moveToFolder(ids,addFolder(name)));
}
function addFolder(name) {
  const id=crypto.randomUUID();
  draft.folders.push({id,name});
  return id;
}
Object.assign(actions,{
  folder:button=>{
    selected.clear();
    folder=button.dataset.folder;
    renderFiles();
    $('#collection').scrollTop=0;
    $('#folders [aria-pressed=true]').scrollIntoView({block:'nearest',inline:'nearest'});
  },
  'new-folder':()=>askName(t('Новая папка','New folder'),'',t('Создать','Create'),name=>{
    folder=addFolder(name);
    selected.clear();
    changed();
    renderFiles();
    $('#folders [aria-pressed=true]').scrollIntoView({block:'nearest',inline:'nearest'});
  }),
  'rename-folder':()=>askName(t('Название папки','Folder name'),currentFolder().name,t('Сохранить','Save'),name=>{
    currentFolder().name=name;
    changed();
    renderFiles();
  }),
  'remove-folder':()=>dialog(t('Удалить папку?','Remove folder?'),
    `<p>${t('Все файлы останутся в проекте.','All files will remain in the project.')}</p>${submitRow(t('Удалить папку','Remove folder'))}`,()=>{
      draft.folders=draft.folders.filter(f=>f.id!==folder);
      for (const item of draft.items) if (item.folder===folder) item.folder='';
      resetFiles();
      changed();
      renderFiles();
    }),
  select:(button,event)=>{
    const id=button.dataset.media;
    const ids=visibleItems().map(i=>i.id);
    if (event.shiftKey && ids.includes(anchor)) {
      const first=ids.indexOf(anchor), last=ids.indexOf(id);
      for (const key of ids.slice(Math.min(first,last),Math.max(first,last)+1)) selected.add(key);
    } else {
      if (selected.has(id)) selected.delete(id); else selected.add(id);
      anchor=id;
    }
    paintSelection();
  },
  'select-all':()=>{visibleItems().forEach(i=>selected.add(i.id));paintSelection();},
  clear:()=>{selected.clear();paintSelection();},
  'make-cover':()=>{const [key]=selected;selected.clear();setCover(key);},
  move:()=>{
    const choices=[{id:'',name:t('Без папки','No folder')},...draft.folders];
    dialog(t('Переместить в папку','Move to folder'),
      `<div class="choices">${choices.map(f=>`<button data-act="destination" type="button" data-folder="${esc(f.id)}">${icon('folder')}${esc(f.name)}</button>`).join('')}
        <button type="button" data-act="move-new">${icon('plus')}${t('Новая папка','New folder')}</button></div>`);
  },
  destination:button=>{moveToFolder(selected,button.dataset.folder);modal.close();},
  'move-new':()=>newDestination([...selected]),
  remove:()=>dialog(t('Убрать из проекта?','Remove from project?'),
    `<p>${t('Файлы исчезнут из черновика. Копии на диске сохранятся.','The files will leave the draft. Copies stay on disk.')}</p>${submitRow(t('Убрать','Remove'))}`,()=>{
      draft.items=draft.items.filter(item=>!selected.has(item.id));
      if (selected.has(draft.style.cover)) draft.style.cover='';
      selected.clear();
      changed();
      renderFiles();
    }),
  upload:()=>pick('media'),
  directory:()=>pick('directory')
});

function pick(role) {
  if (busy) return;
  const input=role==='directory'?$('#directory'):$('#files');
  input.value='';
  input.accept='image/jpeg,image/webp,image/png'+(role==='logo'?'':',video/mp4,video/webm,.m4v');
  if(role==='font')input.accept='.ttf,.otf,.woff,.woff2';
  input.multiple=['directory','media'].includes(role);
  input.onchange=async()=>{
    if(role==='font'&&input.files[0]){
      try{
        const file=input.files[0];
        if(file.size>8*1024*1024)throw Error('font');
        await new FontFace('OpenFolioTest',await file.arrayBuffer()).load();
      }catch{notify(message('font'));return;}
    }
    upload([...input.files],role);
  };
  input.click();
}
function sendFile(file,role,progress) {
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();
    xhr.open('POST',endpoint()+'/upload?'+new URLSearchParams({name:file.name,role}));
    xhr.responseType='json';
    xhr.upload.onprogress=e=>{if(e.lengthComputable) progress(e.loaded/e.total);};
    xhr.onload=()=>{
      if (xhr.status===201) resolve(xhr.response);
      else reject(Error(xhr.response?.error || 'network'));
    };
    xhr.onerror=xhr.onabort=()=>reject(Error('network'));
    xhr.send(file);
  });
}
async function upload(files,role,destination=folder) {
  if (busy || !files.length) return;
  const importing=role==='directory';
  if (importing) {
    role='media';
    files=files.filter(file=>!file.webkitRelativePath.split('/').some(part=>part.startsWith('.')) && !/^(thumbs\.db|desktop\.ini)$/i.test(file.name));
    if (!files.length) {notify(message('empty'));return;}
  }
  busy=true;
  const progress=$('#progress');
  const failures=[],overLimit=[];
  progress.hidden=false;
  space.inert=true;
  topbar.inert=true;
  status();
  try {
    for (let i=0;i<files.length;i++) {
      const file=files[i];
      const show=f=>{
        progress.style.setProperty('--done',100*(i+f)/files.length+'%');
        progress.textContent=t('Загрузка','Uploading')+' '+(i+1)+' / '+files.length+'   '+file.name;
      };
      show(0);
      let asset;
      try { asset=await sendFile(file,role,show); }
      catch(e) {
        if (e.message==='quota') overLimit.push(file.name);
        else failures.push(file.name+' — '+message(e.message));
        if (e.message==='sign_in' || e.message==='disk' || e.message==='reserve_reached') break;
        continue;
      }
      draft.assets[asset.id]=asset;
      if (role==='media') {
        let target=destination;
        if (importing) {
          const path=file.webkitRelativePath.split('/');
          const name=(path.length>2?path[1]:path[0]).trim().slice(0,80);
          if (name) target=draft.folders.find(f=>f.name===name)?.id || addFolder(name);
          folder='';
        }
        draft.items.push({id:asset.id,folder:target});
      } else {
        if(role==='font'){draft.style.fontId=asset.id;draft.style.font='custom';}
        else draft.style[role]=asset.id;
        if (role==='cover') draft.style.hideCover=false;
        if (role==='logo') {draft.style.mode='logo';draft.style.rotation=0;draft.style.hideHeading=false;}
      }
      changed();
      if ((i+1)%10===0) {
        await flush();
        if (tab==='files') renderFiles();
      }
    }
    await flush();
    const session=await api('/api/session');
    if (session.account?.id===account.id) Object.assign(account,session.account,{available:session.available,disk:session.disk});
  } catch(e) {report(e);}
  finally {
    busy=false;
    progress.hidden=true;
    space.inert=false;
    topbar.inert=false;
    status();
    if (tab==='design') {
      renderInspector();
      if (role==='media') $('#preview').src=previewURL(); else sendStyle();
    }
    if (tab==='files') renderFiles();
  }
  if (failures.length || overLimit.length) {
    const quota=overLimit.length?`<p>${message('quota')}</p>
      <p class="muted">${usageText(account)}</p>`:'';
    const list=[...overLimit,...failures].map(line=>`<p>${esc(line)}</p>`).join('');
    dialog(t('Пропущенные файлы','Skipped files'),`${quota}<div class="failures">${list}</div>`);
  }
}
