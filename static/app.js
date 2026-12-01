import {BANNER_LIBRARY} from './banner-library.js';
import {bannerChoices,inspectBanner} from './banner-panel.js';
import {bannerSlots,screenTime,outputPoint,migrateBanner} from './banner-time.js';
import { animationNames, bindIcons, clamp, createPreview, defaults, esc, formatTime, icon, paintThumbnails, parseSrt, physicsPresetDefaults, sleep, migrateStudioInsert } from './editor.js';
import {CAPTION_STYLES,CAPTION_FONTS,loadCaptionFonts,paintCaptionCards,mapSpeechCue} from './captions.js';
import { createPublishing } from './publish-ui.js';
import { adjustClip, timelineDate, trackWindow, contentDuration } from './timeline.js';
import {GAME_INFO,newGameSeed,sceneInfo} from './games.js';
import {createPlacement} from './placement.js';
import {detectSourceCrop,mountCropDialog} from './source-crop.js';
import {normalizeProjectFile,resolveProjectMedia} from './project-file.js';
import {sourceCrop} from './compositor.js';
import {PHOTO_INSERTS} from './photo-inserts.js';
import {REFERENCE_VIDEOS} from './reference-videos.js';

const $ = (selector) => document.querySelector(selector);
const inspector = $('#inspector');
const dialog = $('#dialog');
const pageRoot = $('#secondary-page');
const importPicker = $('#media-picker');
const demoCaptions = [
  {start:0,end:4.2,text:'Высота меняет всё'},
  {start:4.2,end:8.5,text:'Один шаг — и другой вид'},
  {start:8.5,end:14,text:'Посмотри вокруг'},
];
const tools = [
  ['composition','layers','Композиция','Расположение видео и дополнительных слоёв.','Монтаж'],
  ['animation','spark','Вставки','Редактируемые симуляции, фотографии и видео.','Вставки'],
  ['captions','caption','Субтитры','Реплики с таймкодами, стилями и фоном.','Субтитры'],
  ['banner','key','Баннер','Графика с прозрачностью по выбранному цвету.','Баннер'],
  ['effects','crop','Оформление','Кадрирование, звук и эффекты ролика.','Эффекты'],
  ['analysis','scissors','Автонарезка','Кандидаты на короткие ролики из длинного видео.','Нарезка'],
];
const accepts = {
  main: '.mp4,.mov,.m4v,.webm,.mkv,.png,.jpg,.jpeg,.webp,.gif',
  secondary: '.mp4,.mov,.m4v,.webm,.mkv,.png,.jpg,.jpeg,.webp,.gif,.svg',
  webcam: '.mp4,.mov,.m4v,.webm,.mkv',
  banner: '.mp4,.mov,.m4v,.webm,.mkv,.png,.jpg,.jpeg,.webp,.gif,.svg',
  audio: '.mp3,.wav,.flac,.ogg,.m4a,.aac'
};
const roles = {
  main:['film','Основной клип','Загрузить видео','MP4, MOV, WEBM или изображение'],
  secondary:['spark','Вставка','Загрузить свой клип','Видео, изображение или SVG'],
  webcam:['camera','Камера Twitch','Загрузить запись','Видео Twitch с камерой стримера'],
  caption:['caption','Субтитры',''],
  banner:['key','Баннер','Загрузить баннер','Видео, изображение или SVG'],
  audio:['sound','Музыка','Загрузить аудио','MP3, WAV, FLAC, OGG или M4A'],
};
const positions = [['top','Сверху'],['center','По центру'],['bottom','Снизу']];
const languages = [['','Авто'],['ru','Русский'],['en','Английский'],['es','Испанский'],['uk','Украинский'],['de','Немецкий'],['fr','Французский']];
const id = () => crypto.randomUUID();
const sceneGroups=new Map();
for(const [preset,info] of Object.entries(GAME_INFO)) {
  if(!sceneGroups.has(info.group)) sceneGroups.set(info.group,[]);
  sceneGroups.get(info.group).push([preset,info]);
}
const makeProject = (name, demo=false) => ({
  id:id(), name, creator:'', demo, media:{}, modified:Date.now(), settings:{...defaults,
    animation_seed:newGameSeed(), layout:'top', secondary_enabled:true,
    captions:demo?structuredClone(demoCaptions):[], reaction_times:[]},
});
let store;
try { store = JSON.parse(localStorage.getItem('sdvig.v1')); } catch { /* Use a fresh library. */ }
if (!store?.projects?.length) {
  const demo = makeProject('Высота меняет всё',true);
  store = {current:demo.id,projects:[demo],presets:[]};
}
store.presets ||= [];
for(const item of [...store.projects,...store.presets]) {migrateStudioInsert(item);migrateBanner(item,BANNER_LIBRARY);}
let project = store.projects.find(item => item.id === store.current) || store.projects[0];
project.settings = {...defaults,...project.settings};
let bannerBrand='';
let tab = project.settings.secondary_enabled&&window.sdvigDesktop?'animation':'composition';
let page = '', cursor = 0, zoom = 1, playing = false, safe = false;
let animationFrame=0;
let lastFrame = 0, toastTimer, uploadRole, busy = false, analysisResult, draggingTimeline = false;
let dragClip=null, selectedClip=null, snapping=true;
let sceneTrack=null;
let timelineHistory=[],timelineRedo=[];
let capabilities = {engine:false,speech:false};
function mobileFormat(s,apply=true) {
  const modes=capabilities.mobileModes;
  if(!modes) return {widths:['1080','720'],rates:[24,30,60]};
  const widths=['1080','720'].filter(k=>modes[k]?.length);
  const width=widths.includes(String(s.quality))?String(s.quality):String(capabilities.mobileQuality||widths[0]||'720');
  const rates=modes[width]||[];
  if(apply&&widths.length) {s.quality=width;if(!rates.includes(Number(s.fps))) s.fps=rates.includes(30)?30:rates[0];}
  return {widths,rates};
}
const preview=createPreview({
  main:$('#main-video'),demo:$('#demo-image'),secondary:$('#secondary-video'),secondaryImage:$('#secondary-image'),
  banner:$('#banner-video'),bannerImage:$('#banner-image'),webcam:$('#webcam-video'),canvas:$('#output-frame')
});
const placement=createPlacement({
  getProject:()=>project,pause:()=>togglePlay(false),redraw:()=>updateCursor(true),
  snapshot:layerSnapshot,commit:before=>{remember(before);save();reflectTimelineSelection();},
  selectTrack(role) {
    const cue=role==='caption'?project.settings.captions.findIndex(c=>c.start<=sourceCursor()&&c.end>sourceCursor()):-1;
    const node=document.querySelector('[data-layer="'+role+'"][data-index="'+cue+'"]');
    if(node) {selectedClip={role,index:cue,label:node.dataset.title};reflectTimelineSelection();}
  }
});
function remember(before=layerSnapshot()) {
  timelineHistory.push(before);
  if(timelineHistory.length>80) timelineHistory.shift();
  timelineRedo=[];
}

function save() {
  project.modified = Date.now();
  store.current = project.id;
  try {
    localStorage.setItem('sdvig.v1',JSON.stringify(store));
    $('#save-status').textContent = 'Сохранено локально';
  } catch {
    $('#save-status').textContent = 'Сохранение недоступно';
  }
}
for(const el of document.querySelectorAll('.media-bin video')) el.addEventListener('error',()=>{
  if(el.dataset.src && el.error) toast('Не удалось воспроизвести медиа. Проверьте доступность файла и поддержку его видеокодека.',true);
});
function toast(message,error=false) {
  const element = $('#toast');
  clearTimeout(toastTimer);
  element.textContent = message;
  element.hidden = false;
  element.classList.toggle('error',error);
  toastTimer = setTimeout(() => {element.hidden=true;},5200);
}
async function api(path, data) {
  const response = await fetch(path,data === undefined ? {cache:'no-store'} :
    {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  let result;
  try {result = await response.json();} catch {throw new Error('Сервер вернул неизвестный ответ.');}
  if (!response.ok) throw new Error(result.error || 'Операция не завершилась.');
  return result;
}
function modal(title, html) {
  dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2><button class="icon-button" data-action="close" aria-label="Закрыть">${icon('x')}</button></div><div class="dialog-content">${html}</div>`;
  if (!dialog.open) dialog.showModal();
  bindIcons(dialog);
}
const button = (label, name, cls='', glyph='') => `<button type="button" class="button ${cls}" data-action="${name}">${glyph?icon(glyph):''}${label}</button>`;
const check = (label,key) => `<label class="line-row"><span>${label}</span><input class="switch" type="checkbox" data-setting="${key}" ${project.settings[key]?'checked':''}></label>`;
const range = (label,key,min,max,suffix='%',step=1) => `<label class="slider"><span>${label}<output>${project.settings[key]}${suffix}</output></span><input type="range" min="${min}" max="${max}" step="${step}" value="${project.settings[key]}" data-setting="${key}" data-suffix="${suffix}"></label>`;
const number = (label,key,min,max,step=.1) => `<label class="control">${label}<input type="number" data-setting="${key}" min="${min}" max="${max}" step="${step}" value="${Number(Number(project.settings[key]).toFixed(3))}"></label>`;
const color = (label,key,fallback) => `<label class="line-row"><span>${label}</span><input type="color" value="${project.settings[key]||fallback}" data-setting="${key}"></label>`;
const textSetting = (label,key,placeholder='') => `<label class="control">${label}<input type="text" maxlength="75" placeholder="${placeholder}" data-setting="${key}" value="${esc(project.settings[key])}"></label>`;
const select = (label,key,entries) => `<label class="control">${label}<select data-setting="${key}">${entries.map(([value,name]) => `<option value="${value}" ${String(project.settings[key])===String(value)?'selected':''}>${name}</option>`).join('')}</select></label>`;
const tile = (key,value,label,visual,active=project.settings[key]===value) => `<button type="button" class="tile ${active?'is-active':''}" data-choice="${key}" data-value="${value}" aria-pressed="${active}">${visual}<span>${label}</span></button>`;
const block = (title,html) => `<section class="panel-block">${title?`<h3>${title}</h3>`:''}${html}</section>`;
const layoutIcon = name => `<span class="layout-glyph"><span class="${name==='bottom'?'glyph-secondary':''}"></span>${name==='full'?'':`<span class="${name==='top'?'glyph-secondary':''}"></span>`}</span>`;
const rowButtons = (content) => `<div class="inline-buttons">${content}</div>`;

function uploadCard(role) {
  const [glyph,,action,hint] = roles[role];
  const asset = project.media[role];
  const missing=project.missing?.find(item=>item.role===role);
  const name = missing?'Найти '+missing.name:asset?.name || (role==='main' && project.demo ? 'Горный хребет · демо' : action);
  const sub = asset ? [asset.source?.platform?.toUpperCase(),asset.width?`${asset.width} × ${asset.height}`:'',asset.duration?formatTime(asset.duration):'',
    asset.kind==='image'?'Изображение':asset.kind==='audio'?'Аудио':''].filter(Boolean).join(' · ')
                    : missing?'Выберите исходник на устройстве':project.demo && role==='main' ? 'Нажмите, чтобы заменить' : hint;
  const poster=role==='banner'&&(asset?.poster||project.settings.banner_poster);
  return `<div class="asset-row"><button type="button" data-upload="${role}" class="drop">
    ${poster?`<img class="selected-banner-preview" src="${esc(poster)}" alt="">`:`<span class="drop-icon">${icon(glyph)}</span>`}<span class="drop-text"><strong>${esc(name)}</strong><small>${esc(sub.trim()||'Локальный файл')}</small></span>${icon(asset?'settings':'upload')}
  </button>${asset?`<button class="icon-button" data-remove-asset="${role}" title="Убрать с таймлайна" aria-label="Убрать с таймлайна">${icon('x')}</button>`:''}</div>`;
}
function importLinkButton(role,label='Вставить ссылку') {
  return `<button type="button" class="button subtle inline-link" data-import-role="${role}">${icon('link')}${label}</button>`;
}
function renderPanel() {
  const settings = project.settings;
  const modes=mobileFormat(settings,false);
  const [, glyph, title, hint] = tools.find(item=>item[0]===tab);
  let content = '';
  if (tab==='composition') {
    content = block('Компоновка',`<div class="segment three">${
      [['full','На весь кадр'],['top','Вставка снизу'],['bottom','Вставка сверху']]
        .map(([value,label]) => tile('layout',value,label,layoutIcon(value))).join('')
    }</div>`)
    + block('Исходник',uploadCard('main')+rowButtons(importLinkButton('main')+(project.media.main||project.demo?button('Кадрировать','crop-source','subtle','crop')+button('Весь исходник','restore-frame','subtle','maximize'):''))+`<div class="form-row spaced">${number('Начало в исходнике, с','start',0,Math.ceil(project.media.main?.duration||43200))}${number('Длительность проекта, с','duration',.2,180)}</div>`)
    + (settings.layout==='full' ? '' : block('Вторая панель',
      check('Показать вставку','secondary_enabled') + `<div class="spaced">${range('Доля вставки','secondary_split',15,65)}</div>`
      + rowButtons(button('Настроить вставку','animation','wide','spark'))))
    + (project.media.main?block('Автокомпоновка',button('Выделить верхний сюжет','auto-design','wide','crop')+'<p class="hint">Поиск границы полезен для видео с уже встроенной нижней вставкой.</p>'):'')
    + block('Слои в кадре','<p class="hint">Потяните слой в кадре. Угол рамки меняет размер. Перекрытый слой можно выбрать над кадром.</p>'
      +rowButtons(button('Основной клип','select-main','subtle','film')+(settings.secondary_enabled?button('Вставка','select-secondary','subtle','spark'):''))
      +check('Основной клип поверх вставки','main_in_front')+rowButtons(button('Сбросить размещение','reset-placement','subtle','undo')))
    + block('Формат',`<div class="form-row">${select('Разрешение','quality',modes.widths.map(w=>[w,w+' × '+(Number(w)*16/9)]))}${select('Частота кадров','fps',modes.rates.map(f=>[f,f+' кадр/с']))}</div>`)
    + block('Пресеты проекта',`${store.presets.length?`<label class="control">Готовый пресет<select id="preset-select"><option value="">Выбрать</option>${store.presets.map(item=>`<option value="${item.id}">${esc(item.name)}</option>`).join('')}</select></label>`:''}${rowButtons(button('Сохранить настройки','save-preset','wide','archive'))}`);
  }
  if (tab==='animation') {
    const clipSound=project.media.secondary?.has_audio?range('Громкость вставки','secondary_volume',0,100):'';
    content = block('Источник',`<div class="segment two">${
      [['bounce','Сцены','spark'],['photos','Фото','layers'],['clip','Мой клип','film'],['webcam','Веб-камера','camera']]
      .map(([value,label,symbol])=>tile('secondary_kind',value,label,icon(symbol),value===settings.secondary_kind)).join('')}</div>`);
    if (settings.secondary_kind==='photos') {
      content+=block('Ковры и чистка',`<div class="segment two photo-grid">${[
        ['all','Вся подборка',PHOTO_INSERTS[0]],...PHOTO_INSERTS.map(p=>[p.id,p.title,p])
      ].map(([id,title,p])=>tile('photo_set',id,esc(title),`<img src="${p.url}" alt="" loading="lazy">`)).join('')}</div>`
      +range('Скорость панорамы','photo_speed',.5,2,'×',.1))
      +block('Видео с чисткой',button('Видео о чистке ковров','carpet-videos','wide','film'));
    } else if (settings.secondary_kind==='clip') {
      content+=block('Медиа для вставки',uploadCard('secondary')+importLinkButton('secondary')
        +select('Размещение вставки','secondary_fit',[['contain','Весь кадр'],['cover','Заполнить панель']])+clipSound
        +rowButtons(button('Видео о чистке ковров','carpet-videos','subtle','film')));
    }
    else if (settings.secondary_kind==='webcam') {
      content += block('Запись стримера',uploadCard('webcam')+importLinkButton('webcam','Импортировать Twitch')
        + (project.media.webcam ? `<div class="spaced">${number('Начало в записи Twitch, с','webcam_source_start',0,
          Math.max(0,project.media.webcam.duration-.1))}</div>` : '<p class="hint">Камеру можно вырезать из основного клипа или из отдельного видео Twitch.</p>'))
      + block('Кадр веб-камеры',`<p class="hint">Координаты задают центр рамки в исходнике.</p><div class="spaced">${
        range('Положение по горизонтали','webcam_x',0,100)+range('Положение по вертикали','webcam_y',0,100)
        +range('Размер области','webcam_size',10,100)+range('Масштаб','webcam_zoom',70,300)
        +range('Сдвиг панели','webcam_shift',-100,100)+range('Рамка','webcam_border',0,40,' px')
        +color('Цвет рамки','webcam_border_color')+color('Фон','webcam_background')}</div>${rowButtons(button('Найти по лицу','find-webcam','wide','scan'))}`);
    } else {
      const game=sceneInfo(settings.animation_preset);
      const squareRace=['maze_sprint','pressure_race'].includes(settings.animation_preset);
      const controls={
        animation_color:()=>color('Основной цвет','animation_color'),animation_secondary_color:()=>color('Второй цвет','animation_secondary_color'),
        animation_speed:()=>range('Скорость','animation_speed',.35,2,'×',.05),animation_gravity:()=>range('Гравитация','animation_gravity',.3,2,'×',.05),
        animation_ball_size:()=>range(squareRace?'Размер квадрата':'Размер шара','animation_ball_size',50,150),animation_count:()=>range('Число шаров','animation_count',1,10,''),
        animation_ring_count:()=>range('Число колец','animation_ring_count',3,18,''),
        animation_ring_offset:()=>range('Сдвиг проходов','animation_ring_offset',-180,180,'°'),animation_ring_width:()=>range('Толщина колец','animation_ring_width',1,20,' px'),
        animation_ring_gap:()=>range('Ширина прохода','animation_ring_gap',20,100,'°'),
        animation_spin:()=>range('Вращение','animation_spin',-3,3,'×',.1),
        animation_multiplier:()=>range('Множитель','animation_multiplier',1,4,'×'),
        animation_spike_count:()=>range('Число шипов','animation_spike_count',3,18,'')
      };
      const parameters=(game.options||[]).map(key=>controls[key]?.()||'').join('')
        +check('Добавить цель и счёт','animation_goal')+check('Добавить таймер','animation_timer')
        +(window.sdvigDesktop?.revealScene&&game.script?rowButtons(button('Показать файл скрипта','scene-source','subtle','folder')+button('Перечитать скрипты','reload-scenes','subtle','undo')):'');
      content+=block('Первая сцена · '+esc(game.name),
        rowButtons(button('Новый розыгрыш','shuffle','subtle','shuffle')+button('С начала','replay-scene','subtle','play'))
        +number('Номер розыгрыша','animation_seed',0,4294967295,1)
        +'<p class="hint">После завершения включается другая случайная сцена из каталога.</p>'
        +rowButtons(button('Другая сцена','random-game','subtle','spark')+button('Видео-референс','animation-videos','subtle','external')))
        +`<details class="panel-block scene-parameters" ${inspector.querySelector('.scene-parameters')?.open?'open':''}><summary>Параметры сцены</summary>${parameters}</details>`
        +[...sceneGroups].map(([group,scenes])=>
          block(esc(group),`<div class="segment two animation-grid">${scenes.map(([value,scene])=>
            `<div class="scene-card">${tile('animation_preset',value,esc(scene.name),`<canvas width="220" height="140" data-animation="${value}"></canvas>`)}
              <button type="button" class="scene-dice" data-roll="${value}" title="Новый розыгрыш · ${esc(scene.name)}" aria-label="Новый розыгрыш · ${esc(scene.name)}">${icon('shuffle')}</button></div>`).join('')}</div>`)).join('');

    }
  }
  if (tab==='captions') {
    const list = settings.captions.map((item,index)=>`<div class="caption-entry">
      <div class="form-row"><label class="control">Начало, с<input type="number" min="0" step=".05" data-cue="${index}" data-key="start" value="${item.start}"></label>
      <label class="control">Конец, с<input type="number" min="0" step=".05" data-cue="${index}" data-key="end" value="${item.end}"></label>
      <button class="icon-button" data-delete-cue="${index}" aria-label="Удалить реплику">${icon('x')}</button></div>
      <textarea maxlength="400" data-cue="${index}" data-key="text" aria-label="Текст реплики">${esc(item.text)}</textarea>
    </div>`).join('');
    content = block('Оформление',
      check('Показать субтитры','caption_enabled')+
      `<div class="caption-styles">${Object.entries(CAPTION_STYLES).map(([value,style])=>tile('caption_style',value,style.label,
        `<canvas width="340" height="120" data-caption-card="${value}" aria-hidden="true"></canvas>`)).join('')}</div><div class="spaced">${ 
      `<div class="form-row">${select('Положение','caption_position',positions)}${select('Шрифт','caption_font',
        [['preset','По стилю'],...CAPTION_FONTS.map(font=>[font,font])])}</div>`+range('Размер текста','caption_size',24,150,' px')+
      color('Текст','caption_color')+(CAPTION_STYLES[settings.caption_style]?.background?color('Фон','caption_background'):'')+
      (CAPTION_STYLES[settings.caption_style]?.accent?color('Акцент','caption_accent',CAPTION_STYLES[settings.caption_style].accent):'')}</div>`)
      + block('Реплики',select('Язык распознавания','caption_language',languages)
         + rowButtons(button('Распознать речь','transcribe','subtle','spark')+button('SRT / VTT','srt','subtle','upload'))
         + (settings.captions.length ? `<div class="caption-list">${list}</div>` : '<p class="hint">Добавьте реплику вручную или импортируйте субтитры.</p>')
         + button('Добавить реплику','add-cue','wide','plus'));
  }
  if (tab==='banner') {
    const slots=currentSlots(),chosen=project.media.banner;
    const scheduled=['auto','once'].includes(settings.banner_mode);
    const times=slots.map((b,i)=>`<button type="button" class="button subtle" data-banner-jump="${i}">${icon('play')}${formatTime(b.start)}</button>`).join('');
    content=block('Источник',uploadCard('banner')+check('Показывать баннер','banner_enabled')+bannerChoices(project,bannerBrand))
      +(chosen&&settings.banner_enabled&&(project.media.main||project.demo)&&capabilities.publishing!==false?
        block('',button('Готово к публикации','confirm-export-post','primary wide','external')):'')
      +(chosen?block('Показы',select('Расписание','banner_mode',[['auto','Автоматически с повторами'],['once','Один раз'],['overlay','Вручную поверх видео'],['pause','Вручную с паузой']])
        +(scheduled?`<p class="hint">Первый показ между 20 и 40 с. ${settings.banner_mode==='auto'?'Дальше через 40–60 с после конца показа.':''}</p>
        <div class="banner-times">${times||'<span class="hint">Для этого фрагмента можно поставить показ вручную.</span>'}</div>`
        +rowButtons(button('Перемешать время','banner-reroll','subtle','shuffle')+button('Поставить у курсора','banner-place','subtle','plus')):'')
        +range('Громкость баннера','banner_volume',0,100)):'')
      +block('Хромакей',check('Убрать фон выбранного цвета','banner_key')+
        color('Цвет фона','banner_color')+range('Допуск цвета','banner_threshold',0,100)+range('Мягкость края','banner_softness',0,40))
      +block('Расположение',select('Позиция','banner_position',positions)+range('Ширина','banner_scale',15,125));
  }
  if (tab==='effects') {
    content = block('Кадр',
      select('Заполнение','main_fit',[['cover','Заполнить'],['contain','Уместить']])
      +(settings.main_fit==='contain'?`<div class="spaced">${select('Поля','main_background_mode',[['black','Чёрные'],['color','Цветные'],['blur','Размытое видео']])}
      ${settings.main_background_mode==='color'?color('Цвет полей','main_background'):''}</div>`:'')
      +`<div class="spaced">${range('Масштаб','main_zoom',60,220)+range('Сдвиг по X','main_pan_x',-100,100)+range('Сдвиг по Y','main_pan_y',-100,100)
      +check('Отразить по горизонтали','main_mirror')}</div>`)
      + block('Изображение',
        range('Яркость','main_brightness',25,175)+range('Контраст','main_contrast',25,175)+range('Скорость','main_speed',25,300,'%',5)
        + `<div class="spaced">${textSetting('Подпись в кадре','signature','Например, @автор')}</div>`)
      + block('Вступление и реакции', check('Чёрно-белое вступление','intro_enabled')
        + (settings.intro_enabled?`<div class="form-row spaced">${number('Откуда взять, с','intro_start',0,43200)}${number('Длина вступления, с','intro_duration',.2,10)}</div>`:'')
        + `<div class="spaced">${range('Масштаб реакции','reaction_zoom',100,250)}</div>`
        + rowButtons(button('Зум в позиции курсора','add-reaction','wide','plus'))
        + (settings.reaction_times.length?`<div class="reaction-points">${settings.reaction_times.map((item,index)=>`<button class="button subtle" data-remove-reaction="${index}">${formatTime(Number(item.time??item))} ${icon('x')}</button>`).join('')}</div>`:''))
      + block('Частицы',select('Эффект','particles_kind',[['off','Выкл.'],['dust','Пыль'],['confetti','Конфетти']])
        +(settings.particles_kind==='off'?'':`<div class="spaced">${select('Направление','particles_direction',[['up','Вверх'],['down','Вниз'],['left','Влево'],['right','Вправо']])
          +range('Количество','particles_count',1,55,'')+range('Размер','particles_size',10,300)+range('Непрозрачность','particles_opacity',0,100)+color('Цвет','particles_color')}</div>`))
      + block('Звук',uploadCard('audio') + `<div class="spaced">${range('Исходник','main_volume',0,100)+range('Музыка','music_volume',0,100)+check('Выключить звук','muted')}</div>`);
  }
  if (tab==='analysis') {
    const results = analysisResult?.clips || [];
    content = block('Поиск фрагментов',
      `<div class="form-row">${number('Длина фрагмента, с','analysis_target',1,180)}${number('Порог метки «Мат», %','profanity_threshold',0,100,1)}</div>`+
      rowButtons(button('Проанализировать видео','analyze','wide primary','spark')))
      + (analysisResult?block('Подборка',`
        <p class="hint">${esc(analysisResult.diagnostics?.join(' ')||'Оценка основана на сегментах речи.')}</p>
        <div class="clip-list">${results.map((clip,index)=>`<div class="clip-item">
        <div><strong>${esc(clip.title || `Фрагмент ${index+1}`)}</strong><small>${formatTime(clip.start)} – ${formatTime(clip.end)}${clip.score==null?'':` · оценка ${clip.score}`}${clip.profanity?.flagged?' · Мат':''}</small></div>
        <button class="icon-button" data-use-clip="${index}" title="Открыть фрагмент" aria-label="Открыть фрагмент ${index+1}">${icon('play')}</button></div>`).join('') || '<p class="hint">Нет фрагментов для текущих настроек.</p>'}</div>
        ${analysisResult.webcam ? button('Применить найденную веб-камеру','apply-webcam','wide','camera') : ''}
        ${results.length ? rowButtons(button('Отправить подборку на экспорт','batch-export','wide','download')) : ''}`):'');
  }
  inspector.innerHTML = `<header class="inspector-top"><div class="inspector-title"><span class="section-icon">${icon(glyph)}</span><h2>${title}</h2></div><p>${hint}</p><button class="button subtle mobile-preview" data-action="back-preview">К кадру</button></header>${content}`;
  bindIcons(inspector);
  if (tab==='animation') paintThumbnails(inspector,settings);
  if (tab==='captions') paintCaptionCards(inspector,settings);
  if(capabilities.platform==='android') {
    if(!capabilities.speech) inspector.querySelector('[data-action="transcribe"]')?.remove();
    if(!capabilities.analyze) inspector.querySelector('[data-action="find-webcam"]')?.remove();
  }
}

function renderRail() {
  $('#rail-tools').innerHTML = tools.filter(([name])=>name!=='analysis'||capabilities.analyze!==false).map(([name,glyph,,,compact])=>`<button class="rail-button ${!page&&tab===name?'is-active':''}" data-tab="${name}" aria-pressed="${!page&&tab===name}">${icon(glyph)}<span>${compact}</span></button>`).join('');
  $('.projects-button').classList.toggle('is-active',page==='projects');
  bindIcons();
}
function currentSlots() {
  return bannerSlots(project.settings,project.media.banner,contentDuration(project.settings,project.media));
}
function sourceCursor() {return outputPoint(currentSlots(),cursor).content;}
function playBanner(index=0) {
  const slot=currentSlots()[index];
  if(!slot)return;
  seek(slot.start);togglePlay(true);
}
function setBanner(owner,asset) {
  owner.media.banner=asset;
  const s=owner.settings;
  Object.assign(s,{banner_enabled:true,banner_opt_out:false,banner_edition:35,banner_mode:'auto',banner_seed:newGameSeed(),banner_key:asset.key_enabled!==false,
    banner_poster:asset.poster||null,banner_color:asset.key_color||'#00ff00',banner_crop:asset.content_rect||null,banner_scale:90,banner_position:'center'});
  delete s.banner_events;delete s.timeline?.banner;delete s.placement?.banner;
}
function duration() {
  return timelineDate(project.settings,project.media);
}
function updateCursor(force=false) {
  const width = duration();
  $('#playhead').style.left = `calc(${clamp(cursor/width,0,1)*100}% - 1px)`;
  $('#time-display').innerHTML = `<strong>${formatTime(cursor)}</strong> / ${formatTime(width)}`;
  const frame=preview.frame(Math.min(cursor,Math.max(0,width-1e-6)),playing,force);
  placement.update(frame,playing);
  if(sceneTrack) {
    const label=sceneInfo(frame?.activeScene||project.settings.animation_preset).name+' · симуляция';
    if(sceneTrack.dataset.title!==label) {
      sceneTrack.dataset.title=label;
      sceneTrack.querySelector('.clip-title').textContent=label;
      sceneTrack.setAttribute('aria-label',label);
      sceneTrack.title=label+' · '+sceneTrack.dataset.interval;
      if(selectedClip?.role==='secondary') {
        selectedClip.label=label;
        $('#track-selection').textContent=label;
      }
    }
  }
}
function renderTimeline() {
  const s = project.settings;
  const total = duration();
  const slots=currentSlots(),base=contentDuration(s,project.media);
  const modes = ['main','secondary','caption','banner','audio'];
  const tabs = ['composition','animation','captions','banner','effects'];
  const timeline = $('#timeline-content');
  timeline.style.width = `${zoom*100}%`;
  $('#timeline-zoom').textContent = `${Math.round(zoom*100)}%`;
  $('#track-labels').innerHTML = modes.map((role,index)=>`<button data-tab="${tabs[index]}">${icon(roles[role][0])}${roles[role][1]}</button>`).join('');
  const markerCount = Math.max(5,Math.round(6*zoom));
  const step=total/markerCount;
  const tickLabel=time=>step<1?Number(time.toFixed(2)).toLocaleString('ru')+' с':formatTime(time).split('.')[0];
  $('#ruler').innerHTML = Array.from({length:markerCount},(_,index)=>`<span style="left:${index/markerCount*100}%">${tickLabel(index*step)}</span>`).join('');
  const trackClip = (role,label,start=0,end=total,index=-1) => {
    const offset = clamp(start/total,0,1)*100;
    const width = clamp((end-start)/total,0,1-offset/100)*100;
    const active=selectedClip?.role===role&&selectedClip?.index===index;
    return width>0 ? `<button type="button" class="track-clip ${role}${active?' is-selected':''}" data-layer="${role}" data-index="${index}"
      data-title="${esc(label)}" data-interval="${formatTime(start)} — ${formatTime(end)}" style="left:${offset}%;width:${width}%" title="${esc(label)} · ${formatTime(start)} — ${formatTime(end)}"
      aria-label="${esc(label)}" aria-pressed="${active}"><span class="trim-handle start" data-trim="left" aria-hidden="true"></span>
      ${role==='caption'?'':icon(roles[role][0])}<span class="clip-title">${esc(label)}</span><span class="trim-handle end" data-trim="right" aria-hidden="true"></span></button>`:'';
  };
  const records = {
    main: project.media.main?.name || (project.demo?'Горный хребет · демо':''),
    secondary: s.secondary_enabled && s.layout!=='full' ? (s.secondary_kind==='clip'?project.media.secondary?.name:
      s.secondary_kind==='webcam'?(project.media.webcam?.source?.title||project.media.webcam?.name||'Кадр веб-камеры'):
      s.secondary_kind==='photos'?(PHOTO_INSERTS.find(p=>p.id===s.photo_set)?.title||'Ковры и чистка'):sceneInfo(s.animation_preset).name+' · симуляция') : '',
    banner: s.banner_enabled ? project.media.banner?.name : '',
    audio:project.media.audio?.name,
  };
  $('#track-clips').innerHTML = modes.map(role=>`<div class="track">${role==='caption'?(s.caption_enabled?
    s.captions.map((item,index)=>trackClip(role,item.text||'Реплика',screenTime(slots,Number(item.start)),screenTime(slots,Number(item.end),false),index)).join(''):''):
    records[role]?drawWindow(role,records[role]):''}</div>`).join('');
  function drawWindow(role,label) {
    if(role==='banner'&&['auto','once'].includes(s.banner_mode))
      return slots.map((slot,i)=>trackClip(role,label,slot.start,slot.end,i)).join('');
    const interval=trackWindow(s,role,base,project.media);
    return trackClip(role,label,screenTime(slots,interval.start),screenTime(slots,interval.end));
  }
  sceneTrack=s.secondary_kind==='bounce'?$('#track-clips [data-layer="secondary"]'):null;
  const activeNode=selectedClip&&[...document.querySelectorAll('[data-layer]')].find(n=>n.dataset.layer===selectedClip.role&&Number(n.dataset.index)===selectedClip.index);
  if(activeNode) selectedClip.label=activeNode.dataset.title;
  else selectedClip=null;
  reflectTimelineSelection();
  bindIcons($('.timeline'));
  updateCursor(true);
}
function reflectTimelineSelection() {
  const selected=$('#track-selection');
  selected.hidden=!selectedClip;
  selected.textContent=selectedClip?.label||'';
  $('[data-action="undo"]').disabled=!timelineHistory.length;
  $('[data-action="redo"]').disabled=!timelineRedo.length;
  $('[data-action="snap"]').setAttribute('aria-pressed',snapping);
  document.querySelectorAll('[data-layer]').forEach(node=>{
    const state=selectedClip?.role===node.dataset.layer&&selectedClip?.index===Number(node.dataset.index);
    node.classList.toggle('is-selected',state);
    node.setAttribute('aria-pressed',state);
  });
}
function layerSnapshot() {
  return {settings:structuredClone(project.settings),secondary:project.media.secondary,banner:project.media.banner};
}
function undoTimeline(redo=false) {
  const history=redo?timelineRedo:timelineHistory;
  if (!history.length) return;
  (redo?timelineHistory:timelineRedo).push(layerSnapshot());
  const entry=history.pop();project.settings=entry.settings;
  if(entry.banner) project.media.banner=entry.banner;else delete project.media.banner;
  if(entry.secondary) project.media.secondary=entry.secondary;else delete project.media.secondary;
  renderStudio();
}
function chooseClip(node) {
  selectedClip={role:node.dataset.layer,index:Number(node.dataset.index),label:node.dataset.title};
  placement.select(selectedClip.role);
  reflectTimelineSelection();
}
function applyClipWindow(clip,interval) {
  const settings=project.settings;
  remember();
  const slots=currentSlots();
  if(clip.role==='banner'&&slots[clip.index]) {
    const others=bannerSlots({...settings,banner_events:slots.filter((_,i)=>i!==clip.index).map(b=>({
      at:b.at,source:b.source,length:b.end-b.start}))},project.media.banner,contentDuration(settings,project.media));
    const at=clamp(outputPoint(others,interval.start).content,0,contentDuration(settings,project.media));
    settings.banner_events=slots.map((slot,i)=>i===clip.index?{at,source:interval.source,length:interval.end-interval.start}:
      {at:slot.at,source:slot.source,length:slot.end-slot.start}).sort((a,b)=>a.at-b.at);
    renderStudio();return;
  }
  interval={...interval,start:outputPoint(slots,interval.start).content,end:outputPoint(slots,interval.end).content};
  if (clip.role==='caption') {
    Object.assign(settings.captions[clip.index],{start:interval.start,end:interval.end});
  } else {
    settings.timeline||={};
    settings.timeline[clip.role]=interval;
    if(clip.role==='main') settings.start=interval.source;
  }
  if (interval.end>contentDuration(settings,project.media)) settings.duration=Math.min(180,Math.ceil(interval.end*settings.fps-1e-7)/settings.fps);
  renderStudio();
  document.querySelector(`[data-layer="${clip.role}"][data-index="${clip.index}"]`)?.focus({preventScroll:true});
}
function renderStudio() {
  project.settings = {...defaults,analysis_target:30,banner_key:true,banner_softness:7,webcam_border_color:'#c4a1ff',...project.settings};
  mobileFormat(project.settings);
  $('#rename-project').textContent = project.name;
  $('#mute-button i').dataset.icon = project.settings.muted?'muted':'volume';
  $('#mute-button').setAttribute('aria-label',project.settings.muted?'Включить звук':'Выключить звук');
  save();
  if (page) return;
  renderRail();
  preview.setProject(project);
  renderPanel();
  renderTimeline();
}
function seek(value) {
  cursor = clamp(value,0,duration());
  updateCursor(true);
  if(playing)lastFrame=performance.now();
}
function togglePlay(next=!playing) {
  if (playing===next) return;
  playing=next;
  $('#play-button i').dataset.icon=playing?'pause':'play';
  $('#play-button').setAttribute('aria-label',playing?'Пауза':'Воспроизвести');
  bindIcons($('#play-button'));
  if (playing) {
    if (cursor >= duration()-.03) cursor=0;
    lastFrame=performance.now();
    animationFrame=requestAnimationFrame(animate);
  } else {
    cancelAnimationFrame(animationFrame);animationFrame=0;
  }
  updateCursor(true);
}
function animate() {
  animationFrame=0;
  if (!playing) return;
  const now=performance.now();
  cursor=preview.advanceTime(cursor,Math.max(0,now-lastFrame)/1000);
  lastFrame=now;
  if (cursor>=duration()) {
    cursor=duration();
    togglePlay(false);
  } else {
    updateCursor();
    animationFrame=requestAnimationFrame(animate);
  }
}
document.addEventListener('visibilitychange',()=>{if(document.hidden&&playing)togglePlay(false);});
function armUpload(role) {
  if (window.sdvigDesktop) {
    importNativeFiles(role);
    return;
  }
  uploadRole = role;
  importPicker.accept = accepts[role];
  importPicker.multiple = role === 'main';
  importPicker.value = '';
  importPicker.click();
}
function selectSimulation(s,preset,reroll=false) {
  if(!Object.hasOwn(GAME_INFO,preset)) return;
  const old=s.animation_preset;
  s.scene_variants||={};
  if(Object.hasOwn(GAME_INFO,old)) {
    const keys=[...Object.keys(physicsPresetDefaults(old)),'animation_seed'];
    s.scene_variants[old]=Object.fromEntries(keys.map(key=>[key,s[key]]));
  }
  const saved=s.scene_variants[preset];
  Object.assign(s,physicsPresetDefaults(preset),saved,{animation_preset:preset,reference_scene:'',scene_edition:34,
    secondary_enabled:true,secondary_kind:'bounce',layout:s.layout==='full'?'top':s.layout});
  if(!saved||reroll) s.animation_seed=newGameSeed();
}
function randomPreset(previous) {
  const options=Object.keys(animationNames).filter(k=>k!==previous);
  return options[(newGameSeed()>>>0)%options.length];
}
function importedDesign(item,crop,previous) {
  const s=item.settings;
  Object.assign(s,{layout:'top',secondary_split:44,main_zoom:100,main_pan_x:0,main_pan_y:0,
    main_crop:crop||null,main_in_front:false,placement:{},main_fit:'contain',
    main_background_mode:'black',intro_enabled:false,reaction_times:[],animation_goal:false,animation_timer:false});
  delete s.timeline?.secondary;
  selectSimulation(s,randomPreset(previous),true);
}
function chooseSimulation(preset,reroll=false) {
  remember();selectSimulation(project.settings,preset,reroll);playGame();
}
function attachAsset(destination,role,asset) {
  const settings=destination.settings;
  destination.media[role]=asset;
  if (settings.timeline) delete settings.timeline[role==='webcam'?'secondary':role];
  if (role==='main') {
    if(!destination.media.banner&&!settings.banner_opt_out){
      const included=BANNER_LIBRARY.find(b=>b.id===store.bannerPreference)||BANNER_LIBRARY.find(b=>b.library_id==='teresa-voice-v2');
      if(included)setBanner(destination,included);
    }
    if (destination.demo || !destination.name) destination.name=(asset.source?.title||asset.name.replace(/\.[^.]+$/,'')).slice(0,90);
    if (destination.demo) settings.captions=[];
    settings.main_crop=null;
    destination.demo=false;
    settings.start=0;
    settings.duration=asset.kind==='image'?14:clamp(Number(asset.duration)||14,.2,180);
  }
  if (role==='secondary') Object.assign(settings,{reference_scene:'',secondary_kind:'clip',secondary_enabled:true,secondary_fit:'contain',
    layout:settings.layout==='full'?'top':settings.layout});
  if (role==='webcam') {
    const setNewPane=settings.layout==='full';
    Object.assign(settings,{secondary_kind:'webcam',secondary_enabled:true,webcam_source_start:0,
      layout:setNewPane?'bottom':settings.layout,secondary_split:setNewPane?30:settings.secondary_split});
    if(!destination.creator&&asset.source?.author) destination.creator=asset.source.author.slice(0,65);
  }
  if (role==='banner') setBanner(destination,asset);
}
async function uploadFiles(files,role) {
  if (!files.length || busy) return;
  busy = true;
  togglePlay(false);
  toast(files.length > 1 ? 'Добавляем исходники…' : 'Добавляем локальный файл…');
  const owner = project;
  try {
    const uploaded = [];
    for (const file of files) {
      if (window.sdvigDesktop) {
        uploaded.push(await window.sdvigDesktop.importFile(file));
        continue;
      }
      const response = await fetch('/api/upload',{method:'POST',
        headers:{'Content-Type':'application/octet-stream','X-File-Name':encodeURIComponent(file.name)},body:file});
      const asset = await response.json();
      if (!response.ok) throw new Error(asset.error || 'Файл не загрузился.');
      uploaded.push(asset);
    }
    await commitUploads(uploaded,owner,role);
  } catch (error) {toast(error.message,true);} finally {busy=false;}
}
async function commitUploads(uploaded,owner,role) {
  if (!uploaded.length) return;
  for (const [index,asset] of uploaded.entries()) {
    const destination = index===0 ? owner : makeProject(asset.name.replace(/\.[^.]+$/,''));
    if (index>0) {
      const shared = {...structuredClone(owner.settings),timeline:{},captions:[],reaction_times:[]};
      Object.assign(destination.settings,shared);
      destination.creator = owner.creator;
      destination.media = {...owner.media};
      store.projects.push(destination);
    }
    if(destination.missing?.some(item=>item.role===role)) {
      destination.media[role]=asset;
      destination.missing=destination.missing.filter(item=>item.role!==role);
      continue;
    }
    const prior=destination.settings.animation_preset;
    attachAsset(destination,role,asset);
    if(role==='banner'){
      const info=await inspectBanner(asset);
      if(destination.media.banner===asset){destination.settings.banner_crop=info.crop||null;destination.settings.banner_poster=info.poster||null;if(info.key!==undefined)destination.settings.banner_key=info.key;if(info.color)destination.settings.banner_color=info.color;}
    }
    if(role==='main') importedDesign(destination,null,prior);
  }
  if (role==='main' && owner===project) analysisResult=null;
  if (owner===project) cursor=0;
  timelineHistory=[];timelineRedo=[];selectedClip=null;
  renderStudio();
  if(role==='banner'&&owner===project){
    if(currentSlots().length)playBanner();
    else toast('Клип короче 20 с. Кнопка «Поставить у курсора» добавит показ.');
  }
  if(role!=='banner'||currentSlots().length)toast(uploaded.length>1?`Добавлено проектов: ${uploaded.length}`:'Файл добавлен');
}
async function importNativeFiles(role) {
  if (busy) return;
  const owner=project;
  busy=true;
  togglePlay(false);
  try {
    await commitUploads(await window.sdvigDesktop.pickFiles(role),owner,role);
  } catch(error) {toast(error.message,true);} finally {busy=false;}
}
function openUrlDialog(role='main',draft='') {
  if (busy) return toast('Дождитесь завершения текущей операции.');
  modal(role==='webcam'?'Импорт записи Twitch':'Импорт видео по ссылке',`<form id="url-import-form" class="import-form">
    <label class="control">Ссылка на видео<input name="url" type="url" placeholder="https://…" value="${esc(draft)}" required maxlength="1600" autofocus></label>
    <label class="control">Добавить на дорожку<select name="role">
      ${[['main','Основной клип'],['secondary','Вставка'],['webcam','Камера из записи Twitch']].map(([value,label])=>
        `<option value="${value}" ${value===role?'selected':''}>${label}</option>`).join('')}</select></label>
    <p class="hint">TikTok, YouTube, Instagram и Twitch. Камера берётся из кадра записи Twitch.
      Если площадка выдаёт чистый поток, он выбирается автоматически.</p>
    <label class="check-label"><input name="allow_marked" type="checkbox"> Разрешить копию с меткой площадки, если доступна только она</label>
    ${capabilities.import?'':'<p class="hint">Для этого импорта нужен yt-dlp.</p>'}
    <div class="dialog-actions">${button('Отмена','close','subtle')}
      <button type="submit" class="button primary">${icon('download')} Скачать и добавить</button></div></form>`);
}
async function importFromUrl(form) {
  if (busy) return;
  const fields=new FormData(form);
  const role=String(fields.get('role')||'main');
  const origin=project;
  const owner=role==='main'&&project.media.main?makeProject(''):project;
  const url=String(fields.get('url')||'').trim();
  busy=true;
  togglePlay(false);
  modal('Импорт видео',`<progress aria-label="Скачивается видео"></progress>
    <p class="hint">Скачиваем видео и подбираем компоновку.</p>
    <div class="dialog-actions">${button('Свернуть','close','subtle')}</div>`);
  try {
    const asset=await api('/api/import-url',{url,role,allow_marked:fields.has('allow_marked')});
    const prior=origin.settings.animation_preset;
    attachAsset(owner,role,asset);
    if(role==='main') importedDesign(owner,null,prior);
    if(owner!==origin) {store.projects.unshift(owner);if(project===origin) project=owner;}
    if (owner===project) {
      if (role==='main') {analysisResult=null;tab='composition';}
      else tab='animation';
      cursor=0;
      timelineHistory=[];timelineRedo=[];selectedClip=null;
      setPage('');
    } else save();
    if (dialog.open) dialog.close();
    if(owner===project&&role==='main') togglePlay(true);
    toast(role==='main'?'Добавлен весь кадр исходника и новая симуляция.':asset.source?.note||'Видео добавлено.');
    if (role==='webcam' && owner===project) {
      try {
        const result=await api('/api/analyze',{id:asset.id,target:8,detect_only:true});
        if (result.webcam && owner===project) applyWebcam(result.webcam,asset);
      } catch {
        toast('Запись добавлена. Рамку камеры можно настроить вручную.');
      }
    }
  } catch(error) {
    modal('Импорт не завершён',`<p class="hint">${esc(error.message)}</p><div class="dialog-actions">
      <button class="button" data-retry-url="${esc(url)}" data-role="${esc(role)}">Изменить ссылку</button>${button('Закрыть','close','subtle')}</div>`);
  } finally {busy=false;}
}
function validLink(text) {
  try {const u=new URL(text);return ['https:','http:'].includes(u.protocol)&&/(^|\.)(tiktok\.com|youtube\.com|youtu\.be|instagram\.com|twitch\.tv)$/.test(u.hostname);}catch{return false;}
}
function pasteImport(text,role='main') {
  if(busy) return;
  openUrlDialog(role,text);
  const form=$('#url-import-form');
  if(validLink(text)&&form) form.requestSubmit();
}
async function quickImport() {
  let text='';
  try {text=String(await (window.sdvigDesktop?.readClipboard?.()??window.sdvigAndroid?.readClipboard?.()??navigator.clipboard.readText())).trim();}catch{}
  if(validLink(text)) pasteImport(text);else openUrlDialog();
}
document.addEventListener('paste',e=>{
  const text=e.clipboardData?.getData('text/plain')?.trim();
  if(!validLink(text)||busy) return;
  const target=e.target instanceof Element?e.target:document.body;
  const form=target.closest('#url-import-form');
  if(form&&target.name==='url') {e.preventDefault();target.value=text;form.requestSubmit();return;}
  if(dialog.open||target.closest('input,textarea,select,[contenteditable=true]')) return;
  e.preventDefault();pasteImport(text);
});
function setPage(next,initialExport='') {
  togglePlay(false);
  page = next;
  $('#workspace').hidden = !!next;
  inspector.hidden = !!next;
  pageRoot.hidden = !next;
  renderRail();
  if (next==='publish') publishing.open(initialExport).catch(error=>toast(error.message,true));
  else if (next==='projects') renderProjects();
  else renderStudio();
}
function createNew(name, demo=false) {
  const current = makeProject(name,demo);
  store.projects.unshift(current);
  selectProject(current.id);
}
function selectProject(projectId) {
  const item = store.projects.find(entry=>entry.id===projectId);
  if (!item) return;
  placement.select('');project=item;
  analysisResult=null;
  timelineHistory=[];timelineRedo=[];selectedClip=null;
  cursor=0;
  tab='composition';
  setPage('');
}
function renderProjects() {
  pageRoot.innerHTML = `<div class="page-inner"><header class="page-title"><div><h1>Проекты</h1><p class="hint">Исходники, настройки и пакетный экспорт.</p></div>${button('Новый проект','new-project','primary','plus')}</header>
  <div class="project-grid">${store.projects.map(item=>`<article class="project-card"><span class="platform-icon">${icon('film')}</span>
    <h2>${esc(item.name)}</h2><p class="hint">${esc(item.creator||'Без профиля')} · ${formatTime(item.settings.duration)}</p>
    <div class="project-controls"><button class="button" data-open-project="${item.id}">Открыть</button>
    <label class="check-label"><input type="checkbox" data-batch-project="${item.id}"> Выбрать</label></div></article>`).join('')}</div>
  <div class="inline-buttons">${button('Экспорт выбранных','export-projects','subtle','download')}${button('Открыть файл .sdvig','load-project','subtle','folder')+button('Открыть демо','new-demo','subtle','film')}${button('О студии','studio-about','subtle','info')}</div><p class="studio-credit">Создано при поддержке Teresa VPN</p></div>`;
  if(capabilities.platform==='android') {
    const history=document.createElement('section');history.className='panel-block';
    pageRoot.querySelector('.page-inner').append(history);
    (async function refresh(){
      if(!history.isConnected||page!=='projects')return;
      try {
        const records=await api('/api/exports'),jobs=Array.isArray(records)?records:records.exports;
        if(!history.isConnected)return;
        history.innerHTML='<h2>Файлы экспорта</h2>'+(!jobs.length?'<p class="hint">Здесь появятся готовые ролики.</p>':
          jobs.map(j=>`<article class="clip-item"><div><strong>${esc(j.name)}</strong><small>${esc(j.message||'')} · ${formatTime(j.duration||0)}</small></div>
          ${j.state==='done'?`<div class="inline-buttons"><a class="button" href="/media/export/${j.id}/short.sdvig?download=1">Проект</a>
          ${j.format==='mp4'?`<a class="button" href="/media/export/${j.id}/short.mp4?download=1">MP4</a><button class="button" data-share-export="${j.id}">Поделиться</button>`:''}</div>`:''}</article>`).join(''));
        if(jobs.some(j=>['queued','running'].includes(j.state)))setTimeout(refresh,1100);
      }catch(error){history.textContent=error.message;}
    })();
  }
  bindIcons(pageRoot);
}
function openNameDialog(mode) {
  const isPreset = mode==='preset';
  const isNew = mode==='new';
  modal(isPreset?'Сохранить пресет':isNew?'Новый проект':'Переименовать проект',`<form id="name-form" data-mode="${mode}">
    <label class="control">Название<input name="name" maxlength="90" required value="${isNew||isPreset?'':esc(project.name)}"></label>
    ${isPreset?'':`<label class="control spaced">Автор или стример<input name="creator" maxlength="65" value="${isNew?'':esc(project.creator)}"></label>`}
    <div class="dialog-actions spaced">${button('Отмена','close','subtle')}<button class="button primary">Сохранить</button></div></form>`);
}

function exportBody(item,projectOnly=false) {
  const settings=structuredClone(item.settings);mobileFormat(settings);
  const media={...item.media};
  if(!projectOnly && settings.secondary_kind!=='clip') delete media.secondary;
  return {name:item.name,creator:item.creator,profane:item.profane??null,demo:item.demo,project_only:projectOnly,
    settings,media:Object.fromEntries(Object.entries(media).map(([role,asset])=>[role,asset.id]))};
}
const openExport = () => {
  if (!project.demo && !project.media.main) return toast('Сначала добавьте исходник.',true);
  togglePlay(false);
  modal('Экспорт ролика',`<div class="summary"><span>${icon('film')} ${esc(project.name)}</span><b>${project.settings.quality}p · ${project.settings.fps} кадр/с</b></div>
    <p class="hint">MP4 для публикации. Файл .sdvig сохраняет настройки и ссылки на исходники в библиотеке программы.</p>
    <div class="dialog-actions">${button('Только проект','project-only','subtle','layers')}${(capabilities.mobileQuality===0?'<span class="hint">Кодировщик H.264 недоступен. Проверьте Android System WebView или сохраните проект.</span>':button('Экспортировать','confirm-export','primary','download')+
      (capabilities.publishing!==false?button('Экспорт и публикация','confirm-export-post','subtle','external'):''))}</div>`);
};
async function watchExport(jobId) {
  for (;;) {
    const job = await api('/api/exports/'+jobId);
    if (['done','failed'].includes(job.state) || !dialog.open || dialog.dataset.job!==jobId || page) return job;
    const label = $('#export-progress-label');
    if (label) label.textContent=job.message;
    if (Number.isFinite(job.progress)) $('#export-progress').value=job.progress;
    await sleep(900);
  }
}
async function queueOne(projectOnly,preparePost=false) {
  if(!project.demo&&!project.media.main) return toast('Сначала добавьте исходник.',true);
  togglePlay(false);
  const {id:jobId} = await api('/api/exports',exportBody(project,projectOnly));
  modal('Экспорт ролика',`<progress id="export-progress" max="100" aria-label="Идёт экспорт"></progress><p class="hint" id="export-progress-label">В очереди.</p>
    <div class="dialog-actions">${button('Свернуть','close','subtle')}</div>`);
  dialog.dataset.job=jobId;
  const job = await watchExport(jobId);
  if (job.state==='done'&&dialog.open&&dialog.dataset.job===jobId) {
    if(preparePost&&job.format==='mp4') {
      dialog.close();
      setPage('publish',jobId);
      return;
    }
    const root=`/media/export/${jobId}/`;
    modal('Экспорт готов',`<p class="hint">${esc(job.name)} · ${job.width} × ${job.height} · ${formatTime(job.duration || duration())}</p>
      ${job.format==='mp4'?`<video class="rendered-video" preload="metadata" controls playsinline poster="${job.preview?root+'preview.png':''}" src="${root}short.mp4"></video>`
      :job.preview?`<img class="rendered-video" src="${root}preview.png" alt="Кадр ролика">`:''}
      <div class="dialog-actions"><a class="button" href="${root}short.sdvig?download=1">${icon('download')} Проект .sdvig</a>
      ${job.format==='mp4'&&window.sdvigAndroid?`<button class="button" data-share-export="${jobId}">Поделиться</button>`:''}
      ${job.format==='mp4'&&capabilities.publishing!==false?`<button class="button subtle" data-post-ready="${jobId}">${icon('external')} Опубликовать</button>`:''}
      ${job.format==='mp4'?`<a class="button primary" href="${root}short.mp4?download=1">${icon('download')} Скачать MP4</a>`:''}</div>`);
  } else if (job.state==='failed') {
    if (dialog.open&&dialog.dataset.job===jobId) modal('Экспорт не завершён',`<p class="hint">${esc(job.message)}</p>`);
    else toast(job.message,true);
  }
}
function applyClip(clip) {
  const settings = project.settings;
  settings.start=clip.start;
  settings.duration=clip.duration;
  if (settings.timeline) delete settings.timeline.main;
  settings.intro_enabled=!!clip.intro;
  settings.intro_start=clip.intro?.start ?? 0;
  settings.intro_duration=clip.intro ? clamp(clip.intro.end-clip.intro.start,.2,10) : 0;
  settings.captions=analysisResult.captions.filter(row=>row.start<clip.end&&row.end>clip.start).map(row=>
    mapSpeechCue(row,t=>t-clip.start+settings.intro_duration,settings.intro_duration,clip.end-clip.start+settings.intro_duration)
  ).filter(row=>row.start<clip.duration && row.end>row.start);
  project.profane=clip.profanity?.flagged??null;
  project.settings.caption_enabled ||= settings.captions.length>0;
  cursor=0;
}
function applyWebcam(camera=analysisResult?.webcam,asset=project.media.webcam||project.media.main) {
  const box=camera?.box;
  if (!box) return toast('Устойчивая веб-камера в углах не обнаружена.',true);
  const shortest=Math.min(asset.width,asset.height);
  Object.assign(project.settings,{
    layout:project.settings.layout==='full'?'bottom':project.settings.layout,
    secondary_enabled:true,secondary_kind:'webcam',webcam_x:(box.x+box.w/2)*100,
    webcam_y:(box.y+box.h/2)*100,webcam_size:clamp(Math.max(box.w*asset.width,box.h*asset.height)*100/shortest,10,100)
  });
  tab='animation';
  renderStudio();
}
async function findWebcam() {
  const asset=project.media.webcam||project.media.main;
  if (asset?.kind!=='video') return toast('Сначала добавьте запись Twitch или видео с камерой.',true);
  if(busy) return;
  const owner=project;
  busy=true;
  toast('Ищем лицо в углах записи…');
  try {
    const result=await api('/api/analyze',{id:asset.id,target:8,detect_only:true});
    if(owner===project) applyWebcam(result.webcam,asset);
  } finally {busy=false;}
}
async function analyze(applyCamera=false) {
  if (!project.media.main || project.media.main.kind!=='video') return toast('Добавьте видео для анализа.',true);
  if (busy) return;
  busy=true;
  toast('Анализируем исходник…');
  const owner=project;
  try {
    const s=project.settings;
    const input={id:project.media.main.id,target:s.analysis_target,profanity_threshold:s.profanity_threshold,language:s.caption_language||null};
    if (owner.captionsImported && s.start===0 && s.captions.length) input.captions=s.captions;
    const result=await api('/api/analyze',input);
    if (owner!==project) return;
    analysisResult=result;
    if (applyCamera) applyWebcam();
    else {tab='analysis';renderStudio();toast(`Найдено фрагментов: ${analysisResult.clips.length}`);}
  } finally {busy=false;}
}
async function transcribe() {
  const asset=project.media.main;
  if (!asset?.has_audio) return toast('Выберите исходник со звуковой дорожкой.',true);
  if (busy) return;
  busy=true;
  toast('Распознаём речь локально…');
  const owner=project;
  try {
    const s=project.settings;
    const total=contentDuration(s,project.media);
    const window=trackWindow(s,'main',total,project.media);
    const rate=s.main_speed/100;
    const intro=s.intro_enabled?clamp(s.intro_duration,0,Math.min((window.end-window.start)*.75,asset.duration-s.intro_start)):0;
    const banner=trackWindow(s,'banner',total,project.media);
    const pauseBegin=Math.max(window.start,banner.start);
    const pauseLength=s.banner_enabled&&s.banner_mode==='pause'&&project.media.banner
      ?Math.max(0,Math.min(window.end,banner.end)-pauseBegin):0;
    const requestedDuration=Math.max(.09,Math.min(180,(window.end-window.start-intro-pauseLength)*rate));
    const result=await api('/api/transcribe',{id:asset.id,start:window.source,duration:requestedDuration,language:s.caption_language||null});
    if (owner!==project) return;
    if (!result.captions.length) return toast('В выбранном фрагменте речь не распознана.');
    const onTimeline=source=>{
      const point=window.start+intro+source/rate;
      return point+(point>=pauseBegin?pauseLength:0);
    };
    s.captions=result.captions.map(item=>mapSpeechCue(item,onTimeline,window.start,window.end))
      .filter(item=>item.end>item.start);
    s.caption_enabled=true;
    owner.captionsImported=false;
    renderStudio();
    toast(`Распознано реплик: ${result.captions.length}`);
  } finally {busy=false;}
}
async function exportBatch(items) {
  if (!items.length) return toast('Выберите готовые проекты для экспорта.',true);
  for (const item of items) await api('/api/exports',item);
  toast(`В очереди на экспорт: ${items.length}`);
  setPage(capabilities.publishing===false?'projects':'publish');
}
const publishing=createPublishing({root:pageRoot,api,toast,modal,button,close:()=>dialog.close()});

function playGame() {
  const win=trackWindow(project.settings,'secondary',contentDuration(project.settings,project.media),project.media);
  seek(screenTime(currentSlots(),win.start));renderStudio();lastFrame=performance.now();togglePlay(true);
}
function openCrop() {
  togglePlay(false);
  const source=project.media.main?.kind==='video'?$('#main-video'):$('#demo-image');
  if(!(source.videoWidth||source.naturalWidth)) return toast('Дождитесь загрузки исходника.',true);
  modal('Кадрирование исходника',`<p class="hint">Передвиньте границы рамки на исходном видео. В проект попадёт выделенная область.</p>
    <div class="crop-stage"><canvas aria-label="Границы области исходника"></canvas></div><div class="dialog-actions">
    <button class="button subtle" data-crop-full>Весь исходник</button><button class="button subtle" data-crop-top>Верхняя половина</button>
    <button class="button primary" data-crop-apply>Применить</button></div>`);
  mountCropDialog(dialog,source,sourceCrop(project.settings),rect=>{
    remember();project.settings.main_crop=rect;dialog.close();renderStudio();
  });
}
function showReferenceVideos(preset) {
  const target=window.sdvigAndroid?'':'target="_blank"';
  const scene=sceneInfo(preset);
  const items=GAME_INFO[preset]?[{title:scene.name+' · '+scene.code,url:scene.url}]:REFERENCE_VIDEOS.filter(item=>item.preset===preset);
  modal(preset==='carpet'?'Видео о чистке ковров':'Видео сцены',`<div class="reference-videos">${items.map(item=>
    `<article><strong>${esc(item.title)}</strong><div class="inline-buttons">
      <a class="button subtle" href="${esc(item.url)}" ${target} rel="noopener noreferrer">${icon('external')} Открыть видео</a>
      ${(preset==='carpet'&&!item.url.includes('pexels.com'))?`<button class="button subtle" data-reference-url="${esc(item.url)}">${icon('film')} Импорт во вставку</button>`:''}
    </div></article>`).join('')||'<p class="hint">Список видео для этой сцены пуст.</p>'}</div>`);
}
const actions = {
  'back-preview':()=>$('#workspace').scrollIntoView({block:'start'}),studio:()=>setPage(''), projects:()=>setPage('projects'), publish:()=>setPage('publish'),
  animation:()=>{tab='animation';renderStudio();},
  rename:()=>openNameDialog('rename'), 'save-preset':()=>openNameDialog('preset'), 'new-project':()=>openNameDialog('new'),
  'new-demo':()=>createNew('Высота меняет всё',true), close:()=>dialog.close(),
  'import-url':()=>openUrlDialog(), 'open-url':quickImport,'quick-import':quickImport, 'open-file':()=>{setPage('');armUpload('main');},
  safe:()=>{safe=!safe;$('#frame-guides').hidden=!safe;$('.safe-button').classList.toggle('is-active',safe);},
  play:()=>togglePlay(), 'seek-start':()=>seek(0), 'seek-end':()=>{togglePlay(false);seek(duration());},
  mute:()=>{project.settings.muted=!project.settings.muted;renderStudio();},
  'toggle-timeline':()=>{$('#workspace').classList.toggle('timeline-folded');const b=$('[data-action="toggle-timeline"]');b.setAttribute('aria-expanded',!$('#workspace').classList.contains('timeline-folded'));},
  fullscreen:()=>document.fullscreenElement?document.exitFullscreen():$('#canvas-grid').requestFullscreen(),
  'zoom-out':()=>{zoom=clamp(zoom-.25,1,3);renderTimeline();}, 'zoom-in':()=>{zoom=clamp(zoom+.25,1,3);renderTimeline();},
  undo:()=>undoTimeline(), redo:()=>undoTimeline(true),
  snap:()=>{snapping=!snapping;reflectTimelineSelection();},
  shuffle:()=>{remember();project.settings.animation_seed=newGameSeed();playGame();},
  'replay-scene':playGame,
  'scene-source':()=>window.sdvigDesktop.revealScene(sceneInfo(project.settings.animation_preset).script),
  'reload-scenes':()=>{save();location.reload();},
  'random-game':()=>chooseSimulation(randomPreset(project.settings.animation_preset),true),
  'select-main':()=>placement.select('main'),'select-secondary':()=>placement.select('secondary'),
  'reset-placement':()=>{remember();Object.assign(project.settings,{placement:{},main_zoom:100,main_pan_x:0,main_pan_y:0});renderStudio();},
  'crop-source':()=>openCrop(),
  'restore-frame':()=>{
    remember();
    const s=project.settings;
    Object.assign(s,{main_crop:null,main_fit:'contain',main_zoom:100,main_pan_x:0,main_pan_y:0,main_in_front:false});
    if(s.placement) delete s.placement.main;
    renderStudio();
  },
  'animation-videos':()=>showReferenceVideos(project.settings.animation_preset),
  'carpet-videos':()=>showReferenceVideos('carpet'),
  'studio-about':()=>modal('Teresa VPN Studio','<p>Создано Teresa VPN.</p><p class="hint">Спонсор студии — Teresa VPN.</p>'),

  'auto-design':async()=>{
    if(busy) return;
    const owner=project,asset=owner.media.main;if(!asset) return;
    busy=true;togglePlay(false);toast('Проверяем исходный кадр…');
    try {const crop=await detectSourceCrop(asset);if(project!==owner||owner.media.main!==asset)return;
      if(!crop) return toast('Граница верхнего сюжета не найдена. Можно выбрать область вручную.');
      remember();togglePlay(false);
      Object.assign(owner.settings,{main_crop:crop,main_fit:'contain'});
      renderStudio();
      toast('Верхний сюжет выделен.');}
    finally{busy=false;}
  },
  'load-project':()=>{$('#project-picker').value='';$('#project-picker').click();},
  'banner-reroll':()=>{remember();delete project.settings.banner_events;project.settings.banner_seed=newGameSeed();renderStudio();playBanner();},
  'banner-place':()=>{const at=sourceCursor();remember();project.settings.banner_mode='once';project.settings.banner_events=[{at}];renderStudio();playBanner();},
  'add-cue':()=>{const base=contentDuration(project.settings,project.media),start=Math.min(sourceCursor(),Math.max(0,base-.2));project.settings.captions.push({start:Number(start.toFixed(2)),end:Number(Math.min(base,start+2.5).toFixed(2)),text:''});project.settings.caption_enabled=true;renderStudio();inspector.querySelector('.caption-entry:last-child textarea')?.focus();},
  srt:()=>{$('#srt-picker').value='';$('#srt-picker').click();},
  transcribe,analyze,'find-webcam':findWebcam,'apply-webcam':()=>applyWebcam(),
  'add-reaction':()=>{project.settings.reaction_times.push(Number(sourceCursor().toFixed(2)));renderStudio();},
  export:openExport,'confirm-export':()=>queueOne(false),'confirm-export-post':()=>queueOne(false,true),'project-only':()=>queueOne(true),
  'batch-export':async()=>{
    const snapshots=analysisResult.clips.map((clip,index)=>{
      const original=project.settings, originalProfanity=project.profane;
      project.settings=structuredClone(original);
      applyClip(clip);
      const data=exportBody({...project,name:`${project.name} · ${index+1}`});
      project.settings=original;project.profane=originalProfanity;
      return data;
    });
    await exportBatch(snapshots);
  },
  'export-projects':()=>{
    const selected=Array.from(pageRoot.querySelectorAll('[data-batch-project]:checked')).map(node=>node.dataset.batchProject);
    return exportBatch(store.projects.filter(item=>selected.includes(item.id)&&(item.demo||item.media.main)).map(item=>exportBody(item)));
  },
};

document.addEventListener('click',async event=>{
  const control=event.target.closest('button,[data-action]');
  if (!control||control.disabled) return;
  try {
    const data=control.dataset;
    if (data.tab) {tab=data.tab;setPage('');if(matchMedia('(max-width:720px)').matches) inspector.scrollIntoView({block:'start'});}
    else if(data.shareExport) await window.sdvigAndroid.shareExport(data.shareExport);
    else if(data.roll) chooseSimulation(data.roll,true);
    else if(data.referenceUrl) openUrlDialog('secondary',data.referenceUrl);
    else if(data.retryUrl) openUrlDialog(data.role,data.retryUrl);
    else if (data.choice) {
      if (data.choice==='animation_preset') {
        chooseSimulation(data.value);
        return;
      }
      remember();project.settings[data.choice]=data.value;
      if (data.choice==='secondary_kind') {
        project.settings.reference_scene='';project.settings.secondary_enabled=true;
        if (project.settings.layout==='full') project.settings.layout='top';
      }
      if (data.choice==='layout') {project.settings.secondary_enabled=data.value!=='full';project.settings.placement={};}
      renderStudio();
    } else if (data.openNativeProject) {
      await window.sdvigDesktop.openProject(data.openNativeProject);
    } else if (data.importRole) openUrlDialog(data.importRole);
    else if (data.bannerId) {
      const asset=BANNER_LIBRARY.find(b=>b.id===data.bannerId);
      if(asset){remember();togglePlay(false);store.bannerPreference=asset.id;setBanner(project,asset);renderStudio();playBanner();}
    } else if(data.bannerJump!==undefined) playBanner(Number(data.bannerJump));
    else if (data.upload) armUpload(data.upload);
    else if (data.removeAsset) {
      if(data.removeAsset==='banner') {remember();project.settings.banner_opt_out=true;}
      delete project.media[data.removeAsset];
      if (data.removeAsset==='banner') project.settings.banner_enabled=false;
      renderStudio();
    } else if (data.deleteCue!==undefined) {
      project.settings.captions.splice(Number(data.deleteCue),1);renderStudio();
    } else if (data.removeReaction!==undefined) {
      project.settings.reaction_times.splice(Number(data.removeReaction),1);renderStudio();
    } else if (data.useClip!==undefined) {
      applyClip(analysisResult.clips[Number(data.useClip)]);renderStudio();toast('Фрагмент открыт на таймлайне');
    } else if (data.openProject) selectProject(data.openProject);
    else if (data.postReady) {dialog.close();setPage('publish',data.postReady);}
    else if (actions[data.action]) {
      if (['confirm-export','confirm-export-post','project-only'].includes(data.action)) control.disabled=true;
      try {await actions[data.action]();} finally {control.disabled=false;}
    } else if (data.publishAction) await publishing.action(data.publishAction,data);
  } catch (error) {toast(error.message,true);}
});
function setInput(element,stable) {
  const key=element.dataset.setting;
  const cue=element.dataset.cue;
  if (key) {
    const numbers = ['number','range'].includes(element.type) || key==='fps';
    const next=element.type==='checkbox'?element.checked:numbers?Number(element.value):element.value;
    if (numbers && (!element.value||!Number.isFinite(next))) return;
    if(key==='animation_seed'&&!stable) return;
    const n=key==='animation_seed'?Math.round(next):next;
    const normalized=element.type==='number'?clamp(n,Number(element.min),Number(element.max)):n;
    if(key==='animation_seed' && normalized!==project.settings[key]) remember();
    project.settings[key]=normalized;
    if(key==='banner_enabled'){
      if(normalized&&!project.media.banner){
        const preferred=BANNER_LIBRARY.find(b=>b.id===store.bannerPreference)||BANNER_LIBRARY.find(b=>b.library_id==='teresa-voice-v2');
        if(preferred)setBanner(project,preferred);
      }
      project.settings.banner_opt_out=!normalized;
    }
    if(key==='banner_mode') {
      delete project.settings.banner_events;
      if(['overlay','pause'].includes(normalized)&&!project.settings.timeline?.banner&&project.media.banner) {
        const base=contentDuration(project.settings,project.media),start=clamp(cursor,0,Math.max(0,base-.2));
        (project.settings.timeline||={}).banner={start,end:Math.min(base,start+(project.media.banner.duration||5)),source:0};
      }
    }
    if (key==='start'&&project.settings.timeline?.main) project.settings.timeline.main.source=normalized;
    if ((key==='banner_start'||key==='banner_end')&&project.settings.timeline?.banner) {
      project.settings.timeline.banner[key==='banner_start'?'start':'end']=normalized;
    }
    if (element.type==='range'&&element.parentElement.querySelector('output')) element.parentElement.querySelector('output').textContent=`${normalized}${element.dataset.suffix}`;
    save();
    if(key==='animation_seed'&&stable) {playGame();return;}
    cursor=Math.min(cursor,duration());
    if (stable&&['quality','caption_style','banner_mode','banner_enabled','particles_kind','secondary_enabled','intro_enabled','caption_enabled','main_fit','main_background_mode'].includes(key)) renderStudio();
    else {
      if (stable&&element.type==='number') {element.value=normalized;renderTimeline();}
      if (stable&&['main_speed','fps','webcam_source_start'].includes(key)&&element.type!=='number') renderTimeline();
      if (stable&&tab==='captions'&&key.startsWith('caption_')) renderPanel();
      if (stable&&key.startsWith('animation_')) paintThumbnails(inspector,project.settings);
      updateCursor(true);
    }
  }
  if (cue!==undefined) {
    const prop=element.dataset.key;
    const item=project.settings.captions[Number(cue)];
    if(prop==='text'&&element.value!==item.text) delete item.word_times;
    item[prop]=prop==='text'?element.value:Math.max(0,Number(element.value));
    save();
    if (stable) renderTimeline();
    else updateCursor(true);
  }
}
document.addEventListener('input',event=>setInput(event.target,false));
document.addEventListener('change',async event=>{
  const target=event.target;
  setInput(target,true);
  if(target.id==='banner-brand'){bannerBrand=target.value;renderPanel();return;}
  if (target.id==='preset-select'&&target.value) {
    const preset=store.presets.find(item=>item.id===target.value);
    if (preset) {
      project.settings={...project.settings,...structuredClone(preset.settings)};
      if (preset.creator) project.creator=preset.creator;
      if (!project.media.banner) project.settings.banner_enabled=false;
      if (!project.media.secondary&&project.settings.secondary_kind==='clip') project.settings.secondary_enabled=false;
      renderStudio();toast('Пресет применён');
    }
  }
  publishing.change(target).catch(error=>toast(error.message,true));
});
document.addEventListener('submit',async event=>{
  if (event.target.id==='url-import-form') {
    event.preventDefault();
    await importFromUrl(event.target);
  } else if (event.target.id==='name-form') {
    event.preventDefault();
    const form=new FormData(event.target);
    const name=String(form.get('name')||'').trim();
    if (!name) return;
    if (event.target.dataset.mode==='preset') {
      const settings=structuredClone(project.settings);
      for (const key of ['duration','start','timeline','captions','reaction_times','intro_start','intro_enabled']) delete settings[key];
      store.presets.push({id:id(),name,creator:project.creator,settings});
    } else if (event.target.dataset.mode==='new') {
      const newProject=makeProject(name);
      newProject.creator=String(form.get('creator')||'').trim();
      const preset=store.presets.findLast(item=>item.creator&&item.creator===newProject.creator);
      if (preset) {
        Object.assign(newProject.settings,structuredClone(preset.settings));
        newProject.settings.banner_enabled=false;
        if (newProject.settings.secondary_kind==='clip') newProject.settings.secondary_enabled=false;
      }
      store.projects.unshift(newProject);
      selectProject(newProject.id);
    } else {project.name=name;project.creator=String(form.get('creator')||'').trim();}
    dialog.close();
    renderStudio();
  } else {
    try {await publishing.submit(event);} catch(error){toast(error.message,true);}
  }
});
for (const eventName of ['dragover','dragleave','drop']) {
  inspector.addEventListener(eventName,event=>{
    const drop=event.target.closest('[data-upload]');
    if (!drop) return;
    event.preventDefault();
    drop.classList.toggle('drag-over',eventName==='dragover');
    if (eventName==='drop') uploadFiles(Array.from(event.dataTransfer.files),drop.dataset.upload);
  });
}
importPicker.addEventListener('change',()=>uploadFiles(Array.from(importPicker.files),uploadRole));
$('#srt-picker').addEventListener('change',async()=>{
  const [file]=$('#srt-picker').files;
  if (!file) return;
  const captions=parseSrt(await file.text());
  if (!captions.length) return toast('В файле не найдены реплики с таймкодами.',true);
  project.settings.captions=captions;
  project.captionsImported=true;
  project.settings.caption_enabled=true;
  renderStudio();
  toast(`Импортировано реплик: ${captions.length}`);
});
const timeline=$('#timeline-content');
function timelineSeek(event) {
  const bounds=timeline.getBoundingClientRect();
  seek(clamp((event.clientX-bounds.left)/bounds.width,0,1)*duration());
}
function clipWindow(clip) {
  const settings=project.settings;
  const slots=currentSlots(),base=contentDuration(settings,project.media);
  if(clip.role==='banner'&&slots[clip.index])return {...slots[clip.index]};
  const cue=clip.role==='caption'?settings.captions[clip.index]:null;
  if(clip.role==='caption'&&!cue)return null;
  const win=cue?{start:cue.start,end:Math.min(base,cue.end),source:0}:trackWindow(settings,clip.role,base,project.media);
  return {...win,start:screenTime(slots,win.start),end:screenTime(slots,win.end,!cue)};
}
function clipTargets(skip) {
  if(!snapping) return [];
  const points=[0,cursor,duration()];
  document.querySelectorAll('[data-layer]').forEach(node=>{
    const clip={role:node.dataset.layer,index:Number(node.dataset.index)};
    if (clip.role===skip.role&&clip.index===skip.index) return;
    const interval=clipWindow(clip);
    if (interval) points.push(interval.start,interval.end);
  });
  return points;
}
timeline.addEventListener('pointerdown',event=>{
  if (event.button!==0||dragClip||draggingTimeline) return;
  const node=event.target.closest('[data-layer]');
  if(!node) {
    draggingTimeline=true;
    timeline.setPointerCapture(event.pointerId);
    timelineSeek(event);
    return;
  }
  event.preventDefault();
  togglePlay(false);
  chooseClip(node);
  node.focus({preventScroll:true});
  const original=clipWindow(selectedClip);
  if(!original) return;
  dragClip={id:event.pointerId,node,clip:{...selectedClip},original,draft:original,
    mode:event.target.dataset.trim||'move',first:event.clientX,scale:duration()/timeline.clientWidth,
    scrollLeft:$('#timeline-scroll').scrollLeft,total:duration(),moved:false};
  timeline.setPointerCapture(event.pointerId);
});
timeline.addEventListener('pointermove',event=>{
  if(draggingTimeline) return timelineSeek(event);
  if(!dragClip||event.pointerId!==dragClip.id) return;
  const scroll=$('#timeline-scroll').scrollLeft-dragClip.scrollLeft;
  const pixels=event.clientX-dragClip.first+scroll;
  if(!dragClip.moved&&Math.abs(pixels)<3) return;
  dragClip.moved=true;
  const interval=adjustClip(dragClip.original,dragClip.mode,pixels*dragClip.scale,project.settings,
    project.media,dragClip.clip.role,clipTargets(dragClip.clip));
  dragClip.draft=interval;
  dragClip.node.style.left=`${interval.start/dragClip.total*100}%`;
  dragClip.node.style.width=`${(interval.end-interval.start)/dragClip.total*100}%`;
  dragClip.node.classList.add('is-moving');
  $('#track-selection').textContent=`${dragClip.clip.label} · ${formatTime(interval.start)} — ${formatTime(interval.end)}`;
});
timeline.addEventListener('pointerup',event=>{
  if(!dragClip||event.pointerId!==dragClip.id) return;
  const {clip,draft,moved,original,node}=dragClip;
  dragClip=null;
  node.classList.remove('is-moving');
  if (moved&&(draft.start!==original.start||draft.end!==original.end)) applyClipWindow(clip,draft);
  else reflectTimelineSelection();
});
timeline.addEventListener('lostpointercapture',()=>{
  draggingTimeline=false;
  if(dragClip) {dragClip=null;renderTimeline();}
});
timeline.addEventListener('focusin',event=>{
  const node=event.target.closest('[data-layer]');
  if(node) chooseClip(node);
});
document.addEventListener('keydown',event=>{
  if (page||dialog.open||event.target.closest('input,textarea,select')) return;
  if (event.altKey&&selectedClip&&['ArrowLeft','ArrowRight'].includes(event.key)) {
    event.preventDefault();
    const original=clipWindow(selectedClip);
    if(original) {
      const direction=event.key==='ArrowRight'?1:-1;
      const change=direction*(event.shiftKey?10:1)/project.settings.fps;
      const interval=adjustClip(original,'move',change,project.settings,project.media,selectedClip.role);
      if (interval.start!==original.start) applyClipWindow(selectedClip,interval);
    }
    return;
  }
  if (!window.sdvigDesktop&&(event.ctrlKey||event.metaKey)&&event.code==='KeyZ') {
    event.preventDefault();undoTimeline(event.shiftKey);return;
  }
  if(event.target.closest('button')) return;
  if (event.code==='Space') {event.preventDefault();togglePlay();}
  if (event.key==='ArrowLeft'||event.key==='ArrowRight') {event.preventDefault();seek(cursor+(event.key==='ArrowRight'?1:-1)/project.settings.fps);}
});
window.sdvigDesktop?.onCommand(command=>{
  if (command==='undo'||command==='redo') {
    if (document.activeElement?.matches('input,textarea')) {
      document.execCommand(command);
      return;
    }
    if (page||dialog.open) return;
  }
  if(command==='pending-project') {void openPendingProject();return;}
  actions[command]?.();
});
new ResizeObserver(entries=>{
  const box=entries[0].contentRect;
  const width=Math.min(box.width,box.height*9/16);
  $('#workframe').style.width=`${width}px`;
  $('#workframe').style.height=`${width*16/9}px`;
}).observe($('#canvas-grid'));
async function openDocument(document) {
    const doc=normalizeProjectFile(document);
    const resolved=await resolveProjectMedia(doc,async asset=>{
      const res=await fetch(asset.url,{headers:{Range:'bytes=0-0'}});
      try {
        if(res.status===400||res.status===404) return null;
        if(!res.ok) throw new Error('Библиотека исходников недоступна.');
        return true;
      } finally {await res.body?.cancel();}
    });
    const owner={...resolved.project,id:id(),missing:resolved.missing,modified:Date.now()};
    store.projects.unshift(owner);selectProject(owner.id);
    if(owner.missing.length) toast('Проект открыт. Выберите недостающие исходники: '+owner.missing.map(m=>m.name).join(', '));
    if(owner.settings.secondary_kind==='bounce' && !owner.missing.length) {tab='animation';renderStudio();}
}
async function openPendingProject() {
  try {
    const doc=await window.sdvigDesktop?.pendingProject?.();
    if(doc) await openDocument(doc);
  } catch(error) {toast(error.message,true);}
}
$('#project-picker').addEventListener('change',async event=>{
  const file=event.target.files[0];
  if(!file) return;
  try {await openDocument(JSON.parse(await file.text()));} catch(error) {toast(error.message,true);}
});
if(matchMedia('(max-height:600px) and (min-width:721px)').matches) {
  $('#workspace').classList.add('timeline-folded');$('[data-action="toggle-timeline"]').setAttribute('aria-expanded','false');
}
$('#frame-guides').hidden=true;
loadCaptionFonts().then(()=>{if(tab==='captions') renderPanel();updateCursor(true);}).catch(()=>toast('Встроенный шрифт недоступен. Проверьте файлы программы.',true));
renderStudio();
void openPendingProject();
api('/api/capabilities').then(value=>{capabilities=value;$('.top-publish').hidden=value.publishing===false;renderStudio();}).catch(error=>toast(error.message,true));
const url=new URL(location.href);
if (url.searchParams.get('publish_oauth')) {
  if (url.searchParams.get('publish_oauth')==='connected') toast('Аккаунт подключён');
  else toast('Подключение аккаунта не завершено',true);
  history.replaceState(null,'',url.pathname);
  setPage('publish');
}
