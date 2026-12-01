// Cue anchors are stored on the edit clock. Inserting or removing a sponsor
// break therefore leaves the original video, music and speech timings intact.
export function bannerSlots(s,asset,contentDuration) {
  if (!asset || !s.banner_enabled || !['auto','once'].includes(s.banner_mode)) return [];
  const fps=s.fps||30, frame=1/fps;
  const length=asset.kind==='image'?5:Number(asset.duration);
  if (!(length>0) || !(contentDuration>0)) return [];
  const round=n=>Math.round(n*fps)/fps;
  let state=(Number(s.banner_seed)>>>0)||197903;
  const random=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;};
  let anchors=s.banner_events;
  if (!Array.isArray(anchors)) {
    anchors=[];
    if(contentDuration>20) {
      let at=round(20+random()*Math.min(20,contentDuration-frame-20));
      while(at<contentDuration) {
        anchors.push({at});
        if(s.banner_mode==='once') break;
        at=round(at+40+20*random());
      }
    }
  }
  const result=[];
  let inserted=0;
  for(const entry of anchors.slice(0,s.banner_mode==='once'?1:16).filter(e=>Number.isFinite(e?.at)&&e.at>=0&&e.at<=contentDuration).sort((a,b)=>a.at-b.at)) {
    const source=Math.min(Math.max(0,Number(entry.source)||0),Math.max(0,length-frame));
    const span=Math.max(frame,round(Math.min(length-source,entry.length>0?entry.length:length)));
    const start=round(entry.at+inserted);
    result.push({at:entry.at,start,end:start+span,source});
    inserted+=span;
  }
  return result;
}

export function outputPoint(slots,time) {
  let inserted=0;
  for (const slot of slots) {
    if(time<slot.start) break;
    if(time<slot.end) return {content:slot.at,slot};
    inserted+=slot.end-slot.start;
  }
  return {content:Math.max(0,time-inserted),slot:null};
}
export function screenTime(slots,content,after=true) {
  let time=content;
  for(const slot of slots) {
    if(slot.at>content||(!after&&slot.at===content)) break;
    time+=slot.end-slot.start;
  }
  return time;
}

// 3.4 stretched a newly uploaded overlay over the whole project by default.
// Preserve deliberately trimmed overlays and retain their original project timing.
export function migrateBanner(project,library) {
  const s=project.settings,asset=project.media?.banner;
  if(!s||s.banner_edition>=35)return;
  const clip=s.timeline?.banner;
  if(asset?.kind==='video' && s.banner_mode==='overlay' &&
     (!clip||(clip.start===0&&clip.end>=s.duration-.05&&clip.end>asset.duration+.05))) {
    const known=library.find(b=>b.bytes===asset.bytes&&b.width===asset.width&&(b.height===asset.height||b.coded_height===asset.height));
    s.banner_mode='auto';s.banner_seed=(parseInt(asset.id.slice(0,8),16)>>>0)||197903;
    s.banner_crop=known?.content_rect||null;
    s.banner_color=known?.key_color||s.banner_color||'#00ff00';
    if(s.banner_scale===55)s.banner_scale=90;
    delete s.timeline?.banner;
  }
  s.banner_edition=35;
}
