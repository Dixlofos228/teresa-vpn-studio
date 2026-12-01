import {BANNER_LIBRARY} from './banner-library.js';
import {esc,formatTime} from './editor.js';

export function bannerChoices(project,brand='') {
  const selected=project.media.banner?.id;
  const brands=[...new Set(BANNER_LIBRARY.map(b=>b.brand))];
  const filter=`<label class="control banner-filter">Бренд<select id="banner-brand"><option value="">Все бренды · ${BANNER_LIBRARY.length}</option>${brands.map(b=>`<option value="${esc(b)}" ${b===brand?'selected':''}>${esc(b)}</option>`).join('')}</select></label>`;
  return filter+'<div class="banner-gallery">'+BANNER_LIBRARY.filter(b=>!brand||brand===b.brand).map(b=>`<button type="button" class="banner-tile" data-banner-id="${esc(b.id)}" aria-pressed="${b.id===selected}" title="${esc(b.name)}">
    <img loading="lazy" src="${esc(b.poster)}" alt=""><strong>${esc(b.brand)}</strong><span>${esc(b.title)}</span>
    <small>${formatTime(b.duration)} · ${b.has_audio?'Со звуком':'Без звука'}</small></button>`).join('')+'</div>';
}

// Inspect a few actual frames. Green borders can take up most of a vertical upload.
export async function inspectBanner(asset) {
  const known=BANNER_LIBRARY.find(b=>b.bytes===asset.bytes && b.width===asset.width && (b.height===asset.height||b.coded_height===asset.height));
  if(known) return {color:known.key_color,crop:known.content_rect,poster:known.poster,key:known.key_enabled};
  const image=asset.kind==='image', el=document.createElement(image?'img':'video');
  function ready(event,load){
    return new Promise((resolve,reject)=>{
      const cancel=()=>{clearTimeout(timer);el.removeEventListener(event,ok);el.removeEventListener('error',bad);};
      const ok=()=>{cancel();resolve();},bad=()=>{cancel();reject(new Error('preview'));};
      const timer=setTimeout(bad,2200);el.addEventListener(event,ok,{once:true});el.addEventListener('error',bad,{once:true});load();
    });
  }
  const surfaces=[],cv=document.createElement('canvas');cv.width=128;cv.height=Math.max(20,Math.min(230,Math.round(128*asset.height/(asset.width||1))));
  const ctx=cv.getContext('2d',{willReadFrequently:true}),w=cv.width,h=cv.height;
  try {
    el.muted=true;await ready(image?'load':'loadeddata',()=>{el.src=asset.url});
    for(const fraction of image?[0]:[.20,.50,.80]) {
      if(!image)await ready('seeked',()=>{el.currentTime=fraction*asset.duration});
      ctx.drawImage(el,0,0,w,h);surfaces.push(ctx.getImageData(0,0,w,h).data);
    }
    const edge=[];
    for(const data of surfaces) for(let y of [1,h-2]) for(let x=2;x<w-2;x+=5) {
      const i=4*(w*y+x);if(data[i+1]>data[i]+26&&data[i+1]>data[i+2]+26)edge.push([data[i],data[i+1],data[i+2]]);
    }
    const sample=surfaces[Math.floor(surfaces.length/2)];
    const poster=(crop,color)=>{
      const pic=ctx.createImageData(w,h);pic.data.set(sample);
      if(color)for(let i=0;i<pic.data.length;i+=4){
        if(Math.hypot(...color.map((c,k)=>pic.data[i+k]-c))<100)pic.data[i+3]=0;
      }
      ctx.putImageData(pic,0,0);
      const tile=document.createElement('canvas');tile.width=200;tile.height=112;
      const g=tile.getContext('2d');g.fillStyle='#111';g.fillRect(0,0,200,112);
      const {x,y,w:cw,h:ch}=crop||{x:0,y:0,w:1,h:1};const k=Math.min(192/(cw*w),104/(ch*h));
      g.drawImage(cv,x*w,y*h,cw*w,ch*h,(200-cw*w*k)/2,(112-ch*h*k)/2,cw*w*k,ch*h*k);return tile.toDataURL('image/webp',.82);
    };
    if(!edge.length)return {key:false,poster:poster(null,null)};
    const color=[0,1,2].map(c=>edge.map(rgb=>rgb[c]).sort((a,b)=>a-b)[Math.floor(edge.length/2)]);
    let left=w,right=0,top=h,bottom=0;
    for(const data of surfaces) for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=4*(w*y+x);
      if(data[i+3]<40||Math.hypot(...color.map((c,k)=>data[i+k]-c))<97)continue;
      left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
    }
    const x=Math.max(0,(left-3)/w),y=Math.max(0,(top-3)/h);
    const crop=right>left&&bottom>top?{x,y,w:Math.min(1,(right+4)/w)-x,h:Math.min(1,(bottom+4)/h)-y}:null;
    return {color:'#'+color.map(c=>c.toString(16).padStart(2,'0')).join(''),crop,key:true,poster:poster(crop,color)};
  } catch {return {};} finally {el.removeAttribute('src');el.load?.();}
}
