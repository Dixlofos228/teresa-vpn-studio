import {clamp} from './editor-values.js';

function rug(id,title,objectId,accession) {
  return {
    id, title, url:`/media/photo-inserts/${id}.webp`,
    credit:`The Metropolitan Museum of Art, ${accession}`,
    source:`https://www.metmuseum.org/art/collection/search/${objectId}`,
    license:'CC0 1.0',
  };
}

export const PHOTO_INSERTS = [
  rug('ushak','Звёздный Ушак',445364,'08.235'),
  rug('shirvan','Ширван',448418,'30.95.145'),
  rug('karabakh','Карабахские драконы',447485,'22.100.19'),
  rug('kirman','Керманские арабески',451494,'59.75'),
  rug('garden','Персидский сад',451940,'67.156'),
  rug('polonaise','Золотой шёлк',451350,'56.185.4'),
];

const sequenceLength = 6;
const transitionLength = 1.1;
let loaded, pending;

export function getPhotoInserts() { return loaded; }

export function loadPhotoInserts() {
  if (!pending) {
    pending=Promise.all(PHOTO_INSERTS.map(asset=>new Promise((resolve,reject)=>{
      const image=new Image();
      image.onload=()=>resolve({...asset,image});
      image.onerror=()=>reject(new Error(`Фотография «${asset.title}» недоступна.`));
      image.src=asset.url;
    }))).then(images=>{
      loaded=images;
      return images;
    },error=>{
      pending=undefined;
      throw error;
    });
  }
  return pending;
}

const smooth = f => f*f*(3-2*f);

function pan(ctx,asset,x,y,w,h,progress) {
  const {image}=asset;
  const zoom=1.18+0.035*Math.sin(Math.PI*progress);
  const scale=zoom*Math.max(w/image.naturalWidth,h/image.naturalHeight);
  const width=image.naturalWidth*scale,height=image.naturalHeight*scale;
  const px=(width-w)*(.5+.13*Math.sin(progress*Math.PI));
  const py=(height-h)*(.18+.64*smooth(progress));
  ctx.drawImage(image,x-px,y-py,width,height);
}

// Each slide has its own aperture, so panning inside it cannot cross a moving edge.
function slide(ctx,asset,x,y,w,h,progress) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x,y,w,h);
  ctx.clip();
  pan(ctx,asset,x,y,w,h,progress);
  ctx.restore();
}

export function drawPhotoInsert(ctx,settings,time,x,y,w,h,photos=loaded) {
  if(!(w>0&&h>0)) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x,y,w,h);
  ctx.clip();
  ctx.fillStyle='#000';
  ctx.fillRect(x,y,w,h);
  if(!photos?.length) {ctx.restore();return;}

  const speed=clamp(Number(settings.photo_speed)||1,.5,2);
  const t=Math.max(0,Number(time)||0)*speed;
  const selected=photos.find(asset=>asset.id===settings.photo_set);
  if(selected) {
    const phase=.5-.5*Math.cos(t*Math.PI/sequenceLength);
    pan(ctx,selected,x,y,w,h,phase);
  } else {
    const step=Math.floor(t/sequenceLength);
    const elapsed=t%sequenceLength;
    const dwell=sequenceLength-transitionLength;
    const now=photos[step%photos.length];
    const panPhase=clamp(elapsed/dwell,0,1);
    if(elapsed<=dwell||photos.length===1) {
      pan(ctx,now,x,y,w,h,panPhase);
    } else {
      const next=photos[(step+1)%photos.length];
      const offset=h*smooth((elapsed-dwell)/transitionLength);
      slide(ctx,now,x,y-offset,w,h+1,1);
      slide(ctx,next,x,y+h-offset,w,h,0);
    }
  }
  ctx.restore();
}
