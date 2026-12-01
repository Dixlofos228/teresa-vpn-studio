import {clamp} from './editor-values.js';

function load(element,event,stage,timeout=3500) {
  return new Promise((resolve,reject)=>{
    const finish=ok=>{clearTimeout(timer);element.removeEventListener(event,ready);element.removeEventListener('error',fail);ok?resolve():reject(new Error('Кадр недоступен'));};
    const ready=()=>finish(true),fail=()=>finish(false),timer=setTimeout(fail,timeout);
    element.addEventListener(event,ready,{once:true});element.addEventListener('error',fail,{once:true});stage();
  });
}
// A wide, continuously lit upper shot separated by a black gutter is common in precomposed shorts.
// Require agreement across two source frames to leave ordinary portrait footage intact.
export function findTopShot(image,w,h) {
  const rows=[];
  for(let y=0;y<h;y++) {
    let lit=0;
    for(let x=Math.round(w*.08);x<w*.92;x++) {
      const i=(y*w+x)*4;
      if(Math.max(image[i],image[i+1],image[i+2])>31) lit++;
    }
    rows.push(lit/(w*.84));
  }
  const bright=y=>rows.slice(Math.max(0,y-1),Math.min(h,y+2)).reduce((a,b)=>a+b,0)/3>.39;
  let top=0;while(top<h*.28&&!bright(top)) top++;
  if(top>=h*.28) return null;
  for(let end=top+Math.ceil(h*.12);end<h*.65;end++) {
    if(bright(end)) continue;
    if(rows.slice(end,end+Math.max(4,Math.ceil(h*.047))).some(v=>v>.14)) continue;
    const band=rows.slice(top,end);
    if(band.filter(v=>v>.35).length<band.length*.72) continue;
    if(!rows.slice(end+Math.ceil(h*.07)).some(v=>v>.10)) continue;
    return {x:0,y:top/h,w:1,h:(end-top)/h};
  }
  return null;
}
export async function detectSourceCrop(asset) {
  if(asset?.kind!=='video'||!asset.height||asset.height<=asset.width*1.15) return null;
  const video=document.createElement('video');
  video.muted=true;video.playsInline=true;video.preload='auto';
  const canvas=document.createElement('canvas');canvas.width=90;canvas.height=160;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  try {
    await load(video,'loadeddata',()=>{video.src=asset.url;});
    const shots=[];
    for(const fraction of [.08,.31]) {
      const t=Math.min(Math.max(.04,video.duration*fraction),video.duration*.8,4*fraction/.08);
      if(Math.abs(t-video.currentTime)>.015) await load(video,'seeked',()=>{video.currentTime=t;});
      ctx.drawImage(video,0,0,90,160);
      const r=findTopShot(ctx.getImageData(0,0,90,160).data,90,160);
      if(!r) return null;shots.push(r);
    }
    return Math.abs(shots[0].y-shots[1].y)<.035&&Math.abs(shots[0].h-shots[1].h)<.05?shots[0]:null;
  } catch {return null;} finally {video.removeAttribute('src');video.load();}
}

export function mountCropDialog(container,source,current,onApply) {
  const canvas=container.querySelector('canvas'),ctx=canvas.getContext('2d');
  const w=source.videoWidth||source.naturalWidth,h=source.videoHeight||source.naturalHeight;
  if(!w||!h) throw new Error('Дождитесь загрузки кадра.');
  const factor=Math.min(1,640/w,800/h);
  canvas.width=Math.round(w*factor);canvas.height=Math.round(h*factor);
  let rect={...current},drag;
  function draw() {
    const W=canvas.width,H=canvas.height;
    ctx.drawImage(source,0,0,W,H);
    const x=rect.x*W,y=rect.y*H,rw=rect.w*W,rh=rect.h*H;
    ctx.fillStyle='#000a';ctx.beginPath();ctx.rect(0,0,W,H);ctx.rect(x,y,rw,rh);ctx.fill('evenodd');
    ctx.strokeStyle='#fff';ctx.lineWidth=Math.max(1,W*.005);ctx.strokeRect(x+1,y+1,Math.max(1,rw-2),Math.max(1,rh-2));
    ctx.fillStyle='#fff';
    const size=Math.max(6,W*.026);
    for(const a of [x,x+rw-size]) for(const b of [y,y+rh-size]) ctx.fillRect(a,b,size,size);
  }
  const point=e=>{const b=canvas.getBoundingClientRect();return {x:clamp((e.clientX-b.left)/b.width,0,1),y:clamp((e.clientY-b.top)/b.height,0,1)};};
  canvas.onpointerdown=e=>{
    if(drag||e.button!==0) return;
    const p=point(e),b=canvas.getBoundingClientRect();
    const left=Math.abs(p.x-rect.x)*b.width<19,right=Math.abs(p.x-rect.x-rect.w)*b.width<19;
    const top=Math.abs(p.y-rect.y)*b.height<19,bottom=Math.abs(p.y-rect.y-rect.h)*b.height<19;
    drag={id:e.pointerId,p,r:{...rect},left,right,top,bottom};canvas.setPointerCapture(e.pointerId);e.preventDefault();
  };
  canvas.onpointermove=e=>{
    if(drag?.id!==e.pointerId) return;
    const {p,r,left,right,top,bottom}=drag,q=point(e),dx=q.x-p.x,dy=q.y-p.y;
    let x=r.x,y=r.y,x2=x+r.w,y2=y+r.h;
    if(left||right||top||bottom) {
      if(left) x=clamp(x+dx,0,x2-.05);else if(right) x2=clamp(x2+dx,x+.05,1);
      if(top) y=clamp(y+dy,0,y2-.05);else if(bottom) y2=clamp(y2+dy,y+.05,1);
      rect={x,y,w:x2-x,h:y2-y};
    } else rect={...r,x:clamp(r.x+dx,0,1-r.w),y:clamp(r.y+dy,0,1-r.h)};
    draw();
  };
  canvas.onlostpointercapture=()=>{drag=null;};
  container.querySelector('[data-crop-full]').onclick=()=>{rect={x:0,y:0,w:1,h:1};draw();};
  container.querySelector('[data-crop-top]').onclick=()=>{rect={x:0,y:0,w:1,h:.5};draw();};
  container.querySelector('[data-crop-apply]').onclick=()=>onApply(rect);
  draw();
}
