import {clamp} from './editor-values.js';
import {W,H,layerOrder} from './compositor.js';

const names={main:'Основной клип',secondary:'Вставка',banner:'Баннер',caption:'Субтитры'};
const contains=(r,p)=>p.x>=r.x&&p.x<=r.x+r.w&&p.y>=r.y&&p.y<=r.y+r.h;
export function createPlacement({getProject,pause,redraw,snapshot,commit,selectTrack}) {
  const frame=document.querySelector('#phone-preview'),outline=document.querySelector('#selection-box');
  const picker=document.querySelector('#spatial-layer');
  let selected='',geometry,drag,available=[];
  function select(role,fromFrame=false) {
    selected=names[role]?role:'';
    picker.value=selected;
    if(fromFrame&&selected) selectTrack(selected);
    redraw();
  }
  function update(result,running) {
    if(!result) return;
    geometry=result;
    const project=getProject(),p=result.plan,s=project.settings;
    const roles=layerOrder(s).filter(role=>role==='main'?(project.demo||project.media.main)&&p.main.active:
      role==='secondary'?p.secondary.active:role==='caption'?!!p.cue:!!p.banner.active);
    if(roles.join()!==available.join()) {
      available=roles;
      picker.replaceChildren(new Option('Слой в кадре',''),...roles.map(r=>new Option(names[r],r)));
    }
    picker.value=roles.includes(selected)?selected:'';
    const r=result.rects[selected];
    outline.hidden=!r||running||!roles.includes(selected);
    if(outline.hidden) return;
    Object.assign(outline.style,{left:r.x/W*100+'%',top:r.y/H*100+'%',width:r.w/W*100+'%',height:r.h/H*100+'%'});
    document.querySelector('#selection-name').textContent=names[selected];
  }
  function point(event) {
    const b=frame.getBoundingClientRect();
    return {x:(event.clientX-b.left)*W/b.width,y:(event.clientY-b.top)*H/b.height};
  }
  function setTransform(role,value) {
    const s=getProject().settings;
    s.placement={...s.placement,[role]:value};
    redraw();
  }
  function finish(cancel=false) {
    if(!drag) return;
    const {before,moved,role,value}=drag;
    drag=null;
    frame.classList.remove('moving');
    if(cancel) setTransform(role,value);
    else if(moved) commit(before);
  }
  frame.addEventListener('pointerdown',e=>{
    if(e.button!==0||drag||!geometry) return;
    const pos=point(e),corner=e.target.closest('[data-corner]')?.dataset.corner;
    const role=corner?selected:[...available].reverse().find(r=>contains(geometry.rects[r],pos));
    // Picking a lower layer from the selector or timeline allows dragging through an overlapping layer.
    const keep=selected&&frame.dataset.locked===selected&&available.includes(selected)&&contains(geometry.rects[selected],pos);
    const chosen=keep?selected:role;
    if(!chosen) {select('');delete frame.dataset.locked;return;}
    e.preventDefault();pause();frame.focus({preventScroll:true});
    select(chosen,true);
    const original=geometry.rects[chosen], actual=getProject().settings.placement?.[chosen];
    drag={id:e.pointerId,role:chosen,corner,first:pos,original:{...original},before:snapshot(),
      value:{x:actual?.x??0,y:actual?.y??0,scale:actual?.scale??1},moved:false};
    frame.setPointerCapture(e.pointerId);
  });
  frame.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId) return;
    const p=point(e),d=drag,dx=p.x-d.first.x,dy=p.y-d.first.y,r=d.original;
    if(!d.moved&&Math.abs(dx)+Math.abs(dy)<3) return;
    d.moved=true;frame.classList.add('moving');
    let scale=d.value.scale,shiftX=dx,shiftY=dy;
    if(d.corner) {
      const hx=d.corner.endsWith('e')?1:-1,hy=d.corner.startsWith('s')?1:-1;
      const gain=(dx*r.w*hx+dy*r.h*hy)/(r.w*r.w+r.h*r.h);
      scale=clamp(d.value.scale*(1+gain),.08,6);
      const k=scale/d.value.scale-1;
      shiftX=hx*r.w*k/2;shiftY=hy*r.h*k/2;
    }
    const nw=r.w*scale/d.value.scale,nh=r.h*scale/d.value.scale;
    const cx=r.x+r.w/2,cy=r.y+r.h/2;
    shiftX=clamp(shiftX,Math.min(24,nw/2)-nw/2-cx,W+nw/2-Math.min(24,nw/2)-cx);
    shiftY=clamp(shiftY,Math.min(24,nh/2)-nh/2-cy,H+nh/2-Math.min(24,nh/2)-cy);
    setTransform(d.role,{x:d.value.x+shiftX/W,y:d.value.y+shiftY/H,scale});
  });
  frame.addEventListener('pointerup',()=>finish());
  frame.addEventListener('lostpointercapture',()=>finish());
  frame.addEventListener('pointercancel',()=>finish(true));
  picker.addEventListener('change',()=>{frame.dataset.locked=picker.value;select(picker.value,true);frame.focus({preventScroll:true});});
  frame.addEventListener('keydown',e=>{
    if(e.key==='Escape') {finish(true);delete frame.dataset.locked;select('');return;}
    const direction={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if(!selected||!direction||e.altKey) return;
    e.preventDefault();e.stopPropagation();const before=snapshot(),v=getProject().settings.placement?.[selected]||{};
    const step=e.shiftKey?10:1;
    setTransform(selected,{x:(v.x||0)+direction[0]*step/W,y:(v.y||0)+direction[1]*step/H,scale:v.scale||1});commit(before);
  });
  return {update,select(role,lock=true){frame.dataset.locked=lock?role:'';select(role);},reset(){
    if(!selected) return;const before=snapshot();setTransform(selected,{x:0,y:0,scale:1});commit(before);
  }};
}
