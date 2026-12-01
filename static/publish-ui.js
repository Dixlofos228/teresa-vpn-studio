import {bindIcons,esc,formatTime,icon} from './editor.js';
import {captionFacts} from './caption-facts.js';
import {createCaptionPlan,factCaption} from './caption-plan.js';

import {accountsPanel, actionButton, apiBase, importGoogleClient, instagramWeb, metaBusiness, platforms, setupDialog,
  signInLink, zernioDialog, zernioLogin, zernioPricing} from './publish-accounts.js';
const delivery = {
  queued:'В очереди',scheduled:'Запланировано в Zernio',uploading:'Загрузка',processing:'Обработка',published:'Отправлено',
  draft:'Черновик в TikTok',failed:'Ошибка',cancelled:'Отменено',
};
const renderStatus = {queued:'В очереди',running:'Экспортируется',done:'Готово',failed:'Ошибка'};
const privacy = {
  public:'Открытый доступ',unlisted:'Доступ по ссылке',private:'Личный доступ',
  PUBLIC_TO_EVERYONE:'Все',MUTUAL_FOLLOW_FRIENDS:'Взаимные подписчики',
  FOLLOWER_OF_CREATOR:'Подписчики',SELF_ONLY:'Только я',
};
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const dayFormat = new Intl.DateTimeFormat('ru-RU',{dateStyle:'long'});
const timeFormat = new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit'});
const musicPolicy = 'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en';
const brandPolicy = 'https://www.tiktok.com/legal/page/global/bc-policy/en';
const preferencesKey='sdvig.publish.creator-accounts.v1';
const captionTemplateKey='sdvig.publish.caption-template.v1';
const renderPath = (item,filename,download=false) => '/media/export/'+encodeURIComponent(item.id)+'/'+filename+(download?'?download=1':'');
const ready = item => item.state==='done' && item.format==='mp4';
async function midpointJpeg(item) {
  const video=document.createElement('video');
  video.muted=true;
  video.preload='auto';
  const waitFor=type=>new Promise((resolve,reject)=>{
    const signal=AbortSignal.timeout(6000);
    signal.addEventListener('abort',()=>reject(new Error('Не удалось получить кадр YouTube.')),{once:true});
    video.addEventListener('error',()=>reject(new Error('Не удалось прочитать MP4 для обложки YouTube.')),{once:true,signal});
    video.addEventListener(type,resolve,{once:true,signal});
  });
  try {
    const loaded=waitFor('loadedmetadata');
    video.src=renderPath(item,'short.mp4');
    await loaded;
    if(!(video.duration>0&&Number.isFinite(video.duration)&&video.videoWidth>0)) throw new Error('Кадр YouTube недоступен.');
    const seek=waitFor('seeked');
    video.currentTime=video.duration/2;
    await seek;
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,720/video.videoWidth,1280/video.videoHeight);
    canvas.width=Math.max(1,Math.round(video.videoWidth*scale));
    canvas.height=Math.max(1,Math.round(video.videoHeight*scale));
    canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/jpeg',0.82).split(',')[1];
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}
const choose = (label,name,options,attr='') =>
  `<label class="control">${label}<select name="${name}" ${attr}>${options}</select></label>`;
const option = (name,value,selected=false) => `<option value="${esc(value)}" ${selected?'selected':''}>${esc(name)}</option>`;
const checkbox = (name,label,disabled=false) =>
  `<label class="check-label"><input type="checkbox" name="${name}" ${disabled?'disabled':''}>${label}</label>`;
const field = (label,name,types,attr='') => `<label class="control">${label}<input name="${name}" type="${types}" ${attr}></label>`;
const postLink = (url,platform) => {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    const host = {youtube:'www.youtube.com',instagram:'www.instagram.com',tiktok:'www.tiktok.com'}[platform];
    const allowed=parsed.hostname===host||(platform==='instagram'&&parsed.hostname==='instagram.com');
    if (parsed.protocol==='https:' && allowed && !parsed.username && !parsed.password) {
      return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" class="button subtle">${icon('external')}Открыть</a>`;
    }
  } catch { /* A queued job has no public URL. */ }
  return '';
};

function localDay(date) {
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}
function localSchedule(value) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('Проверьте дату и время.');
  if (date.getTime()<Date.now()-60000) throw new Error('Выберите время публикации в будущем.');
  return date.toISOString();
}

export function createPublishing({root,api,toast,modal,button,close}) {
  root.addEventListener('error',event=>{
    if(event.target.matches?.('.profile-avatar img')) event.target.remove();
  },true);
  let accounts=[],browserProfiles=[],exports=[],jobs=[],lastData='',timer,nextBrowserRefresh=0,busy=false,selected=new Set(),creator='',profanity='',queueAccount='';
  let formMode='',formFiles=[],preview=null,previewVersion=0,phaseSequence=0,preferenceCreator='';
  let submission=null,coverCapture=null,refreshSequence=0,awaitedLogin=null,zernioSync=null;
  const fetchingStats=new Set();
  let favorites=new Map();
  try {favorites=new Map(JSON.parse(localStorage.getItem(preferencesKey)||'[]'));} catch { /* Optional local preferences. */ }
  let template={description:'',hashtags:'',mode:'facts'};
  try {
    const saved=JSON.parse(localStorage.getItem(captionTemplateKey));
    if(typeof saved?.description==='string'&&typeof saved?.hashtags==='string') {
      template={...saved,mode:['manual','cinema'].includes(saved.mode)?saved.mode:'facts'};
    }
  } catch { /* A damaged template does not affect existing publications. */ }
  const factPool=()=>template.mode==='cinema'?captionFacts.filter(fact=>fact.category==='cinema'):captionFacts;
  let pickFact=createCaptionPlan(factPool());
  let editedFacts=new Map();

  function templateCaption() {
    return [template.description,template.hashtags].filter(Boolean).join('\n\n');
  }

  function webCaption(item,accountId) {
    if(template.mode!=='manual') return factCaption(createCaptionPlan(factPool())(item.id,accountId));
    return templateCaption()||String(item.name||'').slice(0,2200);
  }

  document.addEventListener('click',event=>{
    const link=event.target.closest?.('[data-publish-login]');
    if(!link||root.hidden||event.button!==0||event.defaultPrevented) return;
    const platform=link.dataset.publishLogin;
    const before=new Map(accounts.filter(row=>row.platform===platform&&row.connected).map(row=>[row.connection_id,row]));
    awaitedLogin={platform,before};
    // Allow the clicked anchor to launch its native browser navigation first.
    setTimeout(()=>{
      if(awaitedLogin?.before!==before||root.hidden)return;
      const redirect=accounts.find(row=>row.platform===platform)?.redirect_uri||'';
      modal('Вход в '+platforms[platform],`<div data-wait-for-login="${platform}">
        <p>Завершите вход и подтвердите доступ в браузере. Подключённый аккаунт появится здесь автоматически.</p>
        <div class="dialog-actions">${/^https:\/\//.test(redirect)?actionButton('Вставить адрес возврата','callback',{css:'subtle',data:{platform}}):''}
        ${button('Закрыть','close','subtle')}</div></div>`);
    },0);
  });
  window.addEventListener('focus',()=>{
    if(awaitedLogin&&!root.hidden) refreshLogin().catch(()=>{});
  });
  function syncZernio() {
    if(!zernioSync) zernioSync=api(`${apiBase}/zernio/sync`,{}).finally(()=>{zernioSync=null;});
    return zernioSync;
  }
  async function refreshLogin() {
    if(awaitedLogin?.source==='zernio') {
      if(Date.now()>awaitedLogin.until) awaitedLogin=null;
      else await syncZernio();
    }
    await refresh();
  }
  function completedLogin() {
    if(!awaitedLogin)return;
    const {platform,before}=awaitedLogin;
    const connected=accounts.filter(row=>{
      if(row.platform!==platform||!row.connected||row.reauth_required||
        (awaitedLogin.source==='zernio'&&row.source!=='zernio')) return false;
      const prev=before.get(row.connection_id);
      return !prev||prev.reauth_required||prev.connected_at!==row.connected_at;
    });
    if(!connected.length)return;
    awaitedLogin=null;
    if(document.querySelector('dialog[open] [data-wait-for-login]')) close();
    toast('Подключено: '+connected.map(row=>row.label).join(', '));
  }

  function rememberAccount(name,accountId) {
    if (!name) return;
    if (accountId) favorites.set(name,accountId);
    else favorites.delete(name);
    try {localStorage.setItem(preferencesKey,JSON.stringify([...favorites]));}
    catch {toast('Предпочтение сохранено до закрытия страницы.');}
  }

  function creatorsPanel() {
    const available=accounts.filter(item=>item.connected);
    const names=[...new Set(exports.map(item=>item.creator).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
    if (!available.length||!names.length) return '';
    if (!names.includes(preferenceCreator)) preferenceCreator=names[0];
    const favorite=favorites.get(preferenceCreator);
    return `<section class="table-wrap"><h2>Аккаунты авторов</h2><div class="form-row">
      ${choose('Автор','preference_creator',names.map(name=>option(name,name,name===preferenceCreator)).join(''),
        'data-publish-filter="preferenceCreator"')}
      ${choose('Предпочтительный аккаунт','preference_account',option('Спрашивать при отправке','')+available.map(account=>
        option(`${account.label} · ${platforms[account.platform]}`,account.connection_id,favorite===account.connection_id)).join(''),
        'data-publish-filter="preferenceAccount"')}</div>
      <p class="hint spaced">Студия подставит этот аккаунт при выборе готового видео автора.</p></section>`;
  }

  function sharedCreator() {
    const name=formFiles[0]?.creator;
    return name&&formFiles.every(item=>item.creator===name)?name:'';
  }

  if (!document.getElementById('publish-ui-style')) {
    const style=document.createElement('style');
    style.id='publish-ui-style';
    style.textContent=`
      .publish-form {display:grid;gap:12px}
      .publish-player {display:block;max-width:100%;width:auto;max-height:min(32dvh,300px);margin:8px auto;border-radius:8px;background:#111111}
      .publish-preview details+details {margin-top:7px}
      .publish-preview summary {cursor:pointer;color:var(--muted)}
      .publish-settings {display:grid;gap:9px;margin:0;padding:10px;border:1px solid var(--line2);border-radius:8px;min-width:0}
      .publish-settings legend {padding:0 5px;color:var(--muted);font-size:12px}
      .publish-phase.form-row {grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;align-items:end}
      [data-publish-commercial] {display:grid;gap:7px}
      [data-publish-status] {font-weight:650}
      [data-publish-status="done"],[data-publish-status="published"],[data-publish-status="draft"] {color:#e2e2e2}
      [data-publish-status="failed"] {color:#f2f2f2}
      [data-publish-status="queued"],[data-publish-status="processing"],[data-publish-status="uploading"],
      [data-publish-status="running"] {color:#bcbcbc}
      [data-publish-preview] {color:var(--muted);font-size:12px;line-height:1.5;max-height:190px;overflow:auto}
    `;
    document.head.append(style);
  }

  function filteredExports() {
    return exports.filter(item=>(!creator||creator===(item.creator||'—')) &&
      (!profanity||(profanity==='yes'&&item.profane===true)||(profanity==='no'&&item.profane===false)||
        (profanity==='unknown'&&item.profane==null)));
  }

  function exportsPanel() {
    const creators=[...new Set(exports.map(item=>item.creator||'—'))].sort((a,b)=>a.localeCompare(b,'ru'));
    const rows=filteredExports();
    const selectedCount=rows.filter(item=>selected.has(item.id)&&ready(item)).length;
    const filters=exports.length?`<div class="form-row">${choose('Автор','creator',
      option('Все авторы','')+creators.map(name=>option(name==='—'?'Без автора':name,name,creator===name)).join(''),
      'data-publish-filter="creator"')}
      ${choose('Проверка речи','profanity',option('Все','')+option('Отмечена ненормативная лексика','yes',profanity==='yes')+
        option('Лексика не отмечена','no',profanity==='no')+option('Без отметки','unknown',profanity==='unknown'),'data-publish-filter="profanity"')}</div>`:'';
    const entries=rows.length?`<table class="spaced"><thead><tr><th scope="col"><input type="checkbox" aria-label="Выбрать готовые MP4"
      data-publish-filter="all" ${rows.some(ready)&&rows.filter(ready).every(item=>selected.has(item.id))?'checked':''}
      ${rows.some(ready)?'':'disabled'}></th><th scope="col">Название</th><th scope="col">Статус</th><th scope="col">Файлы</th></tr></thead><tbody>
      ${rows.map(item=>{
        const details=[item.creator,item.width&&item.height?`${item.width} × ${item.height}`:'',item.duration?formatTime(item.duration):''].filter(Boolean);
        const view=ready(item)?`<a class="button subtle" href="${renderPath(item,'short.mp4',true)}" download>MP4</a>`:'';
        const editable=item.state==='done'?`<a class="button subtle" href="${renderPath(item,item.schema===3?'short.sdvig':'short.ecproj',true)}" download>Проект</a>`:'';
        const post=ready(item)?actionButton('Опубликовать','single',{data:{id:item.id}}):'';
        const webPost=ready(item)&&window.sdvigDesktop?.revealExport?
          actionButton('Через Instagram','instagram-web',{css:'subtle',data:{id:item.id}}):'';
        const tiktokPost=ready(item)&&window.sdvigDesktop?.tiktokBrowser?
          actionButton('Через TikTok Studio','tiktok-browser-export',{css:'subtle',data:{id:item.id}}):'';
        const enabled=ready(item)?`<input type="checkbox" aria-label="Выбрать ${esc(item.name)}" data-publish-export="${esc(item.id)}"
          ${selected.has(item.id)?'checked':''}>`:'';
        return `<tr><td>${enabled}</td><td><strong>${esc(item.name)}</strong>
          ${details.length?`<br><span class="hint">${esc(details.join(' · '))}</span>`:''}</td>
          <td><span data-publish-status="${esc(item.state)}">${esc(renderStatus[item.state]||item.state)}</span>
          ${item.state==='failed'&&item.message?`<br><span class="hint">${esc(item.message)}</span>`:''}</td>
          <td><div class="inline-buttons">${view}${editable}${post}${webPost}${tiktokPost}</div></td></tr>`;
      }).join('')}</tbody></table>`:`<p class="hint spaced">${exports.length?'По этим фильтрам ничего не найдено.':
        'Готовые MP4 и редактируемые проекты появятся здесь после экспорта из студии.'}</p>`;
    return `<section class="table-wrap"><div class="page-title"><h2>Экспорты</h2>
      ${actionButton(selectedCount?`Распланировать (${selectedCount})`:'Распланировать', 'batch',
        {css:'primary',glyph:'calendar',disabled:!selectedCount})}</div>${filters}${entries}</section>`;
  }

  function queuePanel() {
    const dates=new Map();
    const visible=jobs.filter(job=>!queueAccount||job.connection_id===queueAccount);
    for (const job of [...visible].sort((a,b)=>new Date(a.scheduled_at)-new Date(b.scheduled_at))) {
      const date=new Date(job.scheduled_at), key=localDay(date);
      if (!dates.has(key)) dates.set(key,{date,jobs:[]});
      dates.get(key).jobs.push(job);
    }
    const connections=new Map(accounts.filter(item=>item.connected).map(item=>[item.connection_id,`${item.label} · ${platforms[item.platform]}`]));
    for (const job of jobs) if (job.connection_id&&!connections.has(job.connection_id)) {
      connections.set(job.connection_id,`${job.account} · ${platforms[job.platform]}`);
    }
    const accountsFilter=connections.size>1?choose('Аккаунт','queue_account',
      option('Все аккаунты','')+[...connections].map(([id,label])=>option(label,id,queueAccount===id)).join(''),
      'data-publish-filter="queueAccount"'):'';
    const groups=Array.from(dates.values(),group=>`<tbody><tr><th scope="rowgroup" colspan="5">${icon('calendar')} ${esc(dayFormat.format(group.date))}</th></tr>
      ${group.jobs.map(job=>{
       const onYouTube=job.server_schedule==='youtube'&&/^[\w-]{8,40}$/.test(job.remote_id);
       return `<tr><td>${esc(timeFormat.format(new Date(job.scheduled_at)))}</td>
       <td><strong>${esc(job.title||exports.find(item=>item.id===job.file_id)?.name||'Видео')}</strong>
       ${job.caption?`<details class="spaced"><summary>Подпись и хештеги</summary>
         <p class="hint" style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(job.caption)}</p></details>`:''}</td>
       <td>${esc(platforms[job.platform])}<br><span class="hint">${esc(job.account)}</span></td>
       <td><span data-publish-status="${esc(job.status)}">${esc(job.status==='scheduled'&&onYouTube?'Запланировано в YouTube':delivery[job.status]||job.status)}</span>
        ${job.error?`<br><span class="hint">${esc(job.error)}</span>`:''}
        ${job.mode==='draft'&&job.status==='draft'?'<br><span class="hint">Откройте уведомления TikTok, чтобы завершить публикацию.</span>':''}
        ${job.platform==='youtube'&&job.status==='published'&&job.privacy?`<br><span class="hint">${esc(privacy[job.privacy])}</span>`:''}</td>
       <td>${onYouTube&&job.status!=='published'?
          `<a class="button subtle" href="https://studio.youtube.com/video/${esc(job.remote_id)}/edit" target="_blank" rel="noopener noreferrer">YouTube Studio</a>`:
          postLink(job.url,job.platform)}
        ${!onYouTube&&['queued','scheduled'].includes(job.status)?actionButton('Отменить','cancel',{css:'subtle',data:{id:job.id}}):''}</td></tr>`;
      }).join('')}</tbody>`).join('');
    return `<section class="table-wrap"><h2>Календарь публикаций</h2>${accountsFilter}
      ${groups?`<table class="spaced"><thead><tr><th scope="col">Время</th><th scope="col">Видео</th><th scope="col">Аккаунт</th>
      <th scope="col">Статус</th><th scope="col">Действие</th></tr></thead>${groups}</table>`:
      '<p class="hint spaced">Выберите готовый MP4, подключите аккаунт и назначьте время или отправьте ролик сразу.</p>'}</section>`;
  }

  function redraw() {
    root.innerHTML=`<div class="page-inner" data-publish-view><header class="page-title"><div><h1>Публикации</h1>
      <p class="hint">Аккаунты, готовые видео и расписание отправки.</p></div>
      <div class="inline-buttons">${actionButton('Описание и хештеги','caption-template',{css:'subtle'})}
      ${actionButton('Обновить','reload',{glyph:'clock'})}</div></header>
      ${accountsPanel(accounts,browserProfiles)}${creatorsPanel()}${exportsPanel()}${queuePanel()}</div>`;
    bindIcons(root);
  }

  async function refresh(force=false) {
    const sequence=++refreshSequence;
    const data=await Promise.all([api(`${apiBase}/accounts`),api('/api/exports'),api(`${apiBase}/jobs`),
      window.sdvigDesktop?.tiktokBrowser?.('overview').catch(()=>browserProfiles)??[]]);
    const key=JSON.stringify(data);
    if (sequence!==refreshSequence || root.hidden || !root.querySelector('[data-publish-view]') || (!force&&key===lastData)) return;
    const focused=root.contains(document.activeElement)?document.activeElement:null;
    [accounts,exports,jobs,browserProfiles]=[data[0].accounts,data[1].exports,data[2].jobs,data[3]];
    const available=new Set(exports.filter(ready).map(item=>item.id));
    selected=new Set([...selected].filter(id=>available.has(id)));
    if (creator&&!exports.some(item=>(item.creator||'—')===creator)) creator='';
    if (queueAccount&&![...jobs,...accounts].some(item=>item.connection_id===queueAccount)) queueAccount='';
    lastData=key;
    redraw();
    completedLogin();
    if(focused?.dataset) {
      const prior=Array.from(root.querySelectorAll('button, input, select, a[href]')).find(node=>
        node.tagName===focused.tagName && JSON.stringify(node.dataset)===JSON.stringify(focused.dataset) &&
        node.getAttribute('href')===focused.getAttribute('href') && node.name===focused.name);
      prior?.focus({preventScroll:true});
    }
  }

  async function open(initialExport='') {
    clearInterval(timer);
    root.innerHTML=`<div class="page-inner" data-publish-view><header class="page-title"><h1>Публикации</h1>
      ${actionButton('Обновить','reload',{glyph:'clock'})}</header><p class="hint">Загружаем аккаунты и очередь…</p></div>`;
    bindIcons(root);
    await refresh(true);
    const missing=accounts.filter(row=>row.connected&&!row.stats_at&&!row.stats_error);
    if(missing.length) void refreshMetrics(missing).catch(error=>toast(error.message,true));
    refreshBrowserStats();
    timer=setInterval(()=>{
      if (root.hidden || !root.querySelector('[data-publish-view]')) return clearInterval(timer);
      refreshLogin().catch(()=>{});
      if(!document.hidden) refreshBrowserStats();
    },4000);
    if(accounts.some(row=>row.zernio_configured)) void syncZernio().then(()=>refresh()).catch(()=>{});
    if(initialExport&&root.querySelector('[data-publish-view]')&&!root.hidden) {
      const item=exports.find(item=>item.id===initialExport&&ready(item));
      if(item) openPost([item],false,true);
      else toast('Готовый MP4 не найден.',true);
    }
  }

  function refreshBrowserStats() {
    if(Date.now()<nextBrowserRefresh||!browserProfiles.some(profile=>profile.handle)) return;
    nextBrowserRefresh=Date.now()+5*60*1000;
    void window.sdvigDesktop.tiktokBrowser('refresh-profiles').then(()=>refresh()).catch(()=>{});
  }

  const phaseRow = (days=7,posts=1) => {
    const key=++phaseSequence;
    return `<div class="form-row spaced publish-phase" data-publish-phase="${key}">
    ${field('Дней','days','number',`min="1" max="365" required value="${days}"`)}
    ${field('Роликов в день','posts','number',`min="1" max="48" required value="${posts}"`)}
    ${actionButton('Убрать','remove-phase',{css:'subtle',glyph:'x',data:{phase:key}})}</div>`;
  };

  function planner() {
    const today=new Date();
    const tomorrow=new Date(today.getFullYear(),today.getMonth(),today.getDate()+1);
    return `<fieldset class="publish-settings"><legend>Расписание</legend>
      <div class="form-row">${field('Начало','start_date','date',`required value="${localDay(tomorrow)}" min="${localDay(today)}"`)}
      ${field('Часовой пояс','timezone','text',`required value="${esc(zone)}" list="publish-zones"`)}
      <datalist id="publish-zones">${[...new Set([zone,'America/Montevideo','Europe/Moscow','Europe/Berlin','America/New_York','UTC'])]
        .map(name=>option(name,name)).join('')}</datalist></div>
      <div class="form-row">${field('Окно с','window_start','time','required value="09:00"')}
        ${field('Окно до','window_end','time','required value="19:00"')}</div>
      ${field('Минимальный интервал, мин.','min_interval_minutes','number','required min="0" max="1440" value="90"')}
      <p class="hint">Время выбирается внутри окна. Ролики займут слоты в порядке списка.</p>
      <div data-publish-phases>${phaseRow(formFiles.length,1)}</div>
      <div class="inline-buttons">${actionButton('Добавить этап','add-phase',{css:'subtle',glyph:'plus'})}
        ${actionButton('Показать расписание','preview',{glyph:'calendar'})}</div>
      <div data-publish-preview aria-live="polite"></div></fieldset>`;
  }

  const clipPreview = (item,batch) => {
    const player=`<video class="publish-player" controls playsinline preload="${batch?'none':'metadata'}"
      src="${renderPath(item,'short.mp4')}" aria-label="${esc(item.name)}"></video>`;
    return batch?`<details><summary>${esc(item.name)}</summary>${player}</details>`:player;
  };

  function openInstagramWeb(item) {
    modal('Публикация через Instagram',`<div class="publish-form">
      <strong>${esc(item.name)}</strong>
      ${clipPreview(item,false)}
      <label class="control">Подпись<textarea id="publish-web-caption" rows="3" maxlength="2200">${esc(webCaption(item,'instagram-web'))}</textarea></label>
      <div class="inline-buttons">
        ${actionButton('Скопировать подпись','copy-web-caption',{css:'subtle'})}
        ${actionButton('Показать MP4','reveal-publish-export',{css:'subtle',data:{id:item.id}})}
      </div>
      <p class="hint">В Instagram выберите «Создать», добавьте этот MP4 и вставьте подпись. Для публикации по времени откройте календарь Meta Business Suite.</p>
      <div class="dialog-actions">
        <a class="button subtle" href="${metaBusiness}" target="_blank" rel="noopener noreferrer">Meta Business Suite</a>
        <a class="button primary" href="${instagramWeb}" target="_blank" rel="noopener noreferrer">Открыть Instagram</a>
      </div></div>`);
  }

  async function openTikTokProfiles() {
    const [profiles,browser]=await Promise.all([
      window.sdvigDesktop.tiktokBrowser('list'),window.sdvigDesktop.tiktokBrowser('get-browser'),
    ]);
    const rows=profiles.map(profile=>`<tr><td><strong>${esc(profile.name)}</strong></td>
      <td><div class="inline-buttons">
        ${actionButton('Открыть TikTok','tiktok-browser-open',{css:'subtle',data:{id:profile.id}})}
        ${actionButton('Переименовать','tiktok-browser-rename',{css:'subtle',data:{id:profile.id}})}
      </div></td></tr>`).join('');
    modal('Профили TikTok без подписки',`<div class="publish-form">
      ${choose('Браузер для профилей и загрузки','tiktok_profile_browser',
        option('Chromium / Chrome / Edge','chromium',browser==='chromium')+
        option('Firefox','firefox',browser==='firefox'))}
      <p>У каждого аккаунта своё окно и сохранённый вход. При первом открытии профиля в другом браузере войдите заново.</p>
      <div class="inline-buttons">${actionButton('Добавить профиль','tiktok-browser-create',{css:'primary'})}
        ${profiles.length<10?actionButton('Подготовить 10 профилей','tiktok-browser-ten',{css:'subtle'}):''}</div>
      ${rows?`<table><thead><tr><th scope="col">Профиль</th><th scope="col">Действия</th></tr></thead><tbody>${rows}</tbody></table>`:''}
      <div class="dialog-actions">${button('Закрыть','close','subtle')}</div></div>`);
  }

  async function openTikTokExport(item) {
    const profiles=await window.sdvigDesktop.tiktokBrowser('list');
    if(!profiles.length) return openTikTokProfiles();
    const browserPlan=createCaptionPlan(factPool());
    const initialCaption=template.mode!=='manual'?factCaption(browserPlan(item.id,profiles[0].id)):webCaption(item,'tiktok-web');
    modal('Загрузка в TikTok Studio',`<div class="publish-form">
      <strong>${esc(item.name)}</strong>
      ${choose('Профиль TikTok','tiktok_browser_profile',
        profiles.map(row=>option(row.handle?`@${row.handle} · ${row.name}`:row.name,row.id)).join(''),'id="tiktok-browser-export-profile"')}
      <label class="control">Подпись<textarea id="publish-web-caption" rows="3" maxlength="2200">${esc(initialCaption)}</textarea></label>
      <div class="inline-buttons">
        ${actionButton('Скопировать подпись','copy-web-caption',{css:'subtle'})}
        ${actionButton('Показать MP4','reveal-publish-export',{css:'subtle',data:{id:item.id}})}
      </div>
      <p class="hint">В окне TikTok выберите этот MP4, вставьте подпись и нажмите «Запланировать» или «Опубликовать».</p>
      <div class="dialog-actions">${button('Закрыть','close','subtle')}
        ${actionButton('Открыть загрузку и скопировать путь','tiktok-browser-upload',{css:'primary',data:{id:item.id}})}
      </div></div>`);
    const profileSelect=document.getElementById('tiktok-browser-export-profile');
    const caption=document.getElementById('publish-web-caption');
    const overrides=new Map();
    let previousProfile=profileSelect.value;
    profileSelect.addEventListener('change',()=>{
      if(template.mode==='manual') return;
      overrides.set(previousProfile,caption.value);
      previousProfile=profileSelect.value;
      caption.value=overrides.get(previousProfile)??factCaption(browserPlan(item.id,previousProfile));
    });
  }

  const chosenAccounts = form => Array.from(form.querySelectorAll('[data-post-account]:checked'),node=>
    accounts.find(row=>row.connected&&!row.reauth_required&&row.connection_id===node.value)).filter(Boolean);
  const targetsFor = (form,item) => chosenAccounts(form).filter(row=>
    !(formMode==='batch'&&row.platform==='youtube'&&form.elements.skip_profane.checked&&item.profane));
  const includedFiles = form => formFiles.filter(item=>targetsFor(form,item).length);
  const settingKey = row => row.platform==='tiktok'&&row.mode==='direct'?'direct-'+row.connection_id:row.platform;
  const settingsFor = (form,key) => Array.from(form.querySelectorAll('[data-post-settings]')).find(el=>el.dataset.postSettings===key);
  const captionField = (label,max) => template.mode==='manual'?
    `<label class="control">${label}<textarea name="caption" rows="2" maxlength="${max}">${esc(templateCaption())}</textarea></label>`:'';
  const factKey=(item,row)=>item.id+'/'+row.connection_id;
  const supportsCaption=row=>row.platform!=='tiktok'||row.mode==='direct';

  function syncFactCaptions(form) {
    const host=form.querySelector('[data-fact-captions]');
    if(!host) return;
    const current=[...host.querySelectorAll('[data-fact-key]')];
    const pairs=formFiles.flatMap(item=>targetsFor(form,item).filter(supportsCaption).map(row=>({item,row,key:factKey(item,row)})));
    if(current.length===pairs.length&&pairs.every(({key},index)=>key===current[index].dataset.factKey)) return;
    for(const input of current) editedFacts.set(input.dataset.factKey,input.value);
    host.hidden=!pairs.length;
    const group=new Map();
    for(const {item,row,key} of pairs) {
      const fact=pickFact(item.id,row.connection_id);
      const label=platforms[row.platform]+' · '+row.label;
      const field=`<label class="control">${esc(label)}
        <textarea rows="5" data-fact-key="${esc(key)}" maxlength="2200">${esc(editedFacts.get(key)??factCaption(fact))}</textarea></label>`;
      if(!group.has(item)) group.set(item,[]);
      group.get(item).push(field);
    }
    host.innerHTML='<legend>Подписи и хештеги</legend>'+[...group].map(([item,fields])=>
      formFiles.length===1?fields.join(''):
        `<details><summary>${esc(item.name)}</summary>${fields.join('')}</details>`).join('');
  }

  function postGroups() {
    const grouped=new Map();
    for(const row of accounts.filter(row=>row.connected&&!row.reauth_required)) {
      const key=row.platform+'/'+(row.provider_id||row.connection_id);
      if(!grouped.has(key)) grouped.set(key,[]);
      grouped.get(key).push(row);
    }
    return [...grouped.values()];
  }
  function targetList(groups,favorite,selectAll) {
    const choices=groups.map(rows=>{
      const saved=rows.find(row=>row.connection_id===favorite);
      const current=saved||rows.find(row=>row.platform==='youtube'&&row.source!=='zernio')||
        rows.find(row=>row.mode==='direct')||rows[0];
      const mode=rows.length>1?choose('Способ отправки','delivery_mode',rows.map(row=>
        option(row.source==='zernio'?'Через Zernio':row.platform==='youtube'?'Через Google':
          row.mode==='direct'?'Прямая публикация':'Черновик',row.connection_id,current===row)).join(''),'data-delivery-mode'):'';
      const detail=current.platform==='tiktok'&&!mode?(current.mode==='direct'?' · Прямая публикация':' · Черновик'):'';
      return `<div data-target-row><label class="target-choice"><input type="checkbox" data-post-account value="${esc(current.connection_id)}"
        ${selectAll||saved||groups.length===1?'checked':''}><span>${esc(current.label)}<small>${platforms[current.platform]}${detail}</small></span></label>${mode}</div>`;
    }).join('');
    return `<fieldset class="publish-targets"><legend>Куда отправить</legend><label class="target-choice target-all">
      <input type="checkbox" data-all-accounts><span>На все аккаунты</span></label>${choices}
      <span class="hint" data-target-count role="status"></span></fieldset>`;
  }

  function updateSend(form) {
    const checks=[...form.querySelectorAll('[data-post-account]')];
    const chosen=checks.filter(node=>node.checked).length, master=form.querySelector('[data-all-accounts]');
    master.checked=chosen===checks.length&&chosen>0;
    master.indeterminate=chosen>0&&chosen<checks.length;
    form.querySelector('[data-target-count]').textContent=`Выбрано аккаунтов: ${chosen} из ${checks.length}`;
    const blocked=Array.from(form.querySelectorAll('[data-post-settings]')).some(node=>!node.hidden&&node.dataset.unavailable);
    form.querySelector('button[type=submit]').disabled=busy||!includedFiles(form).length||blocked;
  }
  function youtubeSettings() {
    const single=formMode!=='batch';
    return (single?field('Название','title','text',`maxlength="100" required value="${esc(formFiles[0].name.slice(0,100))}"`):
      '<p class="hint">Заголовки берутся из названий экспортов.</p>')+
      captionField('Описание',5000)+choose('Видимость','privacy',
        ['public','unlisted','private'].map(value=>option(privacy[value],value,value==='public')).join(''))+
      checkbox('paid_product_placement','В ролике есть реклама или продакт-плейсмент')+
      checkbox('made_for_kids','Видео предназначено для детей')+checkbox('contains_synthetic_media','Видео содержит реалистичный синтетический контент');
  }
  function directSettings(profile) {
    return `<p class="hint">${esc(profile.creator_nickname)} · До ${esc(profile.max_video_post_duration_sec)} с</p>`+
      captionField('Подпись TikTok',2200)+choose('Кто видит видео','privacy',
        option('Выберите видимость','')+profile.privacy_level_options.map(value=>option(privacy[value]||value,value)).join(''),'required')+
      checkbox('allow_comment','Разрешить комментарии',profile.comment_disabled)+checkbox('allow_duet','Разрешить дуэты',profile.duet_disabled)+
      checkbox('allow_stitch','Разрешить сшивание',profile.stitch_disabled)+checkbox('is_aigc','Отметить контент, созданный ИИ')+
      checkbox('commercial','Рекламный контент')+
      `<div data-publish-commercial hidden>${checkbox('brand_organic','Мой бренд')}${checkbox('brand_content','Партнёрский бренд')}</div>
      <p class="hint">Отправляя видео, вы соглашаетесь с <a href="${musicPolicy}" target="_blank" rel="noopener noreferrer">условиями использования музыки</a><span data-brand-policy hidden> и
      <a href="${brandPolicy}" target="_blank" rel="noopener noreferrer">правилами брендированного контента</a></span>.</p>`;
  }
  async function loadDirect(form,box,account) {
    box.dataset.unavailable='loading';
    const content=box.querySelector('[data-options]');
    content.textContent='Запрашиваем доступные настройки TikTok…';
    try {
      const result=await api(`${apiBase}/accounts/tiktok/options?connection_id=${encodeURIComponent(account.connection_id)}`);
      content.innerHTML=directSettings(result);
      delete box.dataset.unavailable;
    } catch(error) {
      box.dataset.unavailable='error';
      content.innerHTML=`<p role="status">${esc(error.message)}</p>`+actionButton('Повторить','retry-tiktok',{data:{id:account.connection_id}});
    }
    if (form.isConnected) updateSend(form);
  }
  function syncTargets(form) {
    const recipients=chosenAccounts(form), active=new Set(recipients.map(settingKey));
    const fields=form.querySelector('[data-publish-platform]');
    for(const row of recipients) {
      const key=settingKey(row);
      let box=settingsFor(form,key);
      if(box) continue;
      box=document.createElement('fieldset');
      box.className='publish-settings';
      box.dataset.postSettings=key;
      const direct=row.platform==='tiktok'&&row.mode==='direct';
      const title=platforms[row.platform]+(direct?' · '+row.label:'');
      let html='';
      if(row.platform==='youtube') html=youtubeSettings();
      else if(row.platform==='instagram') html=captionField('Подпись Reels',2200)+`<div data-public-urls>
        <p class="hint">Для Instagram Login нужна доступная Meta ссылка на каждый готовый MP4.</p>
        ${formFiles.map(item=>field(esc(item.name),'video_url','url',`data-url-file="${esc(item.id)}" placeholder="https://…" pattern="https://.+" required`)).join('')}</div>`;
      else html=direct?'<div data-options></div>':'<p class="hint">Откройте входящие в TikTok, чтобы подтвердить публикацию каждого черновика.</p>';
      box.innerHTML=`<legend>${esc(title)}</legend>${html}`;
      fields.append(box);
      if(direct) void loadDirect(form,box,row);
    }
    for(const box of fields.children) box.hidden=box.disabled=!active.has(box.dataset.postSettings);
    const urlFields=fields.querySelector('[data-public-urls]');
    if(urlFields) {
      urlFields.hidden=!recipients.some(row=>row.platform==='instagram'&&row.requires_public_url);
      for(const input of urlFields.querySelectorAll('input')) input.disabled=urlFields.hidden;
    }
    const previews=form.querySelector('[data-tiktok-previews]');
    previews.hidden=!recipients.some(row=>row.platform==='tiktok'&&row.mode==='direct');
    for(const input of previews.querySelectorAll('input')) input.disabled=previews.hidden;
    const chosen=chosenAccounts(form);
    const remember=form.elements.remember_creator;
    if(remember) {
      remember.parentElement.hidden=chosen.length!==1;
      remember.checked=chosen.length===1&&favorites.get(sharedCreator())===chosen[0].connection_id;
    }
    const skip=form.querySelector('[name=skip_profane]');
    if(skip) skip.parentElement.hidden=!active.has('youtube');
    syncFactCaptions(form);
    updateSend(form);
  }

  function openPost(items,batch=false,selectAll=false) {
    const groups=postGroups();
    if(!groups.length) {
      modal('Подключите аккаунт',`<p>Выберите платформу для публикации.</p><div class="inline-buttons">
        ${Object.keys(platforms).map(p=>p!=='youtube'?zernioLogin(p,accounts.find(row=>row.platform===p)):
          actionButton(platforms[p],'youtube-connect',{css:'primary'})).join('')}
        ${!batch&&window.sdvigDesktop?.revealExport?actionButton('Через сайт Instagram','instagram-web',{css:'subtle',data:{id:items[0].id}}):''}
        ${!batch&&window.sdvigDesktop?.tiktokBrowser?actionButton('Через TikTok Studio','tiktok-browser-export',{css:'subtle',data:{id:items[0].id}}):''}</div>`);
      return;
    }
    formFiles=items; formMode=batch?'batch':'single'; submission=null;coverCapture=null;preview=null; previewVersion++;
    pickFact=createCaptionPlan(factPool());
    editedFacts=new Map();
    const creatorName=sharedCreator();
    modal(batch?'Пакетное расписание':'Отправить видео',`<form id="publish-form" class="publish-form">
      ${batch?`<details class="publish-preview"><summary>Выбранные видео · ${items.length}</summary>${items.map(item=>clipPreview(item,true)).join('')}</details>`:
        `<strong>${esc(items[0].name)}</strong>${clipPreview(items[0],false)}`}
      ${targetList(groups,favorites.get(creatorName),selectAll)}
      ${browserProfiles.length?`<p class="hint">Профили TikTok из браузера открываются через «Через TikTok Studio» у готового MP4.</p>`:''}
      ${batch?'<label class="check-label"><input type="checkbox" name="skip_profane" checked>Пропускать на YouTube видео с отмеченной ненормативной лексикой</label>':''}
      <div class="target-fields" data-publish-platform></div>
      ${template.mode!=='manual'?'<fieldset class="publish-settings" data-fact-captions hidden></fieldset>':''}
      <label class="check-label"><input name="cover_midpoint" type="checkbox" checked>Кадр из середины для обложки ${batch?'TikTok и Reels':'YouTube, TikTok и Reels'}</label>
      ${items.some(item=>item.has_banner)?'<p class="hint">В экспорте есть рекламный баннер. Проверьте настройки раскрытия рекламы перед отправкой.</p>':''}
      ${batch?planner():field('Время отправки (оставьте пустым, чтобы отправить сейчас)','scheduled_at','datetime-local')}
      ${creatorName?checkbox('remember_creator',`Запомнить аккаунт для автора «${esc(creatorName)}»`):''}
      <div data-tiktok-previews hidden>${items.map(item=>`<label class="check-label">
        <input type="checkbox" data-confirm-clip="${esc(item.id)}" required disabled>
        Проверил(а) предпросмотр для TikTok · ${esc(item.name)}</label>`).join('')}</div>
      <label class="check-label"><input type="checkbox" name="consent" required>Подтверждаю отправку выбранных видео на отмеченные аккаунты.</label>
      <div class="dialog-actions">${button('Отмена','close','subtle')}<button class="button primary" type="submit">${batch?'Запланировать':'Отправить'}</button></div></form>`);
    syncTargets(document.getElementById('publish-form'));
  }

  function clearPreview(form) {
    preview=null;
    previewVersion++;
    const result=form.querySelector('[data-publish-preview]');
    if (result) result.textContent='';
  }

  async function showPreview(form) {
    const plannedFiles=includedFiles(form);
    const target=form.querySelector('[data-publish-preview]');
    if (!plannedFiles.length) {
      target.textContent='Добавьте видео в расписание или измените фильтр отметки «Мат».';
      return null;
    }
    const phases=Array.from(form.querySelectorAll('[data-publish-phase]'),row=>({
      days:Number(row.querySelector('[name="days"]').value),
      posts_per_day:Number(row.querySelector('[name="posts"]').value),
    }));
    const fields=new FormData(form);
    const request={
      start_date:fields.get('start_date'),timezone:String(fields.get('timezone')||'').trim(),
      window_start:fields.get('window_start'),window_end:fields.get('window_end'),
      min_interval_minutes:Number(fields.get('min_interval_minutes')),phases,
    };
    const version=++previewVersion;
    target.textContent='Подбираем время…';
    preview=null;
    try {
      const result=await api(`${apiBase}/schedule/preview`,request);
      if (version!==previewVersion||!form.isConnected) return null;
      const slots=result.slots.filter(slot=>new Date(slot.scheduled_at).getTime()>=Date.now()-15000);
      if (slots.length<plannedFiles.length) {
        throw new Error(`В будущем доступно ${slots.length} слотов для ${plannedFiles.length} видео. Измените окно, число дней или интервалы.`);
      }
      preview=slots.slice(0,plannedFiles.length);
      target.innerHTML=`<table class="spaced"><thead><tr><th scope="col">Видео</th><th scope="col">Дата и время</th></tr></thead><tbody>
        ${preview.map((slot,index)=>`<tr><td>${esc(plannedFiles[index].name)}</td>
          <td><time datetime="${esc(slot.scheduled_at)}">${esc(slot.date)} ${esc(slot.time)}</time></td></tr>`).join('')}</tbody></table>
        <p class="hint spaced">Часовой пояс ${esc(result.timezone)}.</p>`;
      return preview;
    } catch(error) {
      if (version===previewVersion&&form.isConnected) target.textContent=error.message;
      return null;
    }
  }

  function makeJob(form,row,item,time,captions) {
    const box=settingsFor(form,settingKey(row));
    const value=name=>box.querySelector(`[name="${name}"]`)?.value.trim()||'';
    const yes=name=>Boolean(box.querySelector(`[name="${name}"]`)?.checked);
    const job={file_id:item.id,platform:row.platform,connection_id:row.connection_id,consent:true,
      scheduled_at:time,title:value('title')||item.name.slice(0,100),caption:captions.get(factKey(item,row))??value('caption'),privacy:value('privacy')};
    if(row.platform==='instagram'||row.platform==='tiktok'&&row.mode==='direct') {
      job.cover_midpoint=form.elements.cover_midpoint.checked;
    }
    if(row.platform==='youtube') Object.assign(job,{made_for_kids:yes('made_for_kids'),contains_synthetic_media:yes('contains_synthetic_media'),
      paid_product_placement:row.source!=='zernio'&&yes('paid_product_placement')});
    if(row.platform==='instagram'&&row.requires_public_url) job.video_url=Array.from(box.querySelectorAll('[data-url-file]')).find(el=>el.dataset.urlFile===item.id).value.trim();
    if(row.platform==='tiktok'&&row.mode==='direct') {
      for(const flag of ['allow_comment','allow_duet','allow_stitch','is_aigc']) job[flag]=yes(flag);
      job.brand_organic=yes('commercial')&&yes('brand_organic');
      job.brand_content=yes('commercial')&&yes('brand_content');
      if(yes('commercial')&&!job.brand_content&&!job.brand_organic) throw new Error('Выберите тип рекламы в настройках TikTok для '+row.label+'.');
      job.content_preview_confirmed=Array.from(form.querySelectorAll('[data-confirm-clip]'))
        .some(input=>input.dataset.confirmClip===item.id&&input.checked);
    }
    return job;
  }

  async function refreshMetrics(rows) {
    const failures=[];
    await Promise.all(rows.filter(row=>row.connected&&!row.reauth_required&&!fetchingStats.has(row.connection_id)).map(async row=>{
      fetchingStats.add(row.connection_id);
      try {await api(`${apiBase}/accounts/${row.platform}/stats`,{connection_id:row.connection_id});}
      catch(error){failures.push(row.label+' — '+error.message);}
      finally{fetchingStats.delete(row.connection_id);}
    }));
    await refresh(true);
    if(failures.length) toast(failures.join(' · '),true);
  }

  async function action(action,dataset) {
    if(action==='caption-template') {
      return modal('Описание и хештеги',`<form id="publish-caption-template" class="publish-form">
        ${choose('Подписи для новых публикаций','mode',option(`Случайные факты · ${captionFacts.length}`,'facts',template.mode==='facts')+
          option('Случайные факты о кино','cinema',template.mode==='cinema')+
          option('Мой общий шаблон','manual',template.mode==='manual'))}
        <p class="hint">Студия подбирает факт для каждого ролика и аккаунта. Подпись можно изменить перед отправкой.</p>
        <fieldset data-manual-caption-template ${template.mode==='manual'?'':'hidden'}>
          <label class="control">Общее описание<textarea name="description" rows="5" maxlength="2200">${esc(template.description)}</textarea></label>
          ${field('Хештеги','hashtags','text',`maxlength="2200" value="${esc(template.hashtags)}"`)}
        </fieldset>
        <div class="dialog-actions">${button('Отмена','close','subtle')}
          <button class="button primary" type="submit">Сохранить шаблон</button></div></form>`);
    }
    if(action==='tiktok-browser-profiles') return openTikTokProfiles();
    if(action==='tiktok-browser-create'||action==='tiktok-browser-ten') {
      await window.sdvigDesktop.tiktokBrowser('create',action==='tiktok-browser-ten');
      await refresh();
      return openTikTokProfiles();
    }
    if(action==='tiktok-browser-open') return window.sdvigDesktop.tiktokBrowser('open',dataset.id,'studio');
    if(action==='tiktok-browser-refresh') {
      await window.sdvigDesktop.tiktokBrowser('refresh-profile',dataset.id);
      await refresh();
      return;
    }
    if(action==='tiktok-browser-handle') {
      const profile=browserProfiles.find(row=>row.id===dataset.id);
      if(!profile) throw new Error('Профиль TikTok не найден.');
      return modal('Аккаунт '+profile.name,`<form id="publish-tiktok-handle" data-id="${esc(profile.id)}" class="publish-form">
        ${field('@ник или ссылка на профиль','handle','text',`required maxlength="300" value="${esc(profile.handle?'@'+profile.handle:'')}"`)}
        <div class="dialog-actions">${button('Отмена','close','subtle')}
        <button type="submit" class="button primary">Сохранить и обновить</button></div></form>`);
    }
    if(action==='tiktok-browser-rename') {
      const profiles=await window.sdvigDesktop.tiktokBrowser('list');
      const profile=profiles.find(row=>row.id===dataset.id);
      if(!profile) throw new Error('Профиль TikTok не найден.');
      return modal('Переименовать профиль TikTok',`<form id="publish-tiktok-profile" data-id="${esc(profile.id)}" class="publish-form">
        ${field('Имя профиля','profile_name','text',`required maxlength="80" value="${esc(profile.name)}"`)}
        <div class="dialog-actions">${actionButton('Назад','tiktok-browser-profiles',{css:'subtle'})}
        <button type="submit" class="button primary">Сохранить</button></div></form>`);
    }
    if(action==='tiktok-browser-upload') {
      const profileId=document.getElementById('tiktok-browser-export-profile')?.value;
      if(!profileId) throw new Error('Выберите профиль TikTok.');
      await window.sdvigDesktop.copyExportPath(dataset.id);
      await window.sdvigDesktop.tiktokBrowser('open',profileId,'upload');
      toast('Путь к MP4 скопирован');
      return;
    }
    if (action==='youtube-connect') {
      const account=accounts.find(row=>row.platform==='youtube')||{};
      return modal('Добавить канал YouTube',`<div class="publish-form">
        <p>Для канала на текущем Google-аккаунте используйте прямой вход. Для другого Google-аккаунта выберите Zernio.</p>
        <div class="dialog-actions">${account.oauth_configured?signInLink('youtube'):
          actionButton('Настроить Google','setup',{css:'subtle',data:{platform:'youtube'}})}
        ${zernioLogin('youtube',account,false,'Другой Google-аккаунт через Zernio')}</div></div>`);
    }
    if (action==='zernio-setup') {
      return modal('Подключение через Zernio',zernioDialog(dataset.platform,accounts.some(row=>row.zernio_configured)));
    }
    if (action==='zernio-login') {
      const platform=dataset.platform;
      return modal('Добавить аккаунт '+platforms[platform],`<div class="publish-form">
        <p>В браузере выбери нужный аккаунт. Если открывается уже подключённый профиль, переключись на другой перед подтверждением.</p>
        <p class="hint">Первые два подключения Zernio бесплатны. За дополнительные аккаунты Zernio берёт плату по
        <a href="${zernioPricing}" target="_blank" rel="noopener noreferrer">тарифу</a>.</p>
        <div class="dialog-actions">${button('Отмена','close','subtle')}
        ${actionButton('Продолжить через Zernio','zernio-open',{css:'primary',data:{platform}})}</div></div>`);
    }
    if (action==='zernio-open') {
      const platform=dataset.platform;
      const before=new Map(accounts.filter(row=>row.platform===platform&&row.source==='zernio').map(row=>[row.connection_id,row]));
      const {url}=await api(`${apiBase}/zernio/authorize/${platform}`,{});
      awaitedLogin={platform,before,source:'zernio',until:Date.now()+240000};
      modal('Вход в '+platforms[platform],`<div data-wait-for-login="${platform}">
        <p>Войдите в нужный аккаунт и разрешите доступ в браузере. Студия обновит список после входа.</p>
        <div class="dialog-actions">${actionButton('Сверить аккаунты','zernio-sync',{css:'subtle'})}
        ${button('Закрыть','close','subtle')}</div></div>`);
      if(window.sdvigDesktop?.openPublishingLogin) await window.sdvigDesktop.openPublishingLogin(url);
      else window.open(url,'_blank','noopener,noreferrer');
      return;
    }
    if (action==='zernio-sync') {
      await syncZernio();
      return refresh(true);
    }
    if(['instagram-web','reveal-publish-export','tiktok-browser-export'].includes(action)) {
      const item=exports.find(item=>item.id===dataset.id&&ready(item));
      if(!item) throw new Error('Готовый MP4 не найден.');
      if(action==='instagram-web') return openInstagramWeb(item);
      if(action==='tiktok-browser-export') return openTikTokExport(item);
      return window.sdvigDesktop.revealExport(item.id);
    }
    if(action==='copy-web-caption') {
      const caption=document.getElementById('publish-web-caption')?.value;
      if(caption===undefined) return;
      await window.sdvigDesktop.copyCaption(caption);
      toast('Подпись скопирована');
      return;
    }
    if(action==='save-return-page') {
      if(await window.sdvigDesktop?.saveReturnPage?.()) toast('Страница возврата сохранена');
      return;
    }
    if(action==='reload') {
      try {
        if(accounts.some(row=>row.zernio_configured)) await syncZernio();
      } finally {
        await refresh(true);
        await refreshMetrics(accounts.filter(row=>row.source!=='zernio'));
      }
      return;
    }
    if(action==='refresh-account') return refreshMetrics(accounts.filter(row=>row.connection_id===dataset.id));
    if(action==='setup'&&Object.hasOwn(platforms,dataset.platform)) {
      return modal('Подключение '+platforms[dataset.platform],setupDialog(dataset.platform,accounts.find(row=>row.platform===dataset.platform)||{}));
    }
    if(action==='reconnect') {
      const row=accounts.find(row=>row.connection_id===dataset.id);
      if(!row)return;
      const wrongMode=row.platform==='tiktok'&&row.mode!==row.config_mode||
        row.platform==='instagram'&&row.requires_public_url!==(row.instagram_login!=='facebook');
      if(wrongMode||!row.oauth_configured) {
        const config=accounts.find(other=>other.platform===row.platform)||row;
        modal('Настройки '+platforms[row.platform],setupDialog(row.platform,config));
        const form=document.getElementById('publish-setup');
        if(row.platform==='tiktok'&&!form.elements.mode.disabled) form.elements.mode.value=row.mode;
        if(row.platform==='instagram'&&!form.elements.instagram_login.disabled) {
          form.elements.instagram_login.value=row.requires_public_url?'instagram':'facebook';
          await change(form.elements.instagram_login);
        }
      } else modal('Войти снова',`<p>Выберите в браузере аккаунт ${esc(row.label)}.</p><div class="dialog-actions">${signInLink(row.platform)}</div>`);
      return;
    }
    if(action==='callback'&&Object.hasOwn(platforms,dataset.platform)) {
      return modal('Завершить вход в '+platforms[dataset.platform],`<form id="publish-callback" class="publish-form" data-platform="${dataset.platform}">
        <p>После входа скопируйте из браузера полный адрес страницы возврата и вставьте сюда.</p>
        ${field('Адрес страницы возврата','url','url','required autocomplete="off" spellcheck="false"')}
        <button class="button primary" type="submit">Подключить аккаунт</button></form>`);
    }
    if(action==='retry-tiktok') {
      const form=document.getElementById('publish-form'), account=accounts.find(row=>row.connection_id===dataset.id);
      if(form&&account) return loadDirect(form,settingsFor(form,settingKey(account)),account);
      return;
    }
    if (action==='single') {
      const item=exports.find(item=>item.id===dataset.id&&ready(item));
      if (item) return openPost([item]);
    } else if (action==='batch') {
      const items=filteredExports().filter(item=>ready(item)&&selected.has(item.id));
      if (items.length) return openPost(items,true);
    } else if (action==='connect-token') {
      await api(`${apiBase}/accounts/instagram/connect-token`,{});
      toast('Аккаунт Instagram подключён');
      return refresh(true);
    } else if (action==='disconnect') {
      const match=accounts.find(account=>account.connection_id===dataset.id&&account.platform===dataset.platform);
      if (!match) return;
      modal('Отключить аккаунт',`<p class="hint">Отключить ${esc(match.label)} от студии?
        Запланированные отправки на этот аккаунт не выполнятся.</p><div class="dialog-actions">${button('Отмена','close','subtle')}
        ${actionButton('Отключить','confirm-disconnect',{data:{id:match.connection_id,platform:match.platform}})}</div>`);
    } else if (action==='confirm-disconnect') {
      if (!Object.hasOwn(platforms,dataset.platform)) return;
      await api(`${apiBase}/accounts/${dataset.platform}/disconnect`,{connection_id:dataset.id});
      close();
      toast('Аккаунт отключён');
      return refresh(true);
    } else if (action==='cancel') {
      await api(`${apiBase}/jobs/${encodeURIComponent(dataset.id)}/cancel`,{});
      toast('Отправка отменена');
      return refresh(true);
    } else {
      const form=document.getElementById('publish-form');
      if (!form) return;
      if (action==='add-phase') {
        const list=form.querySelector('[data-publish-phases]');
        if (list.children.length>=20) return toast('Можно добавить до 20 этапов.',true);
        list.insertAdjacentHTML('beforeend',phaseRow());
        bindIcons(list);
        clearPreview(form);
      } else if (action==='remove-phase') {
        const list=form.querySelector('[data-publish-phases]');
        if (list.children.length===1) return toast('Оставьте хотя бы один этап.',true);
        Array.from(list.children).find(node=>node.dataset.publishPhase===dataset.phase)?.remove();
        clearPreview(form);
      } else if (action==='preview') return showPreview(form);
    }
  }

  async function change(target) {
    if(target.name==='mode'&&target.form?.id==='publish-caption-template') {
      target.form.querySelector('[data-manual-caption-template]').hidden=target.value!=='manual';
      return;
    }
    if(target.name==='tiktok_profile_browser') {
      target.disabled=true;
      try {
        await window.sdvigDesktop.tiktokBrowser('set-browser',target.value);
        for(const item of target.options) item.defaultSelected=item.selected;
      } catch(error) {
        target.value=Array.from(target.options).find(item=>item.defaultSelected)?.value||'chromium';
        throw error;
      } finally {
        target.disabled=false;
      }
      return;
    }
    if(target.name==='instagram_login'&&target.form?.id==='publish-setup') {
      const form=target.form, facebook=target.value==='facebook';
      const saved=accounts.find(row=>row.platform==='instagram')||{};
      const same=(saved.instagram_login||'instagram')===target.value;
      form.querySelector('[data-fb-config]').hidden=!facebook;
      form.querySelector('[data-setup-guide]').textContent=facebook?'Свяжите профессиональный аккаунт Instagram со страницей Facebook. В настройках Facebook Login for Business зарегистрируйте адрес возврата и введите данные приложения Meta.':'В настройках Instagram API with Instagram Login зарегистрируйте HTTPS-адрес возврата и скопируйте Instagram App ID и Instagram App Secret.';
      for(const [name,label] of [['client_id','App ID'],['client_secret','App Secret']]) {
        const input=form.elements[name];
        input.parentElement.firstChild.textContent=(facebook?'Facebook ':'Instagram ')+label;
        if(!input.disabled) input.value=same&&name==='client_id'?saved.client_id||'':'';
      }
      const secret=form.elements.client_secret;
      secret.required=!same||!saved.secret_set; secret.placeholder=same&&saved.secret_set?'Ключ сохранён':'';
      return;
    }
    if(target.matches('[data-google-client]')) return importGoogleClient(target);
    const name=target.dataset.publishFilter;
    if (name || target.dataset.publishExport) {
      if (name==='creator') creator=target.value;
      if (name==='profanity') profanity=target.value;
      if (name==='queueAccount') queueAccount=target.value;
      if (name==='preferenceCreator') preferenceCreator=target.value;
      if (name==='preferenceAccount') rememberAccount(preferenceCreator,target.value);
      if (name==='all') {
        for (const item of filteredExports().filter(ready)) {
          if (target.checked) selected.add(item.id);
          else selected.delete(item.id);
        }
      }
      if (target.dataset.publishExport) {
        if (target.checked) selected.add(target.dataset.publishExport);
        else selected.delete(target.dataset.publishExport);
      }
      redraw();
      const selector=target.dataset.publishExport?'[data-publish-export]':'[data-publish-filter]';
      const next=Array.from(root.querySelectorAll(selector)).find(node=>
        target.dataset.publishExport?node.dataset.publishExport===target.dataset.publishExport:node.dataset.publishFilter===name);
      next?.focus({preventScroll:true});
      return;
    }
    const form=target.form;
    if (form?.id!=='publish-form') return;
    if(target.matches('[data-all-accounts], [data-post-account], [data-delivery-mode]')||target.name==='skip_profane') {
      if(target.hasAttribute('data-all-accounts')) for(const box of form.querySelectorAll('[data-post-account]')) box.checked=target.checked;
      if(target.hasAttribute('data-delivery-mode')) target.closest('[data-target-row]').querySelector('[data-post-account]').value=target.value;
      form.elements.consent.checked=false;
      clearPreview(form);
      syncTargets(form);
      return;
    }
    const box=target.closest('[data-post-settings]');
    if(box&&['commercial','brand_content','brand_organic'].includes(target.name)) {
      const active=box.querySelector('[name=commercial]').checked;
      box.querySelector('[data-publish-commercial]').hidden=!active;
      box.querySelector('[data-brand-policy]').hidden=!active||!box.querySelector('[name=brand_content]').checked;
      const visibility=box.querySelector('[name=privacy]');
      for(const opt of visibility.options) opt.disabled=Boolean(opt.value&&active&&box.querySelector('[name=brand_content]').checked&&
        !['PUBLIC_TO_EVERYONE','MUTUAL_FOLLOW_FRIENDS'].includes(opt.value));
      if(visibility.selectedOptions[0]?.disabled) visibility.value='';
    }
    if(['start_date','timezone','window_start','window_end','min_interval_minutes','days','posts'].includes(target.name)) clearPreview(form);
  }

  async function submit(event) {
    const form=event.target;
    if(!['publish-form','publish-setup','publish-callback','publish-zernio-setup','publish-tiktok-profile','publish-tiktok-handle','publish-caption-template'].includes(form.id)) return;
    event.preventDefault();
    if(busy||!form.reportValidity()) return;
    busy=true;
    form.querySelector('[data-submit-error]')?.remove();
    const send=form.querySelector('button[type=submit]');
    send.disabled=true;
    try {
      if(form.id==='publish-caption-template') {
        const mode=['manual','cinema'].includes(form.elements.mode.value)?form.elements.mode.value:'facts';
        const description=form.elements.description.value.trim();
        const tags=form.elements.hashtags.value.split(/[\s,]+/u).filter(Boolean).map(tag=>tag.replace(/^#+/,''));
        if(tags.some(tag=>!/^[\p{L}\p{M}\p{N}_]+$/u.test(tag))) {
          throw new Error('В хештегах используйте буквы, цифры и знак подчёркивания.');
        }
        const unique=new Map();
        for(const tag of tags) if(!unique.has(tag.toLowerCase())) unique.set(tag.toLowerCase(),'#'+tag);
        const hashtags=[...unique.values()].join(' ');
        const caption=[description,hashtags].filter(Boolean).join('\n\n');
        if(caption.length>2200||new TextEncoder().encode(caption).length>5000||/[<>]/.test(caption)) {
          throw new Error('Общая подпись должна помещаться в 2200 символов и 5000 байт, без знаков < и >.');
        }
        localStorage.setItem(captionTemplateKey,JSON.stringify({description,hashtags,mode}));
        template={description,hashtags,mode};
        close();
        toast('Шаблон сохранён');
        return;
      }
      if(form.id==='publish-tiktok-handle') {
        await window.sdvigDesktop.tiktokBrowser('set-handle',form.dataset.id,form.elements.handle.value);
        await refresh();
        await window.sdvigDesktop.tiktokBrowser('refresh-profile',form.dataset.id);
        await refresh();
        close();
        return;
      }
      if(form.id==='publish-tiktok-profile') {
        await window.sdvigDesktop.tiktokBrowser('rename',form.dataset.id,form.elements.profile_name.value);
        await refresh();
        return openTikTokProfiles();
      }
      if(form.id==='publish-zernio-setup') {
        await api(`${apiBase}/zernio/config`,{api_key:form.elements.api_key.value.trim()});
        form.elements.api_key.value='';
        await refresh(true);
        const platform=form.dataset.platform;
        modal('Подключение аккаунтов',`<div class="publish-form">
          <p>Ключ сохранён. Выберите площадку и войдите в нужный аккаунт.</p>
          <div class="dialog-actions">${button('Закрыть','close','subtle')}
          ${zernioLogin(platform,{zernio_configured:true})}
          ${zernioLogin(platform==='tiktok'?'instagram':'tiktok',{zernio_configured:true})}</div></div>`);
        return;
      }
      if(form.id==='publish-setup') {
        const platform=form.dataset.platform, fields=Object.fromEntries(new FormData(form));
        if(!fields.client_secret) delete fields.client_secret;
        if(platform==='youtube'&&!fields.redirect_uri) delete fields.redirect_uri;
        if(platform==='tiktok'&&!form.elements.stats_enabled.disabled) fields.stats_enabled=form.elements.stats_enabled.checked;
        await api(`${apiBase}/config/${platform}`,fields);
        if(form.elements.client_secret) form.elements.client_secret.value='';
        await refresh(true);
        modal('Вход в '+platforms[platform],`<p>В браузере выберите аккаунт и подтвердите доступ для студии.</p>
          <div class="dialog-actions">${button('Закрыть','close','subtle')}${signInLink(platform)}</div>`);
        return;
      }
      if(form.id==='publish-callback') {
        await api(`${apiBase}/accounts/${form.dataset.platform}/callback`,{url:form.elements.url.value.trim()});
        form.elements.url.value=''; awaitedLogin=null;
        close(); await refresh(true); toast('Аккаунт подключён'); return;
      }
      const items=includedFiles(form);
      if(!items.length||!form.elements.consent.checked) return;
      if(formMode==='batch'&&!preview) {await showPreview(form); return;}
      const time=formMode==='batch'?'':localSchedule(form.elements.scheduled_at.value);
      const captions=new Map([...form.querySelectorAll('[data-fact-key]')].map(input=>[input.dataset.factKey,input.value.trim()]));
      const outgoing=items.flatMap((item,i)=>targetsFor(form,item).map(row=>makeJob(form,row,item,preview?.[i]?.scheduled_at||time,captions)));
      let missedCover=false;
      if(formMode==='single'&&form.elements.cover_midpoint.checked) {
        const directIds=new Set(chosenAccounts(form).filter(row=>row.platform==='youtube'&&row.source!=='zernio').map(row=>row.connection_id));
        const youtube=outgoing.filter(job=>directIds.has(job.connection_id));
        if(youtube.length) {
          coverCapture||=midpointJpeg(items[0]).catch(()=>null);
          const jpeg=await coverCapture;
          if(!form.isConnected) return;
          if(jpeg) for(const job of youtube) job.cover_jpeg=jpeg;
          else missedCover=true;
        }
      }
      const key=JSON.stringify(outgoing);
      if(!submission||submission.payload!==key) submission={payload:key,id:crypto.randomUUID()};
      const result=await api(`${apiBase}/jobs/batch`,{request_id:submission.id,jobs:outgoing});
      submission=null;
      const chosen=chosenAccounts(form);
      if(chosen.length===1&&form.elements.remember_creator?.checked)rememberAccount(sharedCreator(),chosen[0].connection_id);
      close();
      if(formMode==='batch') for(const item of items) selected.delete(item.id);
      toast(`Добавлено в очередь: ${result.jobs.length}${missedCover?'. Кадр обложки YouTube недоступен.':''}`);
      await refresh(true);
    } catch(error) {
      if(!form.isConnected) throw error;
      const alert=document.createElement('p');
      alert.className='hint';alert.dataset.submitError='';alert.setAttribute('role','alert');
      alert.textContent=error.message;
      send.parentElement.insertAdjacentElement('beforebegin',alert);
      alert.scrollIntoView?.({block:'nearest'});
    } finally {
      busy=false;
      if(form.isConnected) {
        if(form.id==='publish-form') updateSend(form);
        else send.disabled=false;
      }
    }
  }

  return {open,action,change,submit};
}
