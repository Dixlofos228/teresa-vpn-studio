import {bannerSlots,screenTime} from './banner-time.js';
import {clamp} from './editor-values.js';

function numeric(value,fallback) {
  return value===null || value===undefined || !Number.isFinite(Number(value)) ? fallback : Number(value);
}

function mainCapacity(settings,media,start,source,end) {
  const asset=media.main,rate=Math.max(.01,numeric(settings.main_speed,100)/100);
  const intro=settings.intro_enabled?clamp(numeric(settings.intro_duration,0),0,
    Math.min((end-start)*.75,Math.max(0,asset.duration-numeric(settings.intro_start,0)))):0;
  let length=intro+Math.max(0,asset.duration-source)/rate;
  if(settings.banner_enabled&&settings.banner_mode==='pause'&&media.banner) {
    const pause=settings.timeline?.banner;
    const first=Math.max(start,numeric(pause?.start,numeric(settings.banner_start,0)));
    const last=Math.min(end,numeric(pause?.end,numeric(settings.banner_end,end)));
    if(first<start+length&&last>first) length+=last-first;
  }
  return length;
}

export function trackWindow(settings,role,duration,media={}) {
  const saved=settings.timeline?.[role];
  const pause=role==='banner'&&settings.banner_mode==='pause';
  const start=clamp(numeric(saved?.start,pause?numeric(settings.banner_start,0):0),0,duration);
  let end=clamp(numeric(saved?.end,pause?numeric(settings.banner_end,duration):duration),start,duration);
  const source=Math.max(0,numeric(saved?.source,role==='main'?numeric(settings.start,0):0));
  const main=media.main;
  if (role==='main'&&main?.kind==='video') {
    end=Math.min(end,start+mainCapacity(settings,media,start,source,end));
  }
  if (role==='audio'&&media.audio) end=Math.min(end,start+Math.max(0,media.audio.duration-source));
  if (role==='secondary'&&settings.secondary_kind==='webcam'&&media.webcam) {
    end=Math.min(end,start+Math.max(0,media.webcam.duration-source-numeric(settings.webcam_source_start,0)));
  }
  if(role==='banner' && media.banner?.kind==='video') end=Math.min(end,start+Math.max(0,media.banner.duration-source));
  return {start,end,source};
}

export function contentDuration(settings,media) {
  const fps=Math.max(15,Number(settings.fps)||30);
  const duration=Math.max(1/fps,numeric(settings.duration,14));
  const asset=media.main;
  const remaining=asset?.kind==='video'&&!settings.timeline?.main
    ? Math.max(1/fps,mainCapacity(settings,media,0,numeric(settings.start,0),duration))
    : 180;
  return Math.max(1/fps,Math.floor(Math.min(duration,remaining)*fps+.00001)/fps);
}

export function timelineDate(settings,media) {
  const base=contentDuration(settings,media);
  return screenTime(bannerSlots(settings,media.banner,base),base);
}

export function adjustClip(original,mode,change,settings,media,role,snapTargets=[]) {
  const fps=Number(settings.fps)||30;
  const frame=1/fps;
  const rate=role==='main'?(settings.main_speed/100):1;
  const length=original.end-original.start;
  const beyond=Math.max(180,timelineDate(settings,media));
  const snap=time=>{
    let best=time,closest=.10;
    for (const candidate of snapTargets) {
      const distance=Math.abs(candidate-time);
      if(distance<closest){best=candidate;closest=distance;}
    }
    return Math.round(best*fps)/fps;
  };
  const sourceAsset=role==='secondary'&&settings.secondary_kind==='webcam'?media.webcam:media[role];
  const sourceBounded=(['main','banner'].includes(role)&&sourceAsset?.kind==='video') || role==='audio' ||
    (role==='secondary'&&settings.secondary_kind==='webcam'&&sourceAsset);
  const sourceChanges=role==='main'||role==='audio'||role==='banner'||
    (role==='secondary');
  const result={...original};
  if (mode==='move') {
    result.start=clamp(snap(original.start+change),0,Math.max(0,beyond-length));
    result.end=result.start+length;
  } else if (mode==='left') {
    const min=sourceBounded?Math.max(0,original.start-original.source/rate):0;
    result.start=clamp(snap(original.start+change),Math.min(min,original.end-frame),original.end-frame);
    if (sourceChanges) result.source=Math.max(0,original.source+(result.start-original.start)*rate);
  } else {
    const sourceLimit=sourceBounded&&sourceAsset ? original.start+(sourceAsset.duration-original.source-
      (role==='secondary'?numeric(settings.webcam_source_start,0):0))/rate : beyond;
    result.end=clamp(snap(original.end+change),original.start+frame,Math.max(original.start+frame,Math.min(beyond,sourceLimit)));
  }
  return result;
}
