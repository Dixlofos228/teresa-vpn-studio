import assert from 'node:assert/strict';
import test from 'node:test';
import {defaults} from '../static/editor.js';
import {frameGeometry,mediaPlan,sourceCrop,H} from '../static/compositor.js';
import {findTopShot} from '../static/source-crop.js';
import {adjustClip,timelineDate,trackWindow} from '../static/timeline.js';
const context={measureText:text=>({width:text.length*30})};

test('Layers cross the split and scale around their own centres',()=>{
  const project={settings:{...defaults,placement:{main:{x:.15,y:.41,scale:.7},secondary:{x:0,y:-.46,scale:1}}},media:{}};
  const {rects}=frameGeometry(context,project,2);
  assert.ok(rects.secondary.y<rects.main.y);
  assert.equal(rects.main.w,756);
  assert.ok(rects.main.y+rects.main.h>H*.8);
});
test('Spatial source crop survives rewinding and remains inside the source',()=>{
  const crop=sourceCrop({main_crop:{x:.7,y:.2,w:.9,h:.35}});
  assert.ok(Math.abs(crop.w-.3)<1e-10); assert.equal(crop.h,.35);
});
test('Trimming a procedural insert advances its source clock',()=>{
  const s={...defaults};
  const win=adjustClip({start:0,end:12,source:0},'left',2,s,{},'secondary');
  s.timeline={secondary:win};
  assert.equal(mediaPlan({settings:s,media:{}},4).secondary.source,4);
});
test('A banner freeze preserves the end of the source and separate audio',()=>{
  const project={settings:{...defaults,duration:6,banner_enabled:true,banner_mode:'pause',banner_start:1,banner_end:3},
    media:{main:{kind:'video',duration:4},audio:{duration:6},banner:{kind:'image'}}};
  assert.equal(timelineDate(project.settings,project.media),6);
  assert.equal(trackWindow(project.settings,'main',6,project.media).end,6);
  assert.equal(mediaPlan(project,2).main.held,true);
  assert.equal(mediaPlan(project,2).audio.source,2);
  assert.equal(mediaPlan(project,5.5).main.source,3.5);
});
test('Auto-crop requires a separate top picture with a dark gutter',()=>{
  const w=90,h=160,bytes=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    if((y>=3&&y<49)||(y>88&&y<145&&x%3===0)) bytes[(y*w+x)*4]=190;
  }
  const r=findTopShot(bytes,w,h);assert.ok(r&&r.y<.04&&r.h>.26&&r.h<.33);
  bytes.fill(135);assert.equal(findTopShot(bytes,w,h),null);
});

test('A fitted portrait uses the entire source even in a short panel',async()=>{
  const {drawFrame}=await import('../static/compositor.js');
  const source={width:576,height:1024};
  const draws=[];
  const context=new Proxy({
    canvas:{width:1080,height:1920},
    measureText:()=>({width:80}),
    drawImage:(...args)=>draws.push(args)
  },{get:(obj,key)=>obj[key]??(()=>{})});
  const project={settings:{...defaults,duration:2,captions:[],secondary_kind:'clip'},
    media:{main:{kind:'image',width:576,height:1024}}};
  drawFrame(context,project,1,{main:source});
  assert.equal(draws.length,1);
  const [asset,x,y,width,height,,,drawWidth,drawHeight]=draws[0];
  assert.equal(asset,source);
  assert.deepEqual([x,y,width,height],[0,0,576,1024]);
  assert.ok(drawWidth<1080);
  assert.ok(drawHeight<=1920*(1-defaults.secondary_split/100)+1e-7);
});
