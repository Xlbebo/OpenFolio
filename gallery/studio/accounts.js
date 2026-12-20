'use strict';

let account;
Object.assign(paths,{
  users:'M3 20v-1a6 6 0 0 1 12 0v1 M5 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0 M16 3a4 4 0 0 1 0 8m1 2a6 6 0 0 1 4 6v1',
  drive:'M3 14 6 5h12l3 9v5H3z M3 14h18m-4 2.5h.2',
  logout:'M10 4H4v16h6 M9 12h12m-5-5 5 5-5 5',
  lock:'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3',
  calendar:'M3 5h18v16H3z M3 10h18M8 3v4m8-4v4'
});
const initials=a=>esc(a.name.trim().split(/\s+/).slice(0,2).map(part=>Array.from(part)[0]).join('').toUpperCase());
const GB=1024**3;
function bytes(n) {
  const units=t(['Б','КиБ','МиБ','ГиБ','ТиБ'],['B','KiB','MiB','GiB','TiB']);
  let i=0;
  while (n>=1024 && i<units.length-1){n/=1024;i++;}
  return n.toLocaleString(t('ru-RU','en-US'),{maximumFractionDigits:n<10?2:1})+' '+units[i];
}
const usageText=a=>a.quota?bytes(a.used)+t(' из ',' of ')+bytes(a.quota):t('Занято ','Used ')+bytes(a.used);
function meter(a) {
  const pct=a.quota?Math.min(100,a.used/a.quota*100):0;
  return `<div class="usage"><span>${usageText(a)}</span>${a.quota?`<div class="usage-bar"><i class="${pct>=95?'full':''}" style="width:${pct}%"></i></div>`:`<small>${t('Без лимита','No limit')}</small>`}</div>`;
}
const secretField=(key,label,auto='new-password',required=true)=>`<label class="field">${label}<span class="secret-field"><input name="${key}" type="password" ${required?'required':''} minlength="${auto==='new-password'?8:1}" maxlength="128" autocomplete="${auto}">${ib('reveal','eye',t('Показать пароль','Show password'))}</span></label>`;
const identityFields=withName=>`${withName?`<label class="field">${t('Имя','Name')}<input name="name" autocomplete="name" required maxlength="80"></label>`:''}
  <label class="field">${t('Электронная почта','Email')}<input name="email" type="email" autocomplete="username" required maxlength="254" autocapitalize="off"></label>`;
function renderLogin(setup){
  document.documentElement.lang=t('ru','en');
  document.title=setup?t('Настройка OpenFolio','Set up OpenFolio'):t('Вход в OpenFolio','Sign in to OpenFolio');
  topbar.className='auth-header';
  topbar.innerHTML=brand();
  space.className='auth';
  const label=setup?t('Создать аккаунт','Create account'):t('Войти','Sign in');
  space.innerHTML=`<div class="auth-panel"><form id="login">
    <div class="welcome"><h1>${setup?t('Настройка OpenFolio','Set up OpenFolio'):t('Вход в кабинет','Sign in')}</h1>
    ${setup?`<p>${t('Создайте аккаунт администратора. В нём можно добавлять фотографов и распределять место на диске.','Create an administrator account to add photographers and manage storage limits.')}</p>`:''}</div>
    ${identityFields(setup)}
    ${secretField('password',setup?t('Пароль от 8 символов','Password, 8 characters minimum'):t('Пароль','Password'),setup?'new-password':'current-password')}
    <label class="check-line"><input name="remember" type="checkbox" checked>${t('Запомнить на 30 дней','Remember me for 30 days')}</label>
    <p class="inline-error" role="alert" hidden></p>
    <button class="primary" type="submit">${label}</button><button type="button" class="locale" data-act="locale">${t('English','Русский')}</button></form></div>
    <div class="auth-visual"><img src="/media/Ascent/ALTA_0241.jpg" alt=""></div>`;
  const form=$('#login');
  form.onsubmit=async e=>{
    e.preventDefault();
    const error=form.querySelector('.inline-error'),submit=form.querySelector('[type=submit]');
    const data=Object.fromEntries(new FormData(form));
    data.remember=!!data.remember;
    error.hidden=true;
    submit.disabled=true;
    try {
      await api('/api/session/'+(setup?'setup':'login'),'POST',data);
      await route();
    } catch (err) {
      if (err.message==='forbidden') return route();
      error.textContent=message(err.message);
      error.hidden=false;
      submit.disabled=false;
    }
  };
}
Object.assign(actions,{
  reveal:button=>{
    const input=button.parentElement.querySelector('input');
    const show=input.type==='password';
    input.type=show?'text':'password';
    button.setAttribute('aria-pressed',String(show));
    button.title=show?t('Скрыть пароль','Hide password'):t('Показать пароль','Show password');
    button.setAttribute('aria-label',button.title);
  },
  'change-password':()=>dialog(t('Смена пароля','Change password'),
    secretField('current',t('Текущий пароль','Current password'),'current-password')+
    secretField('password',t('Новый пароль от 8 символов','New password, 8 characters minimum'))+
    `<p class="muted">${t('На других устройствах понадобится войти заново.','You will be signed out on other devices.')}</p>`+
    submitRow(t('Сохранить','Save')),async()=>{
      await api('/api/session/password','PUT',Object.fromEntries(new FormData(modal.querySelector('form'))));
      notify(t('Пароль изменён','Password changed'));
    }),
  logout:async()=>{
    await api('/api/session/logout','POST',{});
    history.replaceState(null,'','/studio/');
    location.reload();
  }
});
