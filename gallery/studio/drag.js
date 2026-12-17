'use strict';

(() => {
  let drag, hold, scrollFrame, target, suppressTap=false;
  const clamp=(n,min,max)=>Math.max(min,Math.min(n,max));
  const folderTarget=node=>node?.closest('#folders [data-folder], [data-drop-new], [data-act="new-folder"]');
  const newFolder=node=>node && !node.hasAttribute('data-folder');
  function highlight(node) {
    if (node===target) return;
    target?.classList.remove('drop-target');
    target=node;
    target?.classList.add('drop-target');
  }
  function showTargets(show) {
    if (show===space.classList.contains('drop-mode')) return;
    space.classList.toggle('drop-mode',show);
    const all=$('#folders [data-folder=""] span');
    if (all) {
      all.textContent=show?t('Без папки','No folder'):t('Все материалы','All media');
      all.nextElementSibling.textContent=show?draft.items.filter(item=>!item.folder).length:draft.items.length;
    }
    if (!show) highlight(null);
  }
  function splitGroup(tile) {
    const grid=tile.parentElement;
    const nodes=Array.from(grid.children);
    const ids=selected.has(tile.dataset.media)?selected:new Set([tile.dataset.media]);
    const group=nodes.filter(n=>ids.has(n.dataset.media));
    const rest=nodes.filter(n=>!ids.has(n.dataset.media));
    const rank=group.indexOf(tile);
    return {grid,nodes,group,rest,rank,index:nodes.indexOf(tile)-rank};
  }
  function insert({rest,group},index) {
    return [...rest.slice(0,index),...group,...rest.slice(index)];
  }
  // Sorting inside a folder leaves every other folder's positions untouched.
  function commit(grid,nodes) {
    const order=nodes.map(n=>n.dataset.media);
    const visible=visibleItems();
    if (visible.every((item,i)=>item.id===order[i])) return;
    const items=new Map(visible.map(item=>[item.id,item]));
    let i=0;
    draft.items=draft.items.map(item=>items.has(item.id)?items.get(order[i++]):item);
    grid.replaceChildren(...nodes);
    changed();
  }
  function lift() {
    const d=drag;
    if (!d || d.active || !d.tile.isConnected) return;
    d.active=true;
    Object.assign(d,splitGroup(d.tile));
    const css=getComputedStyle(d.grid);
    const rect=d.tile.getBoundingClientRect();
    d.stepX=rect.width+parseFloat(css.columnGap);
    d.stepY=rect.height+parseFloat(css.rowGap);
    d.cols=Math.max(1,Math.round((d.grid.clientWidth+parseFloat(css.columnGap))/d.stepX));
    d.sources=new Map(d.nodes.map((node,i)=>[node,i]));
    d.order=d.nodes;
    d.slot=null;
    const ghost=d.ghost=document.createElement('div');
    ghost.className='drag-stack';
    ghost.setAttribute('aria-hidden','true');
    const stack=[d.tile,...d.group.filter(n=>n!==d.tile)].slice(0,3);
    for (const tile of stack.reverse()) {
      const image=new Image();
      image.src=tile.querySelector('img').src;
      ghost.append(image);
    }
    const count=document.createElement('span');
    count.textContent=d.group.length;
    count.hidden=d.group.length===1;
    ghost.append(count);
    document.body.append(ghost);
    for (const tile of d.group) tile.classList.add('lifted');
    space.classList.add('reordering');
    showTargets(true);
    try {space.setPointerCapture(d.pointer);}
    catch {finish(false);return;}
    update();
    scrollFrame=requestAnimationFrame(autoScroll);
  }
  // Hit-test fixed slots, independent of the current positions of moving tiles.
  function update() {
    const d=drag;
    const over=document.elementFromPoint(d.x,d.y);
    highlight(folderTarget(over));
    d.ghost.classList.toggle('over-folder',!!target);
    // Keep the destination label readable beneath a stack of thumbnails.
    const ghostX=target && !mobile.matches?$('.folder-panel').getBoundingClientRect().right+38:d.x;
    const ghostY=target && mobile.matches?d.y+134:d.y;
    d.ghost.style.transform='translate3d('+ghostX+'px,'+ghostY+'px,0)';
    const box=d.grid.getBoundingClientRect();
    d.inGrid=!!over?.closest('#collection') && !over.closest('#selection,.row-title') && d.y>=box.top-12;
    const col=clamp(Math.floor((d.x-box.left+5)/d.stepX),0,d.cols-1);
    const row=Math.max(0,Math.floor((d.y-box.top+9)/d.stepY));
    const slot=d.inGrid?clamp(row*d.cols+col-d.rank,0,d.rest.length):null;
    if (slot===d.slot) return;
    d.slot=slot;
    d.order=slot===null?d.nodes:insert(d,slot);
    d.order.forEach((node,i)=>{
      const start=d.sources.get(node);
      const dx=(i%d.cols-start%d.cols)*d.stepX;
      const dy=(Math.floor(i/d.cols)-Math.floor(start/d.cols))*d.stepY;
      node.style.translate=dx+'px '+dy+'px';
    });
  }
  function autoScroll() {
    if (!drag?.active) return;
    const {x,y}=drag;
    const edge=(coord,start,end)=>coord<start+42?-Math.ceil((start+42-coord)/3):
      coord>end-42?Math.ceil((coord-end+42)/3):0;
    const panel=$('.folder-panel');
    const list=$('#collection');
    if (!panel || !list) {finish(false);return;}
    const b=list.getBoundingClientRect();
    if (x>=b.left && y>=b.top) {
      list.scrollTop+=clamp(edge(y,b.top+$('#selection').offsetHeight,b.bottom),-19,19);
    } else if (mobile.matches) {
      const tabs=$('#folders'), r=tabs.getBoundingClientRect();
      if (y>=r.top && x<r.right) tabs.scrollLeft+=clamp(edge(x,r.left,r.right),-14,14);
    } else {
      const r=panel.getBoundingClientRect();
      panel.scrollTop+=clamp(edge(y,r.top,r.bottom),-14,14);
    }
    update();
    scrollFrame=requestAnimationFrame(autoScroll);
  }
  function finish(drop) {
    const d=drag;
    clearTimeout(hold);
    cancelAnimationFrame(scrollFrame);
    drag=null;
    if (!d?.active) return;
    if (space.hasPointerCapture(d.pointer)) space.releasePointerCapture(d.pointer);
    const destination=target;
    showTargets(false);
    space.classList.remove('reordering');
    d.ghost.remove();
    for (const tile of d.nodes) {
      tile.style.removeProperty('translate');
      tile.classList.remove('lifted');
    }
    // A click generated by the release must not toggle the original selection.
    suppressTap=true;
    if (!drop || !d.grid.isConnected) return;
    const ids=d.group.map(tile=>tile.dataset.media);
    if (newFolder(destination)) newDestination(ids);
    else if (destination) moveToFolder(ids,destination.dataset.folder);
    else if (d.inGrid) {
      commit(d.grid,d.order);
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        for (const tile of d.group) tile.animate([{opacity:.55,transform:'scale(.965)'},{opacity:1,transform:'none'}],{duration:190,easing:'ease-out'});
      }
    }
  }
  document.addEventListener('pointerdown',e=>{
    suppressTap=false;
    const tile=e.target.closest('[data-media]');
    if (!tile || busy || e.button!==0 || !e.isPrimary || tab!=='files' || drag) return;
    drag={tile,pointer:e.pointerId,x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,touch:e.pointerType==='touch'};
    if (drag.touch) hold=setTimeout(lift,260);
  });
  document.addEventListener('pointermove',e=>{
    if (!drag || drag.pointer!==e.pointerId) return;
    drag.x=e.clientX;drag.y=e.clientY;
    if (drag.active) update();
    else if (Math.hypot(drag.x-drag.startX,drag.y-drag.startY)>6) {
      if (drag.touch) finish(false); else lift();
    }
  });
  space.addEventListener('touchmove',e=>{
    if (drag?.active && e.cancelable) e.preventDefault();
  },{passive:false});
  space.addEventListener('contextmenu',e=>{if (drag?.touch) e.preventDefault();});
  document.addEventListener('pointerup',e=>{
    if (drag?.pointer!==e.pointerId) return;
    if (drag.active) {drag.x=e.clientX;drag.y=e.clientY;update();}
    finish(true);
  });
  document.addEventListener('pointercancel',e=>{if (drag?.pointer===e.pointerId) finish(false);});
  document.addEventListener('click',e=>{
    if (suppressTap && e.detail) {suppressTap=false;e.preventDefault();e.stopImmediatePropagation();}
  },true);
  for (const type of ['blur','resize','hashchange']) window.addEventListener(type,()=>finish(false));
  document.addEventListener('keydown',e=>{
    if (e.key==='Escape' && drag) {finish(false);return;}
    const tile=e.target.closest('[data-media]');
    if (!tile || !e.altKey || !['ArrowLeft','ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const d=splitGroup(tile);
    commit(d.grid,insert(d,clamp(d.index+(e.key==='ArrowLeft'?-1:1),0,d.rest.length)));
    tile.focus();
  });
  // File drops from Finder/Explorer can also target a particular folder.
  function endImport() {
    showTargets(false);
    space.classList.remove('dragging');
  }
  space.addEventListener('dragover',e=>{
    if (tab!=='files' || busy || !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    showTargets(true);
    highlight(folderTarget(e.target));
    space.classList.toggle('dragging',!target);
  });
  space.addEventListener('dragleave',e=>{
    if (!drag && !space.contains(e.relatedTarget)) endImport();
  });
  space.addEventListener('drop',e=>{
    e.preventDefault();
    if (busy || tab!=='files') return;
    const destination=folderTarget(e.target);
    endImport();
    const files=[...e.dataTransfer.files];
    if (!files.length) return;
    if (newFolder(destination)) {
      askName(t('Новая папка','New folder'),'',t('Создать и загрузить','Create and upload'),name=>{
        folder=addFolder(name);
        selected.clear();
        changed();
        renderFiles();
        upload(files,'media');
      });
    } else upload(files,'media',destination?.dataset.folder ?? folder);
  });
})();
