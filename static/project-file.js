import {migrateBanner} from './banner-time.js';
import {BANNER_LIBRARY} from './banner-library.js';
// Project documents are interchange data. Only known editing fields and local library
// references become live renderer state when opening a file from another installation.
import {defaults,physicsPresetDefaults,updateSceneSettings,migrateStudioInsert} from './editor.js';
import {GAME_INFO,resolveScene} from './games.js';
import {PHOTO_INSERTS} from './photo-inserts.js';

import {CAPTION_STYLES,CAPTION_FONTS,validWordTimes} from './captions.js';

const roles=['main','secondary','webcam','banner','audio'];
const layers=['main','secondary','banner','caption'];
const spanRoles=['main','secondary','caption','audio','banner'];
const positions=['top','center','bottom'];
const fits=['contain','cover'];
const ranges={
  duration:[.2,180],start:[0,43200],fps:[15,60],secondary_split:[15,65],
  animation_seed:[0,4294967295],animation_count:[1,10],animation_speed:[.2,4],
  animation_gravity:[.05,3],animation_spin:[-3,3],animation_ball_size:[14,220],
  animation_ring_radius:[35,130],animation_ring_count:[1,18],animation_inner_radius:[12,74],
  animation_ring_gap:[0,180],animation_ring_offset:[-360,360],animation_ring_width:[1,26],
  animation_spike_count:[3,18],animation_multiplier:[1,4],caption_size:[12,180],
  banner_seed:[0,4294967295],banner_volume:[0,100],banner_threshold:[0,100],banner_scale:[15,125],banner_start:[0,180],banner_end:[0,180],
  banner_softness:[0,40],main_zoom:[60,220],main_pan_x:[-100,100],main_pan_y:[-100,100],
  main_speed:[25,300],main_brightness:[25,175],main_contrast:[25,175],main_volume:[0,100],secondary_volume:[0,100],music_volume:[0,100],
  intro_start:[0,43200],intro_duration:[0,10],reaction_zoom:[100,250],
  webcam_x:[0,100],webcam_y:[0,100],webcam_size:[10,100],webcam_zoom:[70,300],
  webcam_border:[0,40],webcam_shift:[-100,100],webcam_source_start:[0,43200],
  particles_count:[1,55],particles_opacity:[0,100],particles_size:[10,300],profanity_threshold:[0,100],analysis_target:[1,180],photo_speed:[.5,2],
};
const integers=new Set(['fps','animation_seed','animation_count','animation_ring_count','animation_spike_count',
  'animation_multiplier','particles_count']);
const enums={
  reference_framing:['arena','full'],layout:['top','bottom','full'],secondary_kind:['bounce','photos','clip','webcam'],photo_set:['all',...PHOTO_INSERTS.map(p=>p.id)],caption_style:Object.keys(CAPTION_STYLES),
  caption_position:positions,caption_language:['','ru','en','es','uk','de','fr'],caption_font:['preset',...CAPTION_FONTS],
  banner_position:positions,banner_mode:['auto','once','overlay','pause'],main_fit:fits,secondary_fit:fits,
  main_background_mode:['black','color','blur'],particles_kind:['off','dust','confetti'],
  particles_direction:['up','down','left','right'],animation_ball_shape:['circle','triangle','square','star'],
};
const colors=['animation_color','animation_secondary_color','animation_background','caption_color','caption_background','caption_accent',
  'banner_color','main_background','webcam_background','webcam_border_color','particles_color'];
const booleans=['secondary_enabled','animation_timer','animation_goal','animation_repeat','caption_enabled','banner_enabled','banner_key',
  'banner_opt_out','main_mirror','muted','intro_enabled','main_in_front'];

function record(value) {
  return value!==null && typeof value==='object' && !Array.isArray(value);
}
function text(value,fallback,max) {
  return typeof value==='string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'').slice(0,max) : fallback;
}
function bounded(raw,fallback,min,max) {
  const n=typeof raw==='number'?raw:
    typeof raw==='string' && raw.trim() && raw.length<40 ? Number(raw):NaN;
  return Number.isFinite(n)?Math.min(max,Math.max(min,n)):fallback;
}
function choice(raw,allowed,fallback) { return allowed.includes(raw)?raw:fallback; }
function boolean(raw,fallback) { return typeof raw==='boolean'?raw:fallback; }

function readSettings(input) {
  input=updateSceneSettings({...input});
  const id=resolveScene(input.animation_preset);
  const s={...defaults,...physicsPresetDefaults(id),animation_preset:id,analysis_target:30,banner_key:true,
    banner_softness:7,main_in_front:false,timeline:{},placement:{},main_crop:null,captions:[],reaction_times:[]};
  for(const [key,[min,max]] of Object.entries(ranges)) {
    const n=bounded(input[key],s[key],min,max);
    s[key]=integers.has(key)?Math.round(n):n;
  }
  for(const [key,values] of Object.entries(enums)) s[key]=choice(input[key],values,s[key]);
  // Older project files used Inter when the selected family was missing.
  s.caption_font=choice(input.caption_font,enums.caption_font,'Inter');
  for(const key of colors) if(typeof input[key]==='string' && /^#[a-f\d]{6}$/i.test(input[key])) s[key]=input[key];
  for(const key of booleans) s[key]=boolean(input[key],s[key]);
  s.quality=input.quality===720||input.quality==='720'?'720':'1080';
  s.signature=text(input.signature,s.signature,75);
  if(typeof input.banner_poster==='string'&&input.banner_poster.length<125000&&
     (/^data:image[/]webp;base64,[A-Za-z0-9+/=]+$/.test(input.banner_poster)||BANNER_LIBRARY.some(b=>b.poster===input.banner_poster)))s.banner_poster=input.banner_poster;
  if(record(input.banner_crop)) {
    const crop=input.banner_crop,x=bounded(crop.x,0,0,.995),y=bounded(crop.y,0,0,.995);
    s.banner_crop={x,y,w:bounded(crop.w,1-x,.005,1-x),h:bounded(crop.h,1-y,.005,1-y)};
  }
  if(record(input.main_crop)) {
    const crop=input.main_crop,x=bounded(crop.x,0,0,.97),y=bounded(crop.y,0,0,.97);
    s.main_crop={x,y,w:bounded(crop.w,1-x,.03,1-x),h:bounded(crop.h,1-y,.03,1-y)};
  }
  for(const layer of layers) {
    const p=record(input.placement)&&input.placement[layer];
    if(record(p)) s.placement[layer]={x:bounded(p.x,0,-12,12),y:bounded(p.y,0,-12,12),scale:bounded(p.scale,1,.08,6)};
  }
  for(const layer of spanRoles) {
    const win=record(input.timeline)&&input.timeline[layer];
    if(!record(win)) continue;
    const start=bounded(win.start,0,0,180),end=bounded(win.end,s.duration,start,180);
    s.timeline[layer]={start,end:Math.max(start,end),source:bounded(win.source,layer==='main'?s.start:0,0,43200)};
  }
  if(Array.isArray(input.captions)) for(const c of input.captions.slice(0,500)) {
    if(!record(c)) continue;
    const start=bounded(c.start,NaN,0,43200),end=bounded(c.end,NaN,0,43200);
    if(end<=start||!Number.isFinite(start)||!Number.isFinite(end)) continue;
    const cue={start,end,text:text(c.text,'',400)};
    if(validWordTimes(c.word_times,cue.text.trim().split(/\s+/).length)) cue.word_times=c.word_times.map(([a,b])=>[a,b]);
    s.captions.push(cue);
  }
  if(Array.isArray(input.reaction_times)) for(const r of input.reaction_times.slice(0,1000)) {
    const time=bounded(record(r)?r.time:r,NaN,0,180);
    if(Number.isFinite(time)) s.reaction_times.push(time);
  }
  if(record(input.scene_variants)) {
    s.scene_variants={};
    for(const [id,variant] of Object.entries(input.scene_variants)) {
      if(!Object.hasOwn(GAME_INFO,id)||!record(variant)) continue;
      const fields={...physicsPresetDefaults(id),animation_seed:2026};
      for(const key of Object.keys(fields)) {
        if(ranges[key]) {
          const n=bounded(variant[key],fields[key],...ranges[key]);
          fields[key]=integers.has(key)?Math.round(n):n;
        } else if(colors.includes(key)&&typeof variant[key]==='string'&&/^#[a-f0-9]{6}$/i.test(variant[key])) fields[key]=variant[key];
      }
      s.scene_variants[id]=fields;
    }
  }
  if(Array.isArray(input.banner_events)) s.banner_events=input.banner_events.slice(0,16).filter(e=>record(e)&&Number.isFinite(e.at)).map(e=>({
    at:bounded(e.at,0,0,180),source:bounded(e.source,0,0,43200),length:bounded(e.length,0,0,43200)}));
  s.banner_edition=input.banner_edition===35?35:0;
  s.scene_edition=input.scene_edition>=34?34:33;
  s.reference_scene=Object.hasOwn(GAME_INFO,input.reference_scene)?input.reference_scene:'';
  return s;
}

const extensions={
  video:['.mp4','.m4v','.mov','.webm','.mkv'],image:['.png','.jpeg','.jpg','.webp','.gif','.svg'],
  audio:['.mp3','.wav','.flac','.ogg','.m4a','.aac'],
};
const sourceHosts=['tiktok.com','youtube.com','youtu.be','instagram.com','twitch.tv'];
function sourceInfo(raw) {
  if(!record(raw)) return null;
  const platform=choice(raw.platform,['tiktok','youtube','instagram','twitch'],'');
  if(!platform) return null;
  const source={platform,title:text(raw.title,'',180),author:text(raw.author,'',120),
    note:text(raw.note,'',500),watermark:text(raw.watermark,'',32),mode:text(raw.mode,'',32)};
  if(typeof raw.source_url==='string' && raw.source_url.length<=2048) try {
    const url=new URL(raw.source_url);
    if(url.protocol==='https:'&&!url.username&&!url.password&&!url.port &&
      sourceHosts.some(host=>url.hostname===host||url.hostname.endsWith('.'+host))) source.source_url=url.href;
  } catch { /* A local file can be restored without its optional source link. */ }
  return source;
}
function assetRecord(raw,role) {
  if(!record(raw) || typeof raw.id!=='string' || !/^[a-f0-9]{32}$/.test(raw.id)) throw new Error('Некорректный идентификатор исходника.');
  const packaged=role==='banner'&&BANNER_LIBRARY.find(b=>b.id===raw.id);
  if(packaged) return {...packaged};
  const allowed=role==='audio'?['audio']:role==='webcam'?['video']:['video','image'];
  if(!allowed.includes(raw.kind)) throw new Error('Исходник не подходит для дорожки.');
  const kind=raw.kind;
  const fallback=kind==='audio'?'.mp3':kind==='video'?'.mp4':'.png';
  const ext=choice(raw.extension,extensions[kind],fallback);
  const result={id:raw.id,url:'/media/upload/'+raw.id,kind,name:text(raw.name,'',180)||'Исходник'+ext,
    extension:ext,bytes:Math.round(bounded(raw.bytes,0,0,2**31)),
    width:Math.round(bounded(raw.width,0,0,100000)),height:Math.round(bounded(raw.height,0,0,100000)),
    duration:bounded(raw.duration,0,0,366*86400),has_audio:boolean(raw.has_audio,kind==='audio'),
    has_video:boolean(raw.has_video,kind!=='audio'),still:kind==='image'};
  const source=sourceInfo(raw.source);
  if(source) result.source=source;
  return result;
}

export function normalizeProjectFile(doc) {
  if(!record(doc)||doc.schema!==3||!record(doc.settings)||!record(doc.media)) throw new Error('Формат проекта не поддерживается.');
  const media={};
  for(const role of roles) if(Object.hasOwn(doc.media,role)&&doc.media[role]!=null) media[role]=assetRecord(doc.media[role],role);
  const project={schema:3,name:text(doc.name,'',100).trim()||'Импортированный проект',creator:text(doc.creator,'',65),
    demo:boolean(doc.demo,false),profane:boolean(doc.profane,null),settings:readSettings(doc.settings),media};
  migrateStudioInsert(project);migrateBanner(project,BANNER_LIBRARY);
  return project;
}

// lookup returns canonical local metadata when available. A HEAD-only lookup can
// return true. A genuinely missing file returns null; transport errors propagate.
export async function resolveProjectMedia(normalized,lookup) {
  const found=await Promise.all(Object.entries(normalized.media).map(async ([role,asset])=>{
    const result=await lookup(asset,role);
    if(result==null || result===false) return {role,missing:{role,id:asset.id,name:asset.name}};
    if(result===true) return {role,asset};
    if(result.id!==asset.id) throw new Error('Идентификатор исходника в библиотеке изменился.');
    return {role,asset:assetRecord(result,role)};
  }));
  const media={},missing=[];
  for(const item of found) {
    if(item.missing) missing.push(item.missing);
    else media[item.role]=item.asset;
  }
  return {project:{...normalized,media},missing};
}
