import {esc, icon} from './editor.js';

export const platforms={youtube:'YouTube',tiktok:'TikTok',instagram:'Instagram'};
export const apiBase='/api/publish';
export const instagramWeb='https://www.instagram.com/';
export const metaBusiness='https://business.facebook.com/';
export const zernioKeys='https://zernio.com/dashboard/api-keys';
export const zernioDashboard='https://zernio.com/dashboard';
export const zernioPricing='https://docs.zernio.com/pricing/social';
const providers={
  youtube:{login:'Войти через Google', detail:'Каналы YouTube и загрузка Shorts', portal:'https://console.cloud.google.com/apis/credentials',
    portalLabel:'Google Cloud Console', guide:'Включите YouTube Data API v3 и создайте OAuth-клиент типа «Desktop app». Скопируйте его Client ID и Client secret.',
    key:'Client ID', secret:'Client secret'},
  tiktok:{login:'Войти в TikTok', detail:'Прямая публикация или отправка в черновики', portal:'https://developers.tiktok.com/apps/',
    portalLabel:'TikTok for Developers', guide:'Добавьте к приложению Login Kit и Content Posting API. Скопируйте Client key и Client secret. Зарегистрируйте в Login Kit тот же адрес возврата, что и в студии.',
    key:'Client key', secret:'Client secret'},
  instagram:{login:'Войти в Instagram', detail:'Reels для профессиональных аккаунтов', portal:'https://developers.facebook.com/apps/',
    portalLabel:'Meta for Developers', guide:'Откройте настройки Instagram API with Instagram Login. Скопируйте Instagram App ID и Instagram App Secret. Зарегистрируйте HTTPS-адрес возврата своего приложения.',
    key:'Instagram App ID',secret:'Instagram App Secret'}
};

export function actionButton(label,action,{glyph='',css='',data={},disabled=false}={}) {
  return `<button type="button" class="button ${css}" data-publish-action="${action}"
    ${Object.entries(data).map(([key,value])=>`data-${key}="${esc(value)}"`).join(' ')}
    ${disabled?'disabled':''}>${glyph?icon(glyph):''}${label}</button>`;
}
const oauth=(platform,label)=>`<a class="button primary" data-publish-login="${platform}" href="${apiBase}/oauth/${platform}">${label}</a>`;
const statLabels={followers:'Подписчики',posts:'Публикации',views:'Просмотры',likes:'Лайки',following:'Подписки'};
const displayed={youtube:['followers','posts','views'],tiktok:['followers','posts','views','likes','following'],instagram:['followers','posts','following']};
const counts=new Intl.NumberFormat('ru-RU');
const timestamp=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const stats=(platform,metrics)=>displayed[platform].map(key=>{
  const value=metrics?.[key];
  return `<div><dt>${statLabels[key]}</dt><dd>${typeof value==='number'&&Number.isFinite(value)?counts.format(value):
    '<span aria-label="Площадка не предоставила показатель" title="Площадка не предоставила показатель">—</span>'}</dd></div>`;
}).join('');

export function accountsPanel(accounts, browserProfiles=[]) {
  const connected=accounts.filter(row=>row.connected);
  const cards=Object.entries(providers).map(([platform,config])=>{
    const account=accounts.find(entry=>entry.platform===platform)||{};
    const profiles=connected.filter(row=>row.platform===platform);
    const count=new Set(profiles.map(row=>row.provider_id||row.connection_id)).size;
    const activeCount=new Set(profiles.filter(row=>!row.reauth_required).map(row=>row.provider_id||row.connection_id)).size;
    const status=activeCount?`Подключено: ${activeCount}`:
      count?'Требуется повторный вход':account.configured||account.zernio_configured?'Вход ещё не завершён':'Интеграция не настроена';
    const text=count?'Добавить аккаунт':config.login;
    const showSettings=platform!=='youtube'||!account.managed_oauth;
    const nativeLogin=account.oauth_configured?oauth(platform,text):actionButton('Настроить подключение','setup',{
      css:'subtle',data:{platform}
    });
    const supportsBrowserProfiles=platform==='tiktok'&&window.sdvigDesktop?.tiktokBrowser;
    const login=platform==='youtube'
      ? actionButton(count?'Добавить канал':'Подключить канал','youtube-connect',{css:'primary'})
      : zernioLogin(platform,account,count>0,supportsBrowserProfiles?'Через Zernio':'',supportsBrowserProfiles?'subtle':'primary');
    return `<article class="account-card provider-card" data-service="${platform}"><div class="provider-name"><span class="platform-icon">${icon(platform)}</span>
      <h2>${platforms[platform]}</h2></div>
      <p class="hint">${config.detail}</p>
      <span class="provider-connection-state" data-connected="${activeCount>0}">${status}</span>
      ${supportsBrowserProfiles&&browserProfiles.length?`<small>Браузерные профили: ${browserProfiles.length}</small>`:''}
      <div class="inline-buttons">${supportsBrowserProfiles?actionButton('Профили без подписки','tiktok-browser-profiles',{css:'primary'}):''}
      ${login}
      ${platform!=='youtube'&&account.zernio_configured?actionButton('Настройки Zernio','zernio-setup',{css:'subtle',data:{platform}}):''}
      ${platform!=='youtube'&&account.oauth_configured?nativeLogin:''}
      ${showSettings&&(platform==='youtube'&&account.oauth_configured||account.token_configured)?actionButton('Настройки','setup',{css:'subtle',data:{platform}}):''}
      ${platform==='instagram'? `<a class="button subtle" href="${instagramWeb}" target="_blank" rel="noopener noreferrer">Открыть сайт</a>`:''}
      ${account.token_configured?actionButton('Подключить по токену','connect-token',{css:'subtle'}):''}
      ${account.oauth_configured&&/^https:\/\//.test(account.redirect_uri||'')?actionButton('Завершить вход по ссылке','callback',{css:'subtle',data:{platform}}):''}</div></article>`;
  }).join('');
  const rows=connected.map(row=>{
    const date=new Date(row.stats_at);
    const updated=row.stats_at&&Number.isFinite(date.getTime())?'Обновлено '+timestamp.format(date):'Статистика ещё не загружена';
    const managed=row.source==='zernio';
    const detail=managed?' · Zernio':row.platform==='tiktok'?(row.mode==='direct'?' · Прямая публикация':' · Черновики'):
      row.platform==='instagram'?(row.requires_public_url?' · Instagram Login':' · Facebook Page'):'';
    const sourceWarning=row.reauth_required?'Требуется повторный вход. ':'';
    const profile=row.profile||{};
    const identity=profile.full_name||row.label;
    const label=row.platform==='instagram'?'@'+row.label.replace(/^@/,''):row.label;
    const showLabel=label!==identity;
    return `<article class="connected-profile"><div class="profile-layout"><div class="profile-name">
      <span class="platform-icon profile-avatar">${icon(row.platform)}
        ${profile.avatar_url?`<img src="${esc(profile.avatar_url)}" alt="" referrerpolicy="no-referrer" width="44" height="44">`:''}</span>
      <div><h3>${esc(identity)}</h3><small>${showLabel?`${esc(label)} · `:''}${platforms[row.platform]}${detail}</small>
      ${profile.email?`<small class="profile-email">${esc(profile.email)}</small>`:''}</div></div>
      <dl class="profile-metrics">${stats(row.platform,row.metrics)}</dl></div><div class="profile-footer"><small>${sourceWarning}${updated}</small><div class="inline-buttons">
      ${actionButton('Обновить','refresh-account',{css:'subtle',data:{id:row.connection_id,platform:row.platform},disabled:row.reauth_required})}
      ${managed?`<a class="button subtle" href="${zernioDashboard}" target="_blank" rel="noopener noreferrer">${row.reauth_required?'Обновить доступ в Zernio':'Управлять в Zernio'}</a>`:
        actionButton('Отключить','disconnect',{css:'subtle',data:{id:row.connection_id,platform:row.platform}})}</div></div>
      ${row.reauth_required&&!managed?actionButton('Войти снова','reconnect',{data:{id:row.connection_id,platform:row.platform}}):
        row.platform==='youtube'&&!managed&&!profile.email&&row.oauth_configured?actionButton('Обновить доступ Google','reconnect',{css:'subtle',data:{id:row.connection_id,platform:row.platform}}):''}
      ${row.stats_error?`<p class="hint stats-error" role="status">${esc(row.stats_error)}</p>`:''}</article>`;
  }).join('');
  const browserRows=browserProfiles.map(profile=>{
    const data=profile.publicData||{};
    const handle=profile.handle?'@'+profile.handle:'';
    const identity=data.displayName||handle||profile.name;
    const date=new Date(data.updatedAt);
    const updated=Number.isFinite(date.getTime())?'Обновлено '+timestamp.format(date):
      handle?'Статистика ещё не загружена':profile.initialized?'Укажите @ник аккаунта':'Профиль ещё не открывался';
    return `<article class="connected-profile"><div class="profile-layout"><div class="profile-name">
      <span class="platform-icon profile-avatar">${icon('tiktok')}
        ${data.avatarUrl?`<img src="${esc(data.avatarUrl)}" alt="" referrerpolicy="no-referrer" width="44" height="44">`:''}</span>
      <div><h3>${esc(identity)}</h3><small>${handle&&handle!==identity?`${esc(handle)} · `:''}TikTok · Браузерный профиль</small>
      ${identity!==profile.name?`<small>${esc(profile.name)}</small>`:''}</div></div>
      <dl class="profile-metrics">${stats('tiktok',data.metrics)}</dl></div>
      <div class="profile-footer"><small>${updated}</small><div class="inline-buttons">
        ${handle?actionButton('Обновить','tiktok-browser-refresh',{css:'subtle',data:{id:profile.id}}):''}
        ${actionButton(handle?'Изменить @ник':'Добавить @ник','tiktok-browser-handle',{css:'subtle',data:{id:profile.id}})}
        ${actionButton('Открыть TikTok','tiktok-browser-open',{css:'subtle',data:{id:profile.id}})}
      </div></div></article>`;
  }).join('');
  return `<div class="account-grid">${cards}</div><section class="profile-section" aria-labelledby="profile-title">
    <h2 id="profile-title">Подключённые аккаунты</h2>
    ${rows?`<div class="profile-list">${rows}</div>`:'<p class="hint">Здесь появятся профили после подтверждения доступа на площадке.</p>'}
    ${browserRows?`<h3 class="spaced">Профили TikTok в браузере</h3>
      <p class="hint">Карточки показывают публичные данные TikTok. Загрузка видео доступна через TikTok Studio.</p>
      <div class="profile-list">${browserRows}</div>`:''}</section>`;
}
export function zernioLogin(platform,account,adding=false,label='',css='primary') {
  return actionButton(label||(adding?'Добавить аккаунт':providers[platform].login),
    account?.zernio_configured?'zernio-login':'zernio-setup',{css,data:{platform}});
}

export function zernioDialog(platform,configured) {
  return `<form id="publish-zernio-setup" data-platform="${platform}" class="publish-form">
    <p>Сохраните один ключ Zernio с доступом на чтение и запись. Он используется для всех подключений через Zernio.</p>
    <div class="inline-buttons"><a class="button subtle" href="${zernioKeys}" target="_blank" rel="noopener noreferrer">${icon('external')}Открыть Zernio · API Keys</a></div>
    <label class="control">Ключ Zernio<input type="password" name="api_key" required autocomplete="off" spellcheck="false"
      placeholder="${configured?'Введите новый ключ':'Вставьте ключ из Zernio'}"></label>
    ${platform==='instagram'?'<p class="hint">Для прямого входа через Instagram нужен аккаунт «Автор» или «Бизнес».</p>':''}
    <div class="dialog-actions">${actionButton('Прямое подключение','setup',{css:'subtle',data:{platform}})}
      <button class="button subtle" type="button" data-action="close">Закрыть</button>
      <button class="button primary" type="submit">Сохранить ключ</button></div></form>`;
}
export function setupDialog(platform,account) {
  const config=providers[platform];
  const facebook=platform==='instagram'&&account.instagram_login==='facebook';
  const locked=new Set(account.locked_fields||[]);
  const input=(name,label,type,value,required,placeholder='')=>`<label class="control">${label}
    <input name="${name}" type="${type}" ${locked.has(name)?'disabled':''} ${required?'required':''} autocomplete="off" spellcheck="false"
    ${type==='password'?'':`value="${esc(value||'')}"`} placeholder="${esc(placeholder)}"></label>`;
  const redirect=input('redirect_uri','Адрес возврата (Redirect URI)','url',account.redirect_uri,true);
  return `<form id="publish-setup" data-platform="${platform}" class="publish-form">
    <p class="hint">При первом подключении нужны ключи приложения. После настройки каждый аккаунт входит через официальный сайт ${platforms[platform]}.</p>
    ${platform==='instagram'?`<label class="control">Способ подключения<select name="instagram_login" ${locked.has('instagram_login')?'disabled':''}>
        <option value="instagram">Через Instagram · по ссылке MP4</option>
        <option value="facebook" ${facebook?'selected':''}>Через Facebook · загрузка файла MP4</option></select></label>`:''}
    <p data-setup-guide>${facebook?'Выберите Facebook Login for Business. Подключите профессиональный аккаунт Instagram к Facebook Page и введите ключи приложения Meta.':config.guide}</p><div class="inline-buttons"><a class="button subtle" href="${config.portal}" target="_blank" rel="noopener noreferrer">${icon('external')}${config.portalLabel}</a></div>
    ${input('client_id',facebook?'Facebook App ID':config.key,'text',account.client_id,true)}
    ${input('client_secret',facebook?'Facebook App Secret':config.secret,'password','',!account.secret_set,account.secret_set?'Ключ сохранён':'')}
    ${platform==='instagram'?`<div data-fb-config ${facebook?'':'hidden'}>
       ${input('facebook_config_id','Configuration ID (если задан в Facebook Login for Business)','text',account.facebook_config_id,false)}</div>`:''}
    ${platform==='youtube'?'':redirect}
    ${platform==='instagram'&&typeof window.sdvigDesktop?.saveReturnPage==='function'?`<div class="inline-buttons">${actionButton('Сохранить страницу возврата','save-return-page',{css:'subtle'})}</div>
      <p class="hint">Чтобы возвращаться в студию после входа, разместите эту страницу по указанному HTTPS-адресу.</p>`:''}
    ${platform==='youtube'?`<details><summary>Дополнительно · JSON и адрес возврата</summary><label class="control spaced">Файл OAuth-клиента Google
      <input type="file" data-google-client accept=".json,application/json" ${locked.has('client_id')&&locked.has('client_secret')?'disabled':''}></label>
      ${input('redirect_uri','Локальный адрес возврата Google','url',account.redirect_uri,false,'http://127.0.0.1:8765/')}
      <p class="hint">Если порт занят, укажите другой свободный порт на 127.0.0.1.</p></details>`:''}
    ${platform==='tiktok'?`<label class="control">Способ отправки<select name="mode" ${locked.has('mode')?'disabled':''}>
      <option value="draft">Черновик с подтверждением в TikTok</option><option value="direct" ${(account.config_mode||account.mode)==='direct'?'selected':''}>Прямая публикация</option></select></label>
      <label class="check-label"><input type="checkbox" name="stats_enabled" ${account.stats_enabled===false?'':'checked'} ${locked.has('stats_enabled')?'disabled':''}>Запрашивать статистику TikTok</label>
      <p class="hint">Для прямой публикации приложению нужен доступ video.publish. Для счётчиков профиля — user.info.stats.</p>`:''}
    ${locked.size?'<p class="hint">Поля, заданные переменными окружения, управляются вне редактора.</p>':''}
    <div class="dialog-actions"><button class="button subtle" type="button" data-action="close">Отмена</button><button class="button primary" type="submit">Сохранить настройки</button></div></form>`;
}
export async function importGoogleClient(input) {
  const file=input.files?.[0];
  if(!file)return;
  try {
    if(file.size>128*1024) throw new Error();
    const {installed}=JSON.parse(await file.text());
    if(typeof installed?.client_id!=='string'||!installed.client_id||typeof installed.client_secret!=='string'||!installed.client_secret) throw new Error();
    for(const name of ['client_id','client_secret']) {
      const control=input.form.elements.namedItem(name);
      if(!control.disabled)control.value=installed[name];
    }
  } catch {throw new Error('Выберите JSON OAuth-клиента Google типа Desktop app.');}
  finally {input.value='';}
}
export const signInLink=platform=>oauth(platform,providers[platform].login);
