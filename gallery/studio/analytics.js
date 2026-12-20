'use strict';

async function renderStats(){
  const key=draft.id;
  const previous=$('[data-report][aria-pressed=true]')?.dataset.report;
  const selected=$('[data-metric][aria-pressed=true]')?.dataset.metric;
  const reports={
    overview:[t('Обзор','Overview'),'chart',['views','singles','archives'],
      t('Учтены открытия галереи и скачивания по всем ссылкам. Один посетитель может открыть галерею несколько раз.','Gallery opens and downloads across all links. One person can open the gallery more than once.')],
    traffic:[t('Нагрузка','Load'),'activity',['requests','peak','bytes'],
      t('Пик показывает, сколько запросов к проекту сервер обрабатывал одновременно. Трафик учитывает отправленные данные без заголовков.','Peak is the highest number of simultaneous project requests. Traffic counts outgoing data excluding headers.')],
    latency:[t('Отклик','Response time'),'timer',['average','slowest'],
      t('От получения запроса до конца передачи ответа. На время также влияют размер видео и скорость соединения клиента.','Measured through the end of the response, including file transfers. Video size and client connection speed affect this time.')],
    errors:[t('Ошибки','Errors'),'warning',['clientErrors','serverErrors','overloads','interrupted'],
      t('В 4xx входят отказы в доступе. Ограничения и тайм-ауты учитывают коды 429, 503 и 504 из этих же ответов. Обрывы считаем отдельно. Например, браузер может остановить загрузку видео при закрытии кадра.','4xx includes denied access. Limits and timeouts count 429, 503 and 504 responses already included here. Interrupted transfers are separate and may include a browser stopping video playback.')]
  };
  const labels={
    views:t('Открытия','Opens'),singles:t('Скачано файлов','File downloads'),archives:t('Скачано ZIP','ZIP downloads'),
    requests:t('Запросы','Requests'),peak:t('Пик запросов','Concurrent peak'),bytes:t('Трафик','Traffic'),
    average:t('Среднее время','Average time'),slowest:t('Максимум','Longest response'),
    interrupted:t('Обрывы','Interrupted'),clientErrors:t('Ответы 4xx','4xx responses'),serverErrors:t('Ответы 5xx','5xx responses'),overloads:t('Лимиты и тайм-ауты','Limits and timeouts')
  };
  const locale=t('ru-RU','en-GB');
  const number=n=>n.toLocaleString(locale,{maximumFractionDigits:2});
  const format=(k,n)=>{
    if(k==='bytes')return bytes(n);
    if(k==='average'||k==='slowest'){
      if(n===null)return '—';
      return n>=1e6?number(n/1e6)+t(' с',' s'):number(n/1e3)+t(' мс',' ms');
    }
    return number(n);
  };
  const value=(row,k)=>k==='average'?(row.requests?row.duration/row.requests:null):k==='slowest'&&!row.requests?null:row[k];
  let data;
  try{data=await api(endpoint()+'/stats');}
  catch(e){report(e);return;}
  if(tab!=='stats'||draft?.id!==key)return;
  const totals={};
  for(const row of data.hours)for(const [k,n] of Object.entries(row)){
    totals[k]=['peak','slowest'].includes(k)?Math.max(totals[k]||0,n):(totals[k]||0)+n;
  }
  space.innerHTML=`<aside class="section-side"><h2>${t('Статистика','Statistics')}</h2>
    <div class="reports">${Object.entries(reports).map(([id,[label,glyph]])=>`<button data-report="${id}">${icon(glyph)}${label}</button>`).join('')}</div></aside>
    <section class="inbox"><div class="row-title"><h1></h1>${ib('refresh','reload',t('Обновить','Refresh'))}</div><div id="metrics"></div></section>`;
  function show(id,metric){
    const [title,,keys,description]=reports[id];
    const daily=id==='overview',rows=daily?data.week:data.hours;
    const total=daily?data.total:totals;
    const key=keys.includes(metric)?metric:keys[0];
    for(const node of space.querySelectorAll('[data-report]'))node.setAttribute('aria-pressed',String(node.dataset.report===id));
    $('.inbox h1').textContent=title;
    const values=rows.map(row=>value(row,key));
    const max=Math.max(1,...values);
    const dates=rows.map(row=>daily?new Date(row.day+'T12:00:00'):new Date(row.hour*1000));
    const timeLabel=i=>dates[i].toLocaleString(locale,daily?{day:'numeric',month:'short'}:{hour:'2-digit',minute:'2-digit',hour12:false});
    $('#metrics').innerHTML=`<p class="muted">${daily?t('За всё время','All time'):t('Последние 24 часа','Last 24 hours')}</p>
      <div class="totals" data-count="${keys.length}">${keys.map(k=>`<button data-metric="${k}" aria-pressed="${k===key}"><span>${labels[k]}</span><strong>${format(k,value(total,k))}</strong></button>`).join('')}</div>
      <div class="row-title"><h2>${labels[key]}</h2><span class="muted">${daily?t('7 дней','7 days'):t('По часам','Hourly')}</span></div>
      <output id="reading"></output>
      <div id="week" class="${daily?'':'hourly'}">${rows.map((row,i)=>`<button class="day" data-index="${i}" aria-label="${timeLabel(i)}, ${format(key,values[i])}">
        <i style="height:${values[i]/max*85}%"></i><time>${daily||i%4===0?timeLabel(i):''}</time></button>`).join('')}</div>
      <p class="muted">${description}</p>`;
    const read=i=>{
      for(const node of space.querySelectorAll('.day'))node.classList.toggle('reading',Number(node.dataset.index)===i);
      $('#reading').textContent=dates[i].toLocaleString(locale,{day:'numeric',month:'short',...(daily?{}:{hour:'2-digit',minute:'2-digit',hour12:false})})+' — '+format(key,values[i]);
    };
    read(rows.length-1);
    for(const b of space.querySelectorAll('[data-index]'))b.onclick=b.onpointerenter=b.onfocus=()=>read(Number(b.dataset.index));
    for(const b of space.querySelectorAll('[data-metric]'))b.onclick=()=>show(id,b.dataset.metric);
  }
  for(const b of space.querySelectorAll('[data-report]'))b.onclick=()=>show(b.dataset.report);
  show(previous||'overview',selected);
}
