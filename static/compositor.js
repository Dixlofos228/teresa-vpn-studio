import {clamp} from './editor-values.js';
import {bannerSlots,outputPoint,screenTime} from './banner-time.js';
import {contentDuration, trackWindow} from './timeline.js';
import {REFERENCES_BY_PRESET} from './reference-collection.js';
import {drawGame} from './games.js';
import {captionLayout,drawCaption} from './captions.js';
import {drawPhotoInsert} from './photo-inserts.js';

export const W=1080, H=1920;
const anchor = value => ({top:.18,center:.5,bottom:.82})[value] ?? .5;
const inside = (window,t) => t>=window.start && t<window.end;
const box = (x,y,w,h) => ({x,y,w,h});

export function mainSourcePoint(s,asset,win,pause,time) {
  const elapsed=Math.max(0,time-win.start);
  const rate=Number(s.main_speed)/100||1;
  const introStart=clamp(Number(s.intro_start)||0,0,Math.max(0,(asset?.duration||0)-1/s.fps));
  const introLimit=Math.min((win.end-win.start)*.75,Math.max(0,(asset?.duration||0)-introStart));
  const introDuration=s.intro_enabled&&asset?.kind==='video'?clamp(Number(s.intro_duration)||0,0,introLimit):0;
  const holdStart=Math.max(win.start,pause?.start??Infinity);
  const holdEnd=Math.min(win.end,pause?.end??-Infinity);
  const held=holdEnd>holdStart&&time>=holdStart&&time<holdEnd;
  const clock=elapsed-(holdEnd>holdStart?clamp(time-holdStart,0,holdEnd-holdStart):0);
  const intro=clock<introDuration;
  return {active:inside(win,time),held,intro,rate:intro?1:rate,source:intro?introStart+clock:win.source+Math.max(0,clock-introDuration)*rate};
}

export function mediaPlan(project,time) {
  const {settings:s,media}=project;
  const duration=contentDuration(s,media);
  const slots=bannerSlots(s,media.banner,duration);
  const output=clamp(time,0,Math.max(0,screenTime(slots,duration)-1e-7));
  const clock=outputPoint(slots,output);
  const now=Math.min(clock.content,duration-1e-7);
  const automatic=s.banner_mode==='auto'||s.banner_mode==='once';
  const at=role=>trackWindow(s,role,duration,media);
  const b=at('banner');
  const main=mainSourcePoint(s,media.main,at('main'),s.banner_enabled&&media.banner&&s.banner_mode==='pause'?b:null,now);
  function segment(win,enabled,asset,loop=false,offset=0) {
    let source=win.source+Math.max(0,now-win.start)+offset;
    if(loop&&asset?.duration>0) source%=asset.duration;
    return {active:!!enabled&&inside(win,now),source,rate:1,held:false};
  }
  const sw=at('secondary');
  const show=s.layout!=='full'&&s.secondary_enabled;
  const secondary=segment(sw,show,media.secondary,s.secondary_kind==='clip');
  const separate=media.webcam;
  const webcam=separate?segment(sw,show&&s.secondary_kind==='webcam',separate,false,Number(s.webcam_source_start)||0)
    :{...main,active:main.active&&secondary.active&&s.secondary_kind==='webcam'};
  const banner=automatic
    ? {active:!!clock.slot,source:clock.slot?clock.slot.source+output-clock.slot.start:0,held:false,rate:1}
    : segment(b,s.banner_enabled&&media.banner,media.banner);
  const sponsorWindow=automatic ? clock.slot||slots.find(slot=>slot.start>output)
    : s.banner_enabled&&s.banner_mode==='pause'&&output<b.end ? b : null;
  const pause=!!(banner.active&&(automatic||s.banner_mode==='pause'));
  const audio=segment(at('audio'),media.audio,media.audio);
  if(pause) {main.held=true;secondary.held=true;webcam.held=true;audio.held=true;}
  const cue=!pause&&s.caption_enabled&&inside(at('caption'),now)?s.captions?.find(c=>c.start<=now&&c.end>now&&c.text):null;
  return {now,main,secondary,secondaryDuration:sw.source+sw.end-sw.start,webcam,banner,pause,sponsorWindow,audio,cue};
}

export function sourceCrop(settings) {
  const c=settings.main_crop||{};
  const x=clamp(Number(c.x)||0,0,.97), y=clamp(Number(c.y)||0,0,.97);
  return box(x,y,clamp(Number(c.w)||1,.03,1-x),clamp(Number(c.h)||1,.03,1-y));
}

function transformed(rect,settings,role) {
  const value=settings.placement?.[role]||{};
  const k=clamp(Number(value.scale)||1,.08,6);
  const dx=Number(value.x)||0, dy=Number(value.y)||0;
  return box(rect.x+rect.w*(1-k)/2+dx*W,rect.y+rect.h*(1-k)/2+dy*H,rect.w*k,rect.h*k);
}
export function frameGeometry(ctx,project,time,plan=mediaPlan(project,time)) {
  const s=project.settings;
  const sh=s.layout!=='full'&&s.secondary_enabled?H*clamp(s.secondary_split,15,65)/100:0;
  const mainTop=s.layout==='bottom'?sh:0, mh=H-sh;
  const mainZoom=(Number(s.main_zoom)||100)/100;
  const main=box(W*(1-mainZoom)/2+W*(s.main_pan_x||0)/200,mainTop+mh*(1-mainZoom)/2+mh*(s.main_pan_y||0)/200,W*mainZoom,mh*mainZoom);
  const secondary=box(0,s.layout==='bottom'?0:mh,W,sh);
  const ct=captionLayout(ctx,s,plan.cue,W,mh*.86);
  const caption=box((W-ct.w)/2,mainTop+clamp(mh*anchor(s.caption_position)-ct.h/2,0,Math.max(0,mh-ct.h)),ct.w,ct.h);
  const ba=project.media.banner;
  const crop=s.banner_crop||ba?.content_rect||entire;
  const bw=(ba?.width||W)*crop.w,bh=(ba?.height||W/3)*crop.h;
  const ratio=Math.min(W/bw,H*.65/bh)*(Number(s.banner_scale)||55)/100;
  const banner=box((W-bw*ratio)/2,clamp(H*anchor(s.banner_position)-bh*ratio/2,0,Math.max(0,H-bh*ratio)),bw*ratio,bh*ratio);
  const rects={main,secondary,banner,caption};
  for(const role of Object.keys(rects)) rects[role]=transformed(rects[role],s,role);
  return {rects,ct};
}
export function layerOrder(s) {
  return s.main_in_front?['secondary','main','banner','caption']:['main','secondary','banner','caption'];
}
function dimensions(src) {
  return [src?.videoWidth||src?.naturalWidth||src?.displayWidth||src?.width||0,src?.videoHeight||src?.naturalHeight||src?.displayHeight||src?.height||0];
}
const entire=box(0,0,1,1);
function fitted(ctx,src,r,crop=entire,fit='cover',zoom=1,mirror=false) {
  const [w,h]=dimensions(src);
  if(!w||!h||!r.w||!r.h||src.readyState<2) return;
  const a=w*crop.w,b=h*crop.h;
  const scale=(fit==='contain'?Math.min(r.w/a,r.h/b):Math.max(r.w/a,r.h/b))*zoom;
  ctx.save();
  ctx.beginPath();ctx.rect(r.x,r.y,r.w,r.h);ctx.clip();
  ctx.translate(r.x+r.w/2,r.y+r.h/2);if(mirror) ctx.scale(-1,1);
  ctx.drawImage(src,crop.x*w,crop.y*h,a,b,-a*scale/2,-b*scale/2,a*scale,b*scale);
  ctx.restore();
}
const keySurfaces=new WeakMap();
function keyed(ctx,source,s,crop) {
  const [w,h]=dimensions(source);
  if(!w||!h||source.readyState<2) return null;
  if(!s.banner_key) return source;
  const ratio=Math.min(1,ctx.canvas.width/(w*crop.w));
  let item=keySurfaces.get(ctx);
  if(!item) {
    const canvas=document.createElement('canvas');
    item={canvas,buffer:canvas.getContext('2d',{willReadFrequently:true})};
    keySurfaces.set(ctx,item);
  }
  const cacheKey=[source.currentSrc||source.src,source.currentTime??'',s.banner_color,s.banner_threshold,s.banner_softness,ratio,crop.x,crop.y,crop.w,crop.h].join('|');
  const reusable=source.tagName==='IMG'||Number.isFinite(source.currentTime);
  if(reusable&&item.last===source&&item.key===cacheKey) return item.canvas;
  const {canvas,buffer}=item;
  const dw=Math.max(1,Math.round(w*crop.w*ratio)),dh=Math.max(1,Math.round(h*crop.h*ratio));
  if(canvas.width!==dw||canvas.height!==dh) {canvas.width=dw;canvas.height=dh;}
  buffer.clearRect(0,0,dw,dh);buffer.drawImage(source,crop.x*w,crop.y*h,crop.w*w,crop.h*h,0,0,dw,dh);
  const frame=buffer.getImageData(0,0,dw,dh), data=frame.data;
  const [red,green,blue]=[1,3,5].map(i=>parseInt((s.banner_color||'#00ff00').slice(i,i+2),16));
  const low=(s.banner_threshold??38)*4.416, edge=Math.max(1,(s.banner_softness??7)*3);
  const inner=low*low,outer=(low+edge)**2;
  for(let i=0;i<data.length;i+=4) {
    const distance=(data[i]-red)**2+(data[i+1]-green)**2+(data[i+2]-blue)**2;
    if(distance<=inner)data[i+3]=0;
    else if(distance<outer)data[i+3]*=(Math.sqrt(distance)-low)/edge;
  }
  buffer.putImageData(frame,0,0);item.last=source;item.key=cacheKey;
  return canvas;
}
function camera(ctx,source,s,r,react) {
  const [w,h]=dimensions(source);
  ctx.fillStyle=s.webcam_background;ctx.fillRect(r.x,r.y,r.w,r.h);
  if(!w||!h) return;
  const fh=r.h*.83,fw=Math.min(r.w*.78,fh*16/9);
  const dest=box(r.x+(r.w-fw)*(.5+.42*s.webcam_shift/100),r.y+(r.h-fh)/2,fw,fh);
  const region=Math.min(w,h)*s.webcam_size/100;
  const scale=Math.max(fw,fh)/region*s.webcam_zoom/100*react;
  const cw=Math.min(1,fw/(scale*w)),ch=Math.min(1,fh/(scale*h));
  fitted(ctx,source,dest,box(clamp(s.webcam_x/100-cw/2,0,1-cw),clamp(s.webcam_y/100-ch/2,0,1-ch),cw,ch));
  if(s.webcam_border) {ctx.lineWidth=s.webcam_border;ctx.strokeStyle=s.webcam_border_color;ctx.strokeRect(dest.x,dest.y,fw,fh);}
}
function decoration(ctx,s,now) {
  if(s.particles_kind&&s.particles_kind!=='off') {
    ctx.save();ctx.fillStyle=s.particles_color;ctx.globalAlpha=s.particles_opacity/100;
    const [dx,dy]=({up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]})[s.particles_direction]||[0,1];
    for(let i=0;i<s.particles_count;i++) {
      const delta=2*now*(25+i%34), x=((i*274+dx*delta)%W+W)%W, y=((i*382+dy*delta)%H+H)%H;
      const k=s.particles_size/50;
      if(s.particles_kind==='confetti') ctx.fillRect(x,y,(4+i%7)*k,(7+i%12)*k);
      else {ctx.beginPath();ctx.arc(x,y,(1.3+i%4)*k,0,Math.PI*2);ctx.fill();}
    }
    ctx.restore();
  }
  if(s.signature) {
    ctx.save();ctx.font='700 42px sans-serif';ctx.fillStyle='#fff';ctx.shadowColor='#111';ctx.shadowBlur=4;
    ctx.fillText(s.signature,48,94,W-96);ctx.restore();
  }
}
const blurBuffers=new WeakMap();
function blurBackdrop(ctx) {
  const {width,height}=ctx.canvas;
  let buffer=blurBuffers.get(ctx);
  if(!buffer){buffer=document.createElement('canvas');blurBuffers.set(ctx,buffer);}
  const w=Math.max(2,Math.round(width/22)),h=Math.max(2,Math.round(height/22));
  if(buffer.width!==w||buffer.height!==h){buffer.width=w;buffer.height=h;}
  buffer.getContext('2d').drawImage(ctx.canvas,0,0,w,h);
  ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.imageSmoothingEnabled=true;
  ctx.filter='blur('+Math.max(2,width*.012)+'px) brightness(.68)';
  ctx.drawImage(buffer,-width*.035,-height*.035,width*1.07,height*1.07);ctx.restore();
}
export function drawFrame(ctx,project,time,sources={}) {
  const s=project.settings,plan=mediaPlan(project,time);
  let activeScene=null;
  const {rects,ct}=frameGeometry(ctx,project,time,plan);
  const strength=Math.max(0,...(s.reaction_times||[]).map(t=>{const d=plan.now-Number(t.time??t);return Math.min(d/.17,(.68-d)/.51);}));
  const react=1+strength*((s.reaction_zoom||126)/100-1);
  ctx.save();ctx.setTransform(ctx.canvas.width/W,0,0,ctx.canvas.height/H,0,0);
  ctx.fillStyle='#000';ctx.fillRect(0,0,W,H);
  for(const role of layerOrder(s)) {
    const r=rects[role];
    if(role==='main'&&plan.main.active&&(project.media.main||project.demo)) {
      ctx.save();
      ctx.fillStyle=s.main_background_mode==='color'?s.main_background:'#000';ctx.fillRect(r.x,r.y,r.w,r.h);
      const crop=sourceCrop(s);
      if(s.main_fit==='contain'&&s.main_background_mode==='blur') {
        ctx.filter='blur('+Math.max(2,ctx.canvas.width*.018)+'px) brightness(.58)';
        fitted(ctx,sources.main,r,crop,'cover',1.1);
      }
      ctx.filter=(plan.main.intro?'grayscale(1) ':'')+'brightness('+(s.main_brightness??100)+'%) contrast('+(s.main_contrast??100)+'%)';
      fitted(ctx,sources.main,r,crop,s.main_fit,react,s.main_mirror);ctx.restore();
    }
    if(role==='secondary'&&plan.secondary.active&&r.h>0) {
      ctx.save();ctx.beginPath();ctx.rect(r.x,r.y,r.w,r.h);ctx.clip();
      if(s.secondary_kind==='bounce') {
        const state=drawGame(ctx,s,plan.secondary.source,r.x,r.y,r.w,r.h,{duration:plan.secondaryDuration});
        activeScene=state.c.id;
      }
      else if(s.secondary_kind==='photos') drawPhotoInsert(ctx,s,plan.secondary.source,r.x,r.y,r.w,r.h,sources.photos);
      else if(s.secondary_kind==='webcam'&&plan.webcam.active) camera(ctx,sources.webcam||sources.main,s,r,react);
      else if(s.secondary_kind==='clip') {
        ctx.fillStyle='#000';ctx.fillRect(r.x,r.y,r.w,r.h);
        const reference=REFERENCES_BY_PRESET[s.reference_scene];
        const crop=reference&&s.reference_framing!=='full'?reference.crop:entire;
        fitted(ctx,sources.secondary,r,crop,s.secondary_fit);
      }
      ctx.restore();
    }
    if(role==='banner') {
      decoration(ctx,s,plan.now);
      if(plan.pause) blurBackdrop(ctx);
      if(plan.banner.active&&sources.banner) {
        const crop=s.banner_crop||project.media.banner?.content_rect||entire;
        fitted(ctx,keyed(ctx,sources.banner,s,crop),r,s.banner_key?entire:crop,'contain');
      }
    }
    if(role==='caption'&&plan.cue) {
      ctx.save();ctx.translate(r.x,r.y);ctx.scale(r.w/ct.w,r.h/ct.h);
      drawCaption(ctx,s,plan.cue,plan.now,ct);
      ctx.restore();
    }
  }
  ctx.restore();
  return {rects,plan,activeScene};
}
