'use strict';

const galleryAccess = (() => {
  const root = document.documentElement;
  const en = (new URLSearchParams(location.search).get('lang') || (root.dataset.gate ? root.lang : project.style?.language))==='en';
  const t = (ru,eng) => en ? eng : ru;
  const icon = path => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  const lock=icon('M5 10h14v11H5z M8 10V7a4 4 0 1 1 8 0v3 M12 14v3');
  const eye=icon('M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0');
  const close=icon('M6 6l12 12M6 18 18 6');
  const offline=t('Не удалось связаться с сервером. Повторите попытку.','Could not reach the server. Try again.');
  let checking=false;

  function passwordForm(container,scope,done) {
    const download=scope==='download';
    const title=download?t('Пароль на скачивание','Download password'):t('Закрытая галерея','Private gallery');
    const hint=download?t('Введите пароль от фотографа, чтобы скачать оригиналы.','Enter the photographer’s password to download originals.'):
      t('Введите пароль, который вы получили вместе со ссылкой.','Enter the password you received with the link.');
    const show=t('Показать пароль','Show password');
    const hide=t('Скрыть пароль','Hide password');
    container.innerHTML=`<form class="gate-form" method="post">
      ${download?'':lock}<h1 id="gateTitle">${title}</h1>
      ${download?`<button type="button" class="dismiss" aria-label="${t('Закрыть','Close')}">${close}</button>`:''}
      <p>${hint}</p>
      <div class="gate-input"><input aria-label="${t('Пароль','Password')}" placeholder="${t('Пароль','Password')}" type="password" maxlength="128" autocomplete="current-password" required autofocus>
      <button type="button" class="reveal" aria-label="${show}" aria-pressed="false">${eye}</button></div>
      <p role="alert"></p>
      <button class="continue" type="submit">${download?t('Скачать','Download'):t('Открыть галерею','Open gallery')}</button>
    </form>`;
    const field=container.querySelector('input'),error=container.querySelector('[role=alert]');
    const reveal=container.querySelector('.reveal'),submit=container.querySelector('[type=submit]');
    if (download) container.querySelector('.dismiss').onclick=()=>container.close();
    else document.title=title;
    reveal.onclick=()=>{
      const visible=field.type==='password';
      field.type=visible?'text':'password';
      reveal.setAttribute('aria-pressed',String(visible));
      reveal.setAttribute('aria-label',visible?hide:show);
      field.focus();
    };
    field.oninput=()=>{error.textContent='';field.removeAttribute('aria-invalid');};
    container.querySelector('form').onsubmit=async event=>{
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled=true;
      try {
        const response=await fetch('unlock',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({scope,password:field.value})});
        if (!container.isConnected) return;
        if (response.ok) {field.value='';done();return;}
        const {error:code}=await response.json();
        if (['expired','view','invalid','not_found'].includes(code)) {location.reload();return;}
        error.textContent=code==='too_many'?t('Повторите попытку через минуту.','Try again in a minute.'):
          code==='credentials'?t('Пароль не подходит. Попробуйте ещё раз.','Incorrect password. Try again.'):offline;
        field.setAttribute('aria-invalid','true');
        field.focus();
        field.select();
      } catch {error.textContent=offline;}
      finally {submit.disabled=false;}
    };
  }
  if (root.dataset.gate) {
    root.lang=en?'en':'ru';
    const gate=document.getElementById('accessGate');
    if (root.dataset.gate==='expired') {
      document.title=t('Срок действия ссылки истёк','This link has expired');
      gate.innerHTML=`<div class="gate-form">${lock}<h1>${document.title}</h1><p>${t('Попросите фотографа продлить доступ к галерее.','Ask your photographer to extend access to the gallery.')}</p></div>`;
    } else passwordForm(gate,'view',()=>location.reload());
  }
  return async link=>{
    if (checking || document.getElementById('downloadGate')) return;
    checking=true;
    const dialog=document.createElement('dialog');
    dialog.id='downloadGate';
    try {
      const status=await fetch('access',{cache:'no-store'});
      if ([401,404,410].includes(status.status)) {location.reload();return;}
      if (status.status===403){location.reload();return;}
      if (!status.ok) throw Error();
      const {downloadRequired}=await status.json();
      if (!downloadRequired) {link.click();return;}
      dialog.setAttribute('aria-labelledby','gateTitle');
      passwordForm(dialog,'download',()=>{dialog.close();link.click();});
    } catch {
      dialog.innerHTML=`<form class="gate-form" method="dialog"><p role="alert">${offline}</p><button class="continue">${t('Закрыть','Close')}</button></form>`;
    } finally {checking=false;}
    document.body.append(dialog);
    dialog.onclose=()=>dialog.remove();
    dialog.onclick=event=>{if(event.target===dialog)dialog.close();};
    dialog.showModal();
  };
})();
