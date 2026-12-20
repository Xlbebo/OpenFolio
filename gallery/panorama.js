'use strict';

(() => {
  const byId = id => document.getElementById(id);
  const el = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const query = new URLSearchParams(location.search);
  const english = (query.get('lang') || project.style?.language) === 'en';
  const t = (ru, en) => english ? en : ru;
  const local = pair => pair[english ? 1 : 0];
  const folders = query.get('folders') === '0' ? [] : project.folders ?? [];
  const photos = project.photos;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const viewer = byId('viewer');
  const grid = byId('photos');
  const bar = byId('bar');
  const editor = byId('editor');
  const note = byId('note');
  const actions = byId('actions');
  const dock = byId('dock');
  const toolbox = byId('toolbox');
  const floating = toolbox.querySelector('.gallery-actions');
  const photoActions = toolbox.querySelector('.photo-actions');
  const viewerDock = byId('viewerDock');
  for (const button of actions.children) {
    const copy = button.cloneNode(true);
    copy.removeAttribute('id');
    floating.append(copy);
  }
  const actionSets = [actions, floating].map(root => ({
    root,
    favorites:root.querySelector('.favorites'),
    count:root.querySelector('.count'),
    download:root.querySelector('.download'),
    downloadLabel:root.querySelector('.download-label')
  }));
  const storageKey = 'polka.gallery.' + project.id;
  const selected = () => photos.filter(photo => likes.has(photo.id));
  const folderPhotos = id => photos.filter(p => !id || p.folder === id);
  const visible = () => onlyLikes ? selected() : folderPhotos(folder);
  const buttons = new Map();
  const tiles = new Map();
  let folder = '', onlyLikes = false, sequence = [], cursor = 0;
  let previousLocation, lastWidth, selectedOnOpen, saved = {};
  try { saved = JSON.parse(localStorage.getItem(storageKey)) || {}; } catch {}
  const likes = new Set(photos.filter(p => saved.likes?.includes(p.id)).map(p => p.id));
  const notes = new Map();
  const comments = new Map();
  const sending = new Set();
  for (const photo of photos) {
    const sent = saved.comments?.[photo.id];
    if (typeof sent?.id === 'string' && typeof sent.text === 'string') comments.set(photo.id,sent);
    const text = saved.notes?.[photo.id];
    if (typeof text === 'string') notes.set(photo.id, text.slice(0,1000));
  }
  window.addEventListener('openfolio.layout',()=>draw());

  function persist() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ likes:[...likes], notes:Object.fromEntries(notes), comments:Object.fromEntries(comments) }));
      return true;
    } catch { return false; }
  }
  function label(control, text) {
    control.setAttribute('aria-label', text);
    control.title = text;
  }
  function motion(node, frames, duration = 220) {
    if (reduced.matches || !node.animate) return;
    return node.animate(frames, {duration, easing:'cubic-bezier(.22,.82,.22,1)'});
  }
  function nameAction(id, text) {
    const btn = byId(id);
    label(btn, text);
    const span = btn.querySelector('span');
    if (span) span.textContent = text;
  }
  const compact=matchMedia('(max-width:700px)');
  function setup() {
    byId('comment').hidden=!!project.feedbackOff;
    byId('saveFile').hidden=!!project.blocked;
    for(const set of actionSets) set.download.hidden=!!project.blocked;
    document.documentElement.lang = t('ru','en');
    byId('caption').textContent = local(project.title);
    if (!project.style) document.title = document.querySelector('.logo').alt + ' — ' + local(project.title);
    if (project.author && /^https?:\/\//i.test(project.author.url)) {
      const credit = byId('credit');
      credit.textContent = project.author.name;
      credit.href = project.author.url;
      credit.hidden = false;
    }
    byId('folders').setAttribute('aria-label',t('Папки проекта','Project folders'));
    byId('dock').setAttribute('aria-label',t('Действия с фотографиями','Photo actions'));
    byId('empty').querySelector('h2').textContent = t('В избранном пока нет кадров','No favorites yet');
    byId('back').textContent = t('К фотографиям','Back to photos');
    nameAction('comment', t('Комментарий','Comment'));
    nameAction('exit', t('Закрыть просмотр','Close viewer'));
    nameAction('previous', t('Предыдущий кадр','Previous photo'));
    nameAction('nextPhoto', t('Следующий кадр','Next photo'));
    nameAction('saveFile', t('Скачать фотографию','Download photo'));
    editor.querySelector('label').textContent = t('Комментарий фотографу','Note for the photographer');
    note.placeholder = t('Что важно учесть?','What should the photographer know?');
    for (const {root} of actionSets) root.querySelector('.favorites-name').textContent = t('Избранное','Favorites');
    if (folders.length) {
      byId('folders').hidden = false;
      for (const f of [{id:'', name:['Все','All']}, ...folders]) {
        const tab = el('button',local(f.name));
        tab.append(el('sup',folderPhotos(f.id).length));
        tab.onclick = () => {
          if (!onlyLikes && f.id === folder) return;
          folder = f.id;
          onlyLikes = false;
          draw(true);
          scrollToGrid();
        };
        buttons.set(f.id,tab);
        byId('folders').append(tab);
      }
    }

  }

  function paintHeart(control, photo) {
    const active = likes.has(photo.id);
    control.setAttribute('aria-pressed',String(active));
    label(control, (active ? t('Убрать из избранного ','Remove from favorites ') : t('В избранное ','Add to favorites ')) + photo.file);
  }
  function updateDownload({download, downloadLabel}) {
    const next = onlyLikes ? t('Скачать избранное','Download favorites') : t('Скачать','Download');
    const text = downloadLabel.firstElementChild;
    if (text.textContent === next) return;
    const before = downloadLabel.getBoundingClientRect().width;
    downloadLabel.getAnimations().forEach(animation => animation.cancel());
    text.textContent = next;
    download.setAttribute('aria-label',next);
    if (!before || viewer.open || reduced.matches) return;
    // The label alone changes width. Both ends of the dock stay equidistant from center.
    const after = downloadLabel.getBoundingClientRect().width;
    motion(downloadLabel,[{width:before+'px'},{width:after+'px'}],310);
    motion(text,[
      {opacity:0,transform:'translateY(4px)',offset:0},
      {opacity:0,transform:'translateY(4px)',offset:.24},
      {opacity:1,transform:'none'}
    ],260);
  }
  function paintActions(set) {
    const {count,downloadLabel,favorites} = set;
    const old = Number(count.textContent);
    if (old !== likes.size) {
      count.textContent = likes.size;
      if (!viewer.open && downloadLabel.textContent) {
        motion(count,[{opacity:.15,transform:'translateY('+(likes.size > old ? 6 : -6)+'px)'},{opacity:1,transform:'none'}]);
        motion(favorites.querySelector('svg'),[{transform:'scale(1)'},{transform:'scale(1.16)'},{transform:'none'}],290);
      }
    }
    updateDownload(set);
    favorites.setAttribute('aria-pressed',String(onlyLikes));
    favorites.classList.toggle('has-likes',likes.size>0);
    label(favorites, onlyLikes ? t('Вернуться к галерее','Return to gallery') : t('Избранное, ','Favorites, ') + likes.size);
  }
  function positionDock() {
    const floatingVisible = compact.matches
      ? grid.getBoundingClientRect().top < innerHeight-36
      : actions.getBoundingClientRect().bottom <= 0;
    actions.inert=compact.matches||floatingVisible;
    if (floatingVisible === dock.classList.contains('shown')) return;
    const focused = document.activeElement;
    const previous = floatingVisible ? actions : floating;
    const next = floatingVisible ? floating : actions;
    const index = [...previous.children].indexOf(focused);
    dock.classList.toggle('shown',floatingVisible);
    dock.inert = !floatingVisible;
    if (index >= 0) next.children[index].focus({preventScroll:true});
  }
  function paintDock() {
    actionSets.forEach(paintActions);
  }
  function like(photo, control) {
    if (likes.has(photo.id)) likes.delete(photo.id);
    else likes.add(photo.id);
    persist();
    if (tiles.has(photo.id)) paintHeart(tiles.get(photo.id).querySelector('.like'),photo);
    if (viewer.open) paintHeart(byId('favoritePhoto'),photo);
    paintDock();
    if (onlyLikes && !viewer.open) {
      const old = grid.querySelectorAll('.like');
      const index = [...old].indexOf(control);
      draw(true);
      const next = grid.querySelectorAll('.like');
      (next[Math.min(index, next.length - 1)] || byId('back')).focus({preventScroll:true});
    } else {
      control.classList.remove('pop');
      void control.offsetWidth;
      control.classList.add('pop');
    }
  }
  function tile(photo) {
    if (!tiles.has(photo.id)) {
      const frame = byId('tile').content.firstElementChild.cloneNode(true);
      const image = frame.querySelector('img');
      const open = frame.querySelector('.open');
      const heart = frame.querySelector('.like');
      frame.dataset.id = photo.id;
      frame.classList.toggle('movie',photo.kind==='video');
      frame.style.setProperty('--focus',photo.focus + '%');
      image.width = photo.width;
      image.height = photo.height;
      image.alt = local(photo.alt);
      image.src = photo.src;
      open.setAttribute('aria-label', t('Открыть ','Open ') + image.alt);
      open.onclick = () => openPhoto(photo);
      heart.onclick = () => like(photo,heart);
      tiles.set(photo.id,frame);
    }
    const frame = tiles.get(photo.id);
    paintHeart(frame.querySelector('.like'),photo);
    return frame;
  }

  // Distribute the remainder across rows instead of leaving an orphan at the end.
  // Normal rows use the actual aspect ratios. The even layout crops around each focal point.
  function draw(animate = false) {
    const layout = project.style?.layout || 'mosaic';
    grid.dataset.grid = layout;
    const list = visible();
    const width = grid.clientWidth;
    lastWidth = width;
    const gap = parseFloat(getComputedStyle(grid).columnGap);
    const max = project.style?.columns || (width < 1920 ? 4 : 5);
    const columns = Math.min(max,width < 600 ? 2 : width < 980 ? 3 : max);
    const rowCount = Math.ceil(list.length / columns);
    const fragment = document.createDocumentFragment();
    let offset = 0;
    for (let r = 0; r < rowCount; r++) {
      const count = Math.ceil((list.length-offset)/(rowCount-r));
      const group = list.slice(offset,offset+count);
      offset += count;
      const weights = group.map(p => layout === 'tiles' ? 1 : p.width / p.height);
      const natural = (width - gap*(count-1)) / weights.reduce((sum,w)=>sum+w,0);
      const height = count === 1 ? Math.min(natural,innerHeight*.74) : Math.min(natural,width*.78,innerHeight*.86);
      const row = el('div');
      row.className = 'row';
      row.style.setProperty('--row-height',height.toFixed(2)+'px');
      group.forEach((photo,i)=>{
        const frame = tile(photo);
        frame.style.setProperty('--weight',count === 1 ? 1 : weights[i]);
        frame.style.setProperty('--limit',count === 1 ? height*weights[i]+'px' : 'none');
        row.append(frame);
      });
      fragment.append(row);
    }
    grid.replaceChildren(fragment);
    if (animate) motion(grid,[{opacity:.55,transform:'translateY(4px)'},{opacity:1,transform:'none'}],190);
    byId('empty').hidden = !!list.length;
    if (!list.length) {
      byId('empty').querySelector('h2').textContent = onlyLikes ? t('В избранном пока нет кадров','No favorites yet') :
        folder ? t('В этой папке пока нет файлов','This folder is empty') : t('Добавьте фотографии и видео в разделе «Материалы»','Add photos and videos in Media');
      byId('empty').querySelector('svg').toggleAttribute('hidden',!onlyLikes);
      byId('back').hidden = !onlyLikes;
    }
    for (const set of actionSets) {
      set.download.disabled = !photos.length || (onlyLikes && !likes.size);
      set.favorites.disabled = !photos.length;
    }
    buttons.forEach((btn, id) => btn.setAttribute('aria-pressed',String(!onlyLikes && id === folder)));
    grid.setAttribute('aria-label', onlyLikes ? t('Избранное','Favorites') : t('Фотографии','Photos'));
    paintDock();
    positionDock();
  }
  function scrollToGrid() {
    // When the hero is still on screen a filter change shouldn't move the page.
    const anchor = document.querySelector('.hero').offsetHeight;
    if (scrollY > anchor) scrollTo({top:anchor,behavior:reduced.matches?'instant':'smooth'});
  }
  function toggleFavorites() {
    onlyLikes = !onlyLikes;
    if (onlyLikes) previousLocation = scrollY;
    draw(true);
    if (onlyLikes) scrollToGrid();
    else scrollTo({top:previousLocation || 0,behavior:'instant'});
  }
  const gated = project.base && !project.preview;
  if (gated) byId('saveFile').onclick=event=>{
    event.preventDefault();
    galleryAccess(event.currentTarget.cloneNode(false));
  };
  function downloadArchive(event) {
    if (project.blocked || (onlyLikes&&!likes.size)) return;
    const list = onlyLikes ? selected() : photos;
    const kind = onlyLikes ? 'favorites' : 'all';
    const params = new URLSearchParams({files:list.map(p=>p.file).join(','),type:kind});
    if (!folders.length) params.set('flat','1');
    const link = el('a');
    if (project.base) {
      params.delete('files');
      if (onlyLikes) params.set('ids',list.map(p=>p.id).join(','));
    }
    link.href = (project.base || '/') + 'archive?' + params;
    link.download = project.base ? '' : 'ALTA-' + kind + '.zip';
    if (gated) galleryAccess(link);
    else link.click();
    motion(event.currentTarget.querySelector('svg'),[
      {transform:'none'},{transform:'translateY(3px)'},{transform:'none'}
    ],270);
  }

  function updateViewer() {
    const photo = sequence[cursor];
    const stage = byId('photoStage');
    const movie = photo.kind === 'video';
    const image = movie ? document.createElement('video') : new Image();
    if (movie) {
      image.controls = true;
      image.playsInline = true;
      image.poster = photo.src;
      image.src = photo.playback || photo.original;
    } else {
      image.src = photo.large || photo.src;
      image.alt = local(photo.alt);
    }
    image.style.setProperty('--ratio',photo.width / photo.height);
    stage.replaceChildren(image);
    byId('filename').textContent = photo.file;
    byId('position').textContent = (cursor+1) + ' / ' + sequence.length;
    if(!project.blocked) byId('saveFile').href = photo.original ? photo.original + '?download=1' : photo.src;
    byId('saveFile').download = photo.file;
    label(byId('saveFile'),movie?t('Скачать видео','Download video'):t('Скачать фотографию','Download photo'));
    byId('comment').classList.toggle('has-note',!!notes.get(photo.id)?.trim());
    paintHeart(byId('favoritePhoto'),photo);
    byId('previous').hidden = byId('nextPhoto').hidden = sequence.length < 2;
    if (sequence.length > 1) {
      for (const delta of [-1,1]) {
        const preload = new Image();
        const adjacent=sequence[(cursor+delta+sequence.length)%sequence.length];
        preload.src = adjacent.large || adjacent.src;
      }
    }
    return image;
  }
  // The dialog lives in the browser's top layer. Carry the same glass surface
  // between the two containers, keeping both tool sets alive during the swap.
  let finishSwap;
  function changeTools(inViewer,initialWidth) {
    finishSwap?.();
    const from = inViewer ? floating : photoActions;
    const to = inViewer ? photoActions : floating;
    const hasDock = dock.classList.contains('shown');
    const startWidth = initialWidth || toolbox.getBoundingClientRect().width;
    const host = inViewer ? viewerDock : dock;
    host.prepend(toolbox);
    from.hidden = true;
    from.inert = true;
    to.hidden = false;
    to.inert = false;
    if (reduced.matches || !toolbox.animate) return;
    if (!hasDock) {
      // A photo opened near the top starts at the inline controls.
      const inline = actions.getBoundingClientRect();
      if (inViewer) {
        const rect = toolbox.getBoundingClientRect();
        const dx = inline.left+inline.width/2-rect.left-rect.width/2;
        const dy = inline.top+inline.height/2-rect.top-rect.height/2;
        motion(toolbox,[
          {opacity:.15,transform:'translate('+dx+'px,'+dy+'px) scale(.93)',filter:'blur(6px)'},
          {opacity:1,transform:'none',filter:'blur(0px)'}
        ],340);
      } else {
        motion(actions,[{opacity:.15,filter:'blur(5px)'},{opacity:1,filter:'blur(0px)'}],240);
      }
      return;
    }
    const endWidth = toolbox.getBoundingClientRect().width;
    from.classList.add('outgoing');
    from.hidden = false;
    const surface = motion(toolbox,[{width:startWidth+'px'},{width:endWidth+'px'}],365);
    const fade = motion(from,[
      {opacity:1,filter:'blur(0)',transform:'scale(1)'},
      {opacity:0,filter:'blur(6px)',transform:'scale(.94)',offset:.52},
      {opacity:0}
    ],290);
    const appear = motion(to,[
      {opacity:0,filter:'blur(7px)',transform:'scale(.95)'},
      {opacity:.08,filter:'blur(5px)',offset:.22},
      {opacity:1,filter:'blur(0)',transform:'none'}
    ],350);
    fade.onfinish = ()=>{ from.hidden = true; };
    finishSwap = ()=>{
      fade.onfinish = surface.onfinish = null;
      for (const effect of [surface,fade,appear]) effect.cancel();
      from.hidden = true;
      from.classList.remove('outgoing');
      finishSwap = null;
    };
    surface.onfinish = finishSwap;
  }
  function openPhoto(photo) {
    sequence = visible();
    cursor = sequence.indexOf(photo);
    selectedOnOpen = selected().map(p=>p.id).join(',');
    const origin = tiles.get(photo.id).getBoundingClientRect();
    const image = updateViewer();
    document.documentElement.style.setProperty('--gutter',(innerWidth - document.documentElement.clientWidth)+'px');
    document.documentElement.classList.add('viewing');
    viewer.showModal();
    changeTools(true);
    if (photo.kind==='video') return;
    const target = image.getBoundingClientRect();
    const dx = origin.left+origin.width/2-target.left-target.width/2;
    const dy = origin.top+origin.height/2-target.top-target.height/2;
    const scale = Math.max(origin.width/target.width,origin.height/target.height);
    const insetX = Math.max(0,(target.width-origin.width/scale)/2);
    const insetY = Math.max(0,(target.height-origin.height/scale)/2);
    motion(image,[
      {transform:'translate('+dx+'px,'+dy+'px) scale('+scale+')',clipPath:'inset('+insetY+'px '+insetX+'px)'},
      {transform:'none',clipPath:'inset(0px)'}
    ],310);
  }
  function step(delta) {
    if (sequence.length <= 1) return;
    hideEditor();
    cursor = (cursor+delta+sequence.length)%sequence.length;
    const image = updateViewer();
    motion(image,[{opacity:.45,transform:'translateX('+(delta*27)+'px)'},{opacity:1,transform:'none'}],195);
  }
  function closeViewer() {
    hideEditor();
    const start = byId('photoStage').firstElementChild.getBoundingClientRect();
    const previousWidth = toolbox.getBoundingClientRect().width;
    viewer.close();
    document.documentElement.classList.remove('viewing');
    if (grid.clientWidth !== lastWidth || (onlyLikes && selectedOnOpen !== selected().map(p=>p.id).join(','))) draw();
    const current = tiles.get(sequence[cursor].id);
    if (current?.isConnected) {
      const pos = current.getBoundingClientRect();
      if (pos.bottom < 0 || pos.top > innerHeight-72) current.scrollIntoView({block:'center'});
      current.querySelector('.open').focus({preventScroll:true});
      if (!reduced.matches && sequence[cursor].kind!=='video') {
        const rect = current.getBoundingClientRect();
        const ghost = byId('photoStage').firstElementChild.cloneNode();
        ghost.className = 'returning';
        ghost.alt = '';
        ghost.style.cssText = 'left:'+start.left+'px;top:'+start.top+'px;width:'+start.width+'px;height:'+start.height+'px;';
        document.body.append(ghost);
        const anim = motion(ghost,[{},{
          left:rect.x+'px', top:rect.y+'px',width:rect.width+'px',height:rect.height+'px',opacity:.88
        }],210);
        if (anim) anim.finished.then(()=>ghost.remove(),()=>ghost.remove());
        else ghost.remove();
      }
    } else (dock.inert ? actions : floating).querySelector('.favorites').focus({preventScroll:true});
    positionDock();
    changeTools(false,previousWidth);
    byId('photoStage').replaceChildren();
  }
  function keyboardInset() {
    const viewport = window.visualViewport;
    const inset = !editor.hidden && viewport ? Math.max(0,innerHeight-viewport.height-viewport.offsetTop) : 0;
    viewerDock.style.setProperty('--keyboard',inset+'px');
  }
  function hideEditor() {
    if (editor.hidden) return;
    editor.hidden = true;
    byId('comment').setAttribute('aria-expanded','false');
    keyboardInset();
    byId('comment').focus({preventScroll:true});
  }
  function hint(stored = true) {
    const id = sequence[cursor].id;
    const sent = comments.get(id);
    const changed = note.value.trim() !== (sent?.text || '');
    const pending = sending.has(id);
    const save = editor.querySelector('button');
    save.disabled = pending;
    const action = changed && !project.preview ? t('Сохранить для фотографа','Save for photographer') : t('Готово','Done');
    label(save,action);
    byId('length').textContent = note.value.length + ' / 1000';
    byId('noteHint').textContent = pending ? t('Сохраняем…','Saving…') :
      !stored ? t('Черновик доступен до перезагрузки','Draft kept until reload') :
      project.preview ? t('Черновик в этом браузере','Draft in this browser') :
      changed ? t('Нажмите ✓, чтобы сохранить для фотографа','Press ✓ to save for the photographer') :
      sent?.text ? t('Сохранено для фотографа','Saved for the photographer') :
      t('Комментарий к этому кадру','Comment on this photo');
  }
  byId('comment').onclick = () => {
    if(project.feedbackOff)return;
    if (!editor.hidden) return hideEditor();
    note.value = notes.get(sequence[cursor].id) || '';
    byId('comment').setAttribute('aria-expanded','true');
    editor.hidden = false;
    hint();
    keyboardInset();
    note.focus({preventScroll:true});
    note.setSelectionRange(note.value.length,note.value.length);
  };
  note.oninput = () => {
    const current = sequence[cursor];
    const hasText = !!note.value.trim();
    if (hasText) notes.set(current.id,note.value);
    else notes.delete(current.id);
    hint(persist());
    byId('comment').classList.toggle('has-note',hasText);
  };
  editor.onsubmit = async event => {
    event.preventDefault();
    const photo = sequence[cursor];
    const draft = note.value.trim();
    const sent = comments.get(photo.id);
    if (sending.has(photo.id)) return;
    if (project.preview || draft === (sent?.text || '')) return hideEditor();
    const id = sent?.id || crypto.randomUUID();
    sending.add(photo.id);
    hint();
    try {
      const result = await fetch((project.base || '/')+'comments', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id, file:photo.file, photo:String(photo.id), comment:draft})
      });
      if (!result.ok) throw new Error();
      comments.set(photo.id, {id,text:draft});
      persist();
      if (sequence[cursor] === photo && note.value.trim() === draft) hideEditor();
    } catch {
      if (sequence[cursor] === photo) byId('noteHint').textContent = t('Не удалось сохранить. Попробуйте ещё раз.','Could not save. Please retry.');
    } finally {
      sending.delete(photo.id);
      if (sequence[cursor] === photo) editor.querySelector('button').disabled = false;
    }
  };
  byId('favoritePhoto').onclick = event => like(sequence[cursor],event.currentTarget);
  byId('exit').onclick = closeViewer;
  byId('previous').onclick = () => step(-1);
  byId('nextPhoto').onclick = () => step(1);
  viewer.oncancel = event => {
    event.preventDefault();
    if (!editor.hidden) hideEditor(); else closeViewer();
  };
  byId('photoStage').onclick = event => {
    if (!editor.hidden) hideEditor();
    else if (event.target === event.currentTarget) closeViewer();
  };
  let touch = null;
  const stage = byId('photoStage');
  function releaseDrag() {
    const image = stage.firstElementChild;
    if (!image?.style.transform) return;
    const transform = image.style.transform;
    image.style.transform = '';
    motion(image,[{transform},{transform:'none'}],180);
  }
  stage.ontouchstart = event => { touch = event.target.tagName !== 'VIDEO' && event.touches.length === 1 ? event.touches[0] : null; };
  stage.ontouchmove = event => {
    if (event.touches.length > 1) { touch = null; releaseDrag(); }
    if (!touch || reduced.matches || window.visualViewport?.scale > 1) return;
    const dx = event.touches[0].clientX - touch.clientX;
    const dy = event.touches[0].clientY - touch.clientY;
    if (Math.abs(dx) > Math.abs(dy) && sequence.length > 1) {
      stage.firstElementChild.style.transform = 'translateX('+dx*.65+'px)';
    } else if (dy>0 && editor.hidden) {
      stage.firstElementChild.style.transform = 'translateY('+dy*.6+'px) scale('+Math.max(.83,1-dy/1800)+')';
    }
  };
  stage.ontouchcancel = () => { touch = null; releaseDrag(); };
  stage.ontouchend = event => {
    if (!touch || window.visualViewport?.scale > 1) return;
    const dx = event.changedTouches[0].clientX - touch.clientX;
    const dy = event.changedTouches[0].clientY - touch.clientY;
    touch = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)*1.3 && sequence.length > 1) step(dx < 0 ? 1 : -1);
    else if (dy > 90 && dy > Math.abs(dx)*1.6 && editor.hidden) closeViewer();
    else { releaseDrag(); if (dy>90) hideEditor(); }
  };
  document.addEventListener('keydown',event => {
    if (byId('downloadGate')?.open || event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.target === note && event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault(); hideEditor(); return;
    }
    if (!viewer.open || event.target === note) return;
    if (event.key === 'ArrowLeft') step(-1);
    if (event.key === 'ArrowRight') step(1);
    if (!event.repeat && event.code === 'KeyF') byId('favoritePhoto').click();
    if (!event.repeat && event.code === 'KeyC') { event.preventDefault(); byId('comment').click(); }
  });
  document.addEventListener('pointerdown',event => {
    if (!editor.hidden && !editor.contains(event.target) && !byId('comment').contains(event.target) && !stage.contains(event.target)) hideEditor();
  });
  for (const set of actionSets) {
    set.favorites.onclick = toggleFavorites;
    set.download.onclick = downloadArchive;
  }
  byId('back').onclick = toggleFavorites;
  addEventListener('scroll', positionDock, {passive:true});
  addEventListener('pageshow', positionDock);
  addEventListener('resize',positionDock);
  window.visualViewport?.addEventListener('resize',keyboardInset);
  window.visualViewport?.addEventListener('scroll',keyboardInset);
  const resize = new ResizeObserver(() => {
    if (grid.clientWidth !== lastWidth && !viewer.open) requestAnimationFrame(()=>{
      if (grid.clientWidth !== lastWidth && !viewer.open) draw();
    });
  });
  setup();
  draw();
  resize.observe(grid);
  const placement = new ResizeObserver(positionDock);
  placement.observe(bar);
  placement.observe(document.querySelector('.hero'));
})();
