import {clamp} from './editor-values.js';
import {drawGame,GAME_INFO,DEFAULT_SCENE,sceneInfo,scenePalette,physicsPresetDefaults} from './games.js';
import {drawFrame,mediaPlan} from './compositor.js';
import {loadPhotoInserts} from './photo-inserts.js';
export {mainSourcePoint} from './compositor.js';

export {clamp,physicsPresetDefaults};

export const icons = {
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  layers: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 12h18M8 7h8m-8 9h5"/>',
  spark: '<path d="M12 2c.7 4.6 2.7 6.6 7 7-4.3.4-6.3 2.4-7 7-.7-4.6-2.7-6.6-7-7 4.3-.4 6.3-2.4 7-7ZM19 14v7m-3.5-3.5h7M4 15v5m-2.5-2.5h5"/>',
  caption: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M10 11H7v3h3m7-3h-3v3h3"/>',
  key: '<circle cx="9" cy="9" r="4.5"/><path d="m12 12 8 8m-4-4 2-2m0 4 2-2"/>',
  crop: '<path d="M5 2v14a3 3 0 0 0 3 3h14M2 5h14a3 3 0 0 1 3 3v14"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  send: '<path d="m22 2-7 20-4-9-9-4 20-7ZM11 13 22 2"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  upload: '<path d="M12 17V5m-4 4 4-4 4 4M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  monitor: '<rect x="2.5" y="4" width="19" height="13" rx="2.5"/><path d="M12 17v3m-4 0h8"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  scan: '<path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3M8 8h8v8H8z"/>',
  play: '<path d="m8 5 12 7-12 7V5Z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M9 5v14m6-14v14" stroke-width="3"/>',
  'skip-back': '<path d="M5 5v14m14-13-9 6 9 6V6Z"/>',
  'skip-forward': '<path d="M19 5v14M5 6l9 6-9 6V6Z"/>',
  volume: '<path d="M3 9h4l5-4v14l-5-4H3zM16 9a4 4 0 0 1 0 6m2.5-8a7 7 0 0 1 0 10"/>',
  muted: '<path d="M3 9h4l5-4v14l-5-4H3zm13 1 5 5m0-5-5 5"/>',
  maximize: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  timeline: '<rect x="2.5" y="4" width="19" height="16" rx="2.5"/><path d="M7 8v8m5-4v4m5-8v8"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4m-4 6h4m10-6h4m-4 6h4"/>',
  camera: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3"/>',
  sound: '<path d="M9 17.5V5l11-2v12M9 7l11-2"/><ellipse cx="6" cy="17.5" rx="3" ry="2.5"/><ellipse cx="17" cy="15.5" rx="3" ry="2.5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  settings: '<path d="M4 7h16M4 17h16M8 4v6m8 4v6"/>',
  scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="m8 8 12 12M8 16 20 4"/>',
  shuffle: '<path d="M3 6h3c4 0 6 12 11 12h4m-4-4 4 4-4 4M3 18h3c1.6 0 2.8-1.7 4-4m3-4c1.2-2.3 2.4-4 4-4h4m-4-4 4 4-4 4"/>',
  youtube: '<rect x="3" y="6" width="18" height="12" rx="3"/><path d="m10 9 5 3-5 3z" fill="currentColor" stroke="none"/>',
  tiktok: '<path d="M13 15V4h3c.3 2.6 2 4 5 4v3c-2 0-3.6-.6-5-1.6v5.8A5 5 0 1 1 11 10v3a2 2 0 1 0 2 2Z" fill="currentColor" stroke="none"/>',
  instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.6 6.5h.1"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11h14V8m-9 4h4"/>',
  external: '<path d="M13 4h7v7m0-7-8 8m4 1v6H5V8h6"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4m8-4v4"/>',
  link: '<path d="M10 13a4 4 0 0 0 6 .5l4-4a4 4 0 1 0-5.7-5.7L12 6m2 5a4 4 0 0 0-6-.5l-4 4a4 4 0 1 0 5.7 5.7L12 18"/>',
  undo: '<path d="M9 15 4 10l5-5M4 10h10a6 6 0 0 1 6 6v3"/>',
  redo: '<path d="m15 15 5-5-5-5m5 5H10a6 6 0 0 0-6 6v3"/>',
  magnet: '<path d="M3 7v7a9 9 0 0 0 18 0V7h-5v7a4 4 0 0 1-8 0V7H3Zm0 4h5m8 0h5"/>',
  playhead: '<path d="M6 4h12v5l-6 5-6-5V4Zm6 10v7"/>',
};
export function bindIcons(root = document) {
  root.querySelectorAll('i[data-icon]').forEach(node => {
    const name = node.dataset.icon;
    if (node.dataset.drawn === name) return;
    node.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || ''}</svg>`;
    node.dataset.drawn = name;
  });
}
export const icon = name => `<i data-icon="${name}"></i>`;
export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));
export const formatTime = seconds => {
  const ms = Math.floor(Math.max(0, seconds) * 1000 + 0.1);
  return `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(Math.floor(ms / 10) % 100).padStart(2, '0')}`;
};
export const sleep = delay => new Promise(resolve => setTimeout(resolve,delay));

export function parseSrt(text) {
  const timestamp = value => {
    const parts = value.replace(',', '.').split(':').map(Number);
    return parts.reduce((total, part) => total * 60 + part, 0);
  };
  const pattern = /((?:\d{1,3}:)?\d{2}:\d{2}[.,]\d{3})\s*-->\s*((?:\d{1,3}:)?\d{2}:\d{2}[.,]\d{3})/;
  return text.replace(/^\uFEFF/, '').replace(/\r/g, '').trim().split(/\n\s*\n/).flatMap(block => {
    const rows = block.split('\n');
    const index = rows.findIndex(row => pattern.test(row));
    if (index < 0) return [];
    const [, first, last] = rows[index].match(pattern);
    const start = timestamp(first);
    const end = timestamp(last);
    const line = rows.slice(index + 1).join('\n').replace(/<[^>]*>/g, '').trim();
    return line && end > start ? [{ start, end, text: line }] : [];
  }).slice(0, 500);
}

export const animationNames=Object.fromEntries(Object.entries(GAME_INFO).map(([id,scene])=>[id,scene.name]));

const palette32={
  glass_delta:["#83bbc1","#ffb26a"],
  stack_depth:["#f3f7ff","#507dcf"],
  aperture_wave:["#e392a3","#917bee"],
  bloom_split:["#68e7ed","#f7a559"],
  spike_molt:["#efc982","#7df0ce"],
  radial_sweep:["#fcdd92","#b75cee"],
  chord_weave:["#92d8c4","#f59b51"],
  vortex:["#f3bd8a","#a675e3"],
  cascade:["#bee3ee","#f1b991"],
  gate_carousel:["#edeac5","#6dcfbd"],
  maze_sprint:["#93cad7","#e7a26c"],
  chronorings:["#9b82d5","#e6e8ca"],
  comet_gates:["#65c6c3","#e9e3a9"],
  pressure_race:["#d7ebe9","#6ce3c3"],
  claw_press:["#cfe9fe","#b58cfa"],
  layered_arcs:["#e59c80","#86dbbb"],
  cone_press:["#d9ecf2","#71f2b9"],
  petal_press:["#ded0fd","#f0a881"],
  gate_press:["#e0f2ff","#9fe7b8"],
  jaw_press:["#f7dcbe","#f48faa"],
  chord_growth:["#a7c7e2","#7ce9d4"],
  chromatic_echo:["#a2ceae","#9b70db"],
};
export function updateSceneSettings(settings) {
  if(!Object.hasOwn(palette32,settings.animation_preset)||settings.scene_edition>=33) return settings;
  const old=palette32[settings.animation_preset];
  const next=scenePalette(settings.animation_preset);
  for(const [i,key] of ['animation_color','animation_secondary_color'].entries()) {
    if(settings[key]===old[i]) settings[key]=next[i];
  }
  if(settings.animation_goal===true && settings.animation_timer===true) {
    settings.animation_goal=false;settings.animation_timer=false;
  }
  if(settings.animation_background==='#000000') settings.animation_background=sceneInfo(settings.animation_preset).background||'#000000';
  settings.scene_edition=33;
  return settings;
}

// Old studio catalog footage can be identified by its explicit preset tag. User imports have no tag.
export function migrateStudioInsert(item) {
  const s=item.settings;
  if (!s) return;
  updateSceneSettings(s);
  if(s.secondary_kind==='clip' && Object.hasOwn(GAME_INFO,s.reference_scene)) {
    const preset=s.reference_scene;
    // In 3.3 choosing a different video changed the preset ID but left the old palette behind.
    const inherited=Object.keys(GAME_INFO).some(id=>id!==preset && scenePalette(id).every((tone,i)=>
      tone===s[i?'animation_secondary_color':'animation_color']));
    if(s.animation_preset!==preset || inherited) {
      const visual=physicsPresetDefaults(preset);
      Object.assign(s,{animation_color:visual.animation_color,animation_secondary_color:visual.animation_secondary_color,
        animation_background:visual.animation_background});
    }
    s.animation_preset=preset;
    s.secondary_kind='bounce';
    if(item.media) delete item.media.secondary;
    if(item.missing) item.missing=item.missing.filter(asset=>asset.role!=='secondary');
  }
  // 3.3 kept the last catalog video attached when the user switched back to scripts.
  if(!(s.scene_edition>=34) && s.secondary_kind==='bounce' && item.media?.secondary) {
    const url=item.media.secondary.source?.source_url;
    if(url && Object.values(GAME_INFO).some(scene=>scene.url===url)) {
      delete item.media.secondary;
      if(item.missing) item.missing=item.missing.filter(asset=>asset.role!=='secondary');
    }
  }
  if(s.animation_preset==='pressure_race' && !(s.scene_edition>=34) && s.animation_speed===1) s.animation_speed=1.5;
  s.reference_scene='';
  s.scene_edition=34;
}

export const defaults = {
  duration: 14, start: 0, fps: 30, quality: '1080',
  layout: 'top', secondary_enabled: true, secondary_kind: 'bounce', secondary_split: 43,
  animation_preset: DEFAULT_SCENE, ...physicsPresetDefaults(DEFAULT_SCENE), animation_seed: 2026, animation_timer:false, animation_goal:false, animation_repeat:false, scene_edition:34, reference_scene:'', reference_framing:'arena',
  caption_enabled: true, caption_style: 'pill', caption_position: 'bottom', caption_color: '#ffffff',
  caption_background: '#000000', caption_size: 65, caption_language: '', caption_font: 'preset', caption_accent:'',
  banner_enabled: false, banner_edition:35, banner_color: '#00ff00', banner_threshold: 38, banner_position: 'center',
  banner_scale: 90, banner_mode: 'auto', banner_volume: 100, banner_seed: 197903, banner_start: 0, banner_end: 5,
  main_zoom: 100, main_mirror: false, main_fit: 'contain', main_pan_x: 0, main_pan_y: 0,
  main_speed: 100, main_brightness: 100, main_contrast: 100, main_volume: 100, secondary_volume: 0, music_volume: 45,
  main_background_mode: 'black', main_background: '#000000', secondary_fit:'contain', photo_set:'all', photo_speed:1,
  muted: false, intro_enabled: false, intro_start: 0, intro_duration: 2, reaction_times: [],
  reaction_zoom: 126, webcam_x: 83, webcam_y: 20, webcam_size: 32, webcam_zoom: 100,
  webcam_border: 0, webcam_shift: 0, webcam_background: '#000000', webcam_border_color:'#ffffff', webcam_source_start:0,
  particles_kind: 'off', particles_count: 20, particles_opacity: 45, particles_color: '#ffffff',
  particles_size: 100, particles_direction: 'down',
  signature: '', profanity_threshold: 15,
};

// Keep one poster per card. A reroll updates that card without seeking the live playhead.
const scenePosters=new Map();
export function paintThumbnails(container,current) {
  for(const canvas of container.querySelectorAll('canvas[data-animation]')) {
    const preset=canvas.dataset.animation;
    const settings={...physicsPresetDefaults(preset),animation_seed:17491};
    const variant=preset===current?.animation_preset?current:current?.scene_variants?.[preset];
    if(variant) for(const field of Object.keys(settings)) {
      if(variant[field]!==undefined) settings[field]=variant[field];
    }
    settings.animation_preset=preset;
    const key=JSON.stringify(settings);
    let entry=scenePosters.get(preset);
    if(entry?.key!==key) {
      const poster=document.createElement('canvas');poster.width=canvas.width;poster.height=canvas.height;
      drawGame(poster.getContext('2d'),settings,GAME_INFO[preset]?.previewTime||2.35,0,0,poster.width,poster.height,{thumbnail:true});
      entry={key,poster};scenePosters.set(preset,entry);
    }
    canvas.getContext('2d').drawImage(entry.poster,0,0);
  }
}

export function createPreview(elements) {
  const {main,secondary,banner,webcam,demo,secondaryImage,bannerImage,canvas}=elements;
  const audio=new Audio(),voice=new Audio();
  main.preservesPitch=false;
  const players={main,secondary,webcam,banner,voice,audio};
  const ctx=canvas.getContext('2d',{alpha:false});
  let state, time=0, playing=false, photos, pendingPhotos;
  const running=new WeakSet();
  function advanceTime(from,delta) {
    const next=from+delta;
    if(!state?.settings.banner_enabled || state.media.banner?.kind!=='video' || banner.error) return next;
    const plan=mediaPlan(state,from);
    const slot=plan.sponsorWindow;
    if(!slot) return next;
    // Even a long UI frame must enter the next break at its first sample.
    if(!plan.pause) return Math.min(next,slot.start);
    // A sponsor break plays once with sound. During a cold seek or buffering let
    // the decoded video drive its clock, so a slow phone still plays the whole break.
    if(banner.seeking || banner.readyState<2) return from;
    if(banner.ended || banner.currentTime>=banner.duration-.012) return slot.end;
    if(banner.paused) return from;
    return Math.min(slot.end,from+Math.max(0,banner.currentTime-plan.banner.source));
  }
  function source(el,url='') {
    if(el.dataset.src===url) return;
    running.delete(el);
    el.dataset.src=url;
    if(url) el.src=url;
    else {el.pause?.();el.removeAttribute('src');el.load?.();}
  }
  function setProject(project) {
    state=project;
    if(project.settings.secondary_kind==='photos'&&!pendingPhotos) {
      pendingPhotos=loadPhotoInserts().then(loaded=>{photos=loaded;frame(time,playing);}).catch(()=>{pendingPhotos=null;});
    }
    for(const [role,el] of Object.entries(players)) {
      if(role==='voice'){source(el,project.media.banner?.audio_url||'');continue;}
      const asset=role==='secondary'&&project.settings.secondary_kind!=='clip'?null:project.media[role]||(role==='webcam'&&project.settings.secondary_kind==='webcam'?project.media.main:null);
      source(el,asset&&asset.kind!=='image'?asset.url:'');
    }
    source(demo,project.media.main?.kind==='image'?project.media.main.url:project.demo?'/media/ridge.png':'');
    source(secondaryImage,project.media.secondary?.kind==='image'?project.media.secondary.url:'');
    source(bannerImage,project.media.banner?.kind==='image'?project.media.banner.url:'');
    frame(time,playing);
  }
  function frame(current,run,reposition=false) {
    if(!state) return;
    time=current;playing=run;
    const p=mediaPlan(state,current),s=state.settings;
    main.muted=audio.muted=!!s.muted||p.pause;
    banner.volume=clamp((s.banner_volume??100)/100,0,1);
    voice.volume=banner.volume;voice.muted=!!s.muted;
    banner.muted=!!s.muted||banner.volume===0||!!state.media.banner?.audio_url;
    main.volume=clamp((s.main_volume??100)/100,0,1);audio.volume=clamp((s.music_volume??45)/100,0,1);
    secondary.volume=clamp((s.secondary_volume??0)/100,0,1);
    secondary.muted=!!s.muted||p.pause||secondary.volume===0;
    for(const [role,el] of Object.entries(players)) {
      const slot=role==='voice'?p.banner:p[role];
      const active=slot.active && (role!=='secondary'||s.secondary_kind==='clip') &&
        (role!=='voice'||!Number.isFinite(el.duration)||slot.source<el.duration);
      if(!active||!el.dataset.src) {running.delete(el);if(!el.paused) el.pause();continue;}
      if(el.readyState<1) continue;
      const target=clamp(slot.source,0,Number.isFinite(el.duration)?Math.max(0,el.duration-.001):slot.source);
      const advance=run&&!slot.held;
      if(el.playbackRate!==slot.rate) el.playbackRate=slot.rate;
      const entering=advance&&!running.has(el);
      const ownsClock=role==='banner'&&p.pause&&advance;
      const repositioning=entering||reposition;
      const tolerance=advance && !repositioning ? 0.16 : 0.008;
      if((repositioning||(!ownsClock&&!el.seeking))&&Math.abs(el.currentTime-target)>tolerance) el.currentTime=target;
      if(advance) {
        running.add(el);
        if(el.paused&&!el.ended) el.play().catch(()=>{});
      } else {
        running.delete(el);
        if(!el.paused) el.pause();
      }
    }
    return drawFrame(ctx,state,current,{
      main:state.media.main?.kind==='video'?main:demo,
      secondary:state.media.secondary?.kind==='image'?secondaryImage:secondary,
      webcam,photos,banner:state.media.banner?.kind==='image'?bannerImage:banner
    });
  }
  const refresh=()=>frame(time,playing);
  for(const el of Object.values(players)) for(const e of ['loadedmetadata','loadeddata','seeked']) el.addEventListener(e,refresh);
  for(const el of [demo,secondaryImage,bannerImage]) el.addEventListener('load',refresh);
  return {setProject,frame,advanceTime};
}
