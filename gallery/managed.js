'use strict';

const project = (() => {
  const data = JSON.parse(document.getElementById('project-data').textContent);
  const pair = text => [text,text];
  const result = {
    id:data.id, feedbackOff:data.feedbackOff,blocked:data.blocked, base:data.base, preview:data.preview, style:data.style,
    title:pair(data.style.subtitle),
    folders:data.folders.map(f=>({id:f.id,name:pair(f.name)})),
    photos:data.items.map(item=>({...data.assets[item.id],folder:item.folder})),
  };
  const doc = document.documentElement;
  const hero = document.querySelector('.hero');
  const logo = hero.querySelector('.logo');
  const markFrame=document.createElement('span');
  markFrame.className='mark-frame';
  logo.replaceWith(markFrame);
  markFrame.append(logo);
  const heading = document.getElementById('project-name');
  const caption = document.getElementById('caption');
  const credit = document.getElementById('credit');
  let loadedFont;
  const fonts = {
    rubik:'Rubik, sans-serif',
    fraunces:'Fraunces, Georgia, serif',
    swiss:'"Helvetica Neue", Arial, sans-serif',
    humanist:'"Trebuchet MS", "Gill Sans", sans-serif',
    serif:'Georgia, "Times New Roman", serif',
    mono:'"SFMono-Regular", Menlo, Consolas, monospace'
  };

  function appearance(style,assets) {
    Object.assign(result.style,style);
    const color = style.background;
    const [r,g,b] = [1,3,5].map(i=>parseInt(color.slice(i,i+2),16)/255);
    const luminance = [r,g,b].reduce((sum,c,i)=>sum+[.2126,.7152,.0722][i]*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4),0);
    doc.classList.add('managed');
    doc.style.setProperty('--paper',color);
    doc.style.setProperty('--ink',luminance>.18?'#0f0e0d':'#f7f4f0');
    doc.style.setProperty('--dim',style.shade/100);
    doc.style.setProperty('--focus-y',style.focus+'%');
    doc.style.setProperty('--scale',style.scale/100);
    doc.style.setProperty('--gap',style.gap+'px');
    doc.style.setProperty('--pill',({round:60,soft:14,square:2})[style.buttons]+'px');
    const custom=style.font==='custom' && assets[style.fontId];
    if (custom && custom.id!==loadedFont?.id) {
      if(loadedFont)document.fonts.delete(loadedFont.face);
      const face=new FontFace('GalleryFont', 'url("'+custom.src+'")');
      document.fonts.add(face);
      face.load().catch(()=>document.fonts.delete(face));
      loadedFont={face,id:custom.id};
    }
    doc.style.setProperty('--face',custom?'GalleryFont, Rubik, sans-serif':fonts[style.font]||fonts.rubik);
    hero.hidden=!!style.hideCover;
    doc.dataset.coverHeight=style.height;
    document.querySelector('[name=theme-color]').content=color;
    const cover=assets[style.cover];
    const mark=assets[style.logo];
    const video=cover?.kind==='video';
    const current=hero.querySelector('.cover');
    if ((current?.dataset.asset || '') !== (cover?.id || '') || !cover) {
      current?.remove();
      if (cover) {
        const node=document.createElement(video?'video':'img');
        node.className='cover';
        node.dataset.asset=cover.id;
        if (video) {
          node.muted=true;
          node.defaultMuted=true;
          node.playsInline=true;
          node.autoplay=!matchMedia('(prefers-reduced-motion: reduce)').matches;
          node.loop=true;
          node.poster=cover.src;
          node.src=cover.playback || cover.original;
        } else {
          node.alt='';
          node.fetchPriority='high';
          node.src=cover.large;
        }
        hero.prepend(node);
      }
    }
    const showLogo=!style.hideHeading && style.mode==='logo' && !!mark;
    logo.hidden=markFrame.hidden=!showLogo;
    hero.classList.toggle('no-cover',!cover);
    if (showLogo) {
      // Fit the rotated bounding box so the caption stays clear at every angle.
      const angle=style.rotation || 0;
      const rad=angle*Math.PI/180;
      const x=Math.abs(Math.cos(rad)), y=Math.abs(Math.sin(rad));
      const ratio=mark.height/mark.width;
      markFrame.style.setProperty('--rotated-w',x+y*ratio);
      markFrame.style.setProperty('--rotated-h',y+x*ratio);
      logo.style.rotate=angle+'deg';
    }
    heading.hidden=showLogo || !!style.hideHeading;
    if (showLogo && logo.getAttribute('src')!==mark.large) logo.src=mark.large;
    logo.alt=heading.textContent=style.title || data.name;
    document.title=logo.alt + (!style.hideCaption&&style.subtitle?' — '+style.subtitle:'');
    caption.textContent=style.subtitle;
    caption.hidden=!!style.hideCaption || !style.subtitle;
    credit.hidden=!!style.hideAuthor || !/^https?:\/\//i.test(style.website);
    if (!credit.hidden) {
      credit.textContent=(style.author || style.website.replace(/^https?:\/\//,'').split('/')[0]);
      credit.href=style.website;
      credit.target='_blank';
      credit.rel='noopener noreferrer';
    }
  }
  appearance(data.style,data.assets);
  if (data.preview && parent!==window) {
    window.addEventListener('message', e=>{
      if (e.source!==parent || e.origin!==location.origin || e.data?.type!=='openfolio.style') return;
      const before=result.style;
      const redraw=['layout','columns','gap'].some(k=>before[k]!==e.data.style[k]);
      appearance(e.data.style, {...data.assets,...e.data.assets});
      if (redraw) window.dispatchEvent(new CustomEvent('openfolio.layout'));
    });
  }
  return result;
})();
