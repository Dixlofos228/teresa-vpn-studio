import assert from 'node:assert/strict';
import test from 'node:test';
import {gameStateAt} from '../static/games.js';

const ids=['claw_press','cone_press','petal_press','gate_press','jaw_press'];
const settings=(id,seed,extra={})=>({animation_preset:id,animation_seed:seed,animation_speed:1,...extra});
const at=(config,tick)=>gameStateAt(config,tick/90,125);
const sqDistance=(point,a,b)=>{
  const dx=b[0]-a[0],dy=b[1]-a[1];
  const t=Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dy)/(dx*dx+dy*dy||1)));
  return (point[0]-a[0]-t*dx)**2+(point[1]-a[1]-t*dy)**2;
};
function inside([x,y],poly){
  let within=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const [ax,ay]=poly[i],[bx,by]=poly[j];
    if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)within=!within;
  }
  return within;
}
function steelClear(s,point,margin){
  return s.shapes.every(part=>part.pts.slice(1).every((end,i)=>
    sqDistance(point,part.pts[i],end)>(part.w*.5+margin)**2));
}
function sterilePoint(s,id){
  for(let k=0;k<64;k++){
    const a=k*2.39996323,nx=Math.cos(a),ny=Math.sin(a),r=s.ballRadius;
    const point=id==='gate_press'?[200+Math.sign(nx)*(142-r+.25),172+ny*102]:[200+nx*(152-r+.25),172+ny*(152-r+.25)];
    if(steelClear(s,point,r+5) && s.pockets.every(p=>p.gap>70||!inside(point,p.poly)))return {point,nx:id==='gate_press'?Math.sign(nx):nx,ny:id==='gate_press'?0:ny};
  }
  throw Error('Missing unobstructed wall point');
}

test('A wall impact, an empty stroke and a strike on the guide rail never multiply marbles',()=>{
  for(const id of ids){
    const cfg=settings(id,277);
    let s=at(cfg,0);
    for(let tick=1;tick<=250;tick++){
      const {point:[x,y],nx,ny}=sterilePoint(s,id);
      Object.assign(s.balls[0],{x,y,vx:130*nx,vy:130*ny});
      s=at(cfg,tick);
      assert.equal(s.balls.length,1,id+' multiplied on a passive contact');
    }
    assert.ok(s.wallImpacts>185,id+' failed to exercise the real wall');
    assert.equal(s.captures,0);
  }
  const cfg=settings('claw_press',278);
  let s=at(cfg,0);
  for(let k=1;k<=160;k++){
    const n=Math.SQRT1_2,r=s.ballRadius+.3;
    Object.assign(s.balls[0],{x:200+n*(132+r),y:172+n*(-132+r),vx:-110*n,vy:-110*n});
    s=at(cfg,k);
  }
  assert.ok(s.railImpacts>=100);
  assert.equal(s.balls.length,1);assert.equal(s.captures,0);
});

test('Every family is explained by a shrinking pocket, and a missed stroke has no offspring',()=>{
  for(const id of ids){
    const cfg=settings(id,37);
    let state=at(cfg,0),lastSize=1,seen=0;
    for(let k=1;k<=90*18;k++){
      state=at(cfg,k);
      if(state.balls.length>lastSize){
        const capture=state.lastCapture;
        assert.equal(capture.tick,k,id);
        assert.ok(capture.closed && capture.previousGap>0 && capture.gap<=0 && capture.parents>0,id);
        assert.ok(state.balls.length-lastSize<=state.balls.filter(b=>b.capturedAt===k).length/2,id);
        assert.ok(state.balls.filter(b=>b.bornAt===k).length===state.balls.length-lastSize,id);
        seen++;
      }
      lastSize=state.balls.length;
    }
    assert.ok(seen>0,id+' produced no witnessed capture');
  }
});

// Put two real-size beads inside the open jaws immediately before the lips close.
// Their starting points must clear every visible segment and each other.
function controlledCapture(multiplier,freeSlots=Infinity){
  const cfg=settings('jaw_press',6321+multiplier+(Number.isFinite(freeSlots)?432:0),{animation_multiplier:multiplier});
  let s=at(cfg,0),grip;
  for(let tick=1;tick<500&&!grip;tick++){
    const previous=s.pockets.map(p=>p.sealed);
    s=at(cfg,tick);
    const i=s.pockets.findIndex((p,i)=>p.sealed&&!previous[i]&&p.gap>45);
    if(i>=0)grip={tick,i};
  }
  assert.ok(grip);
  at(cfg,0);s=at(cfg,grip.tick);
  const poly=s.pockets[grip.i].poly,r=s.ballRadius,positions=[];
  for(let y=90;y<250&&positions.length<2;y+=2){
    for(let x=50;x<349&&positions.length<2;x+=2){
      if(inside([x,y],poly)&&steelClear(s,[x,y],r+1.9)&&Math.hypot(x-200,y-172)<152-r-2&&positions.every(p=>Math.hypot(x-p[0],y-p[1])>2*r+2))positions.push([x,y]);
    }
  }
  assert.equal(positions.length,2);
  s.balls=positions.map(([x,y])=>({x,y,r,vx:0,vy:0,color:'#d85433',trail:[]}));
  s.lastCapture=null;s.score=2;
  if(Number.isFinite(freeSlots))s.target=2+freeSlots;
  let squeezed=false;
  for(let tick=grip.tick+1;tick<grip.tick+160;tick++){
    s=at(cfg,tick);
    if(s.lastCapture?.pocket===grip.i){
      assert(s.lastCapture.previousGap>0 && s.lastCapture.gap<=0);
      assert(squeezed,'the trapped beads must deform before splitting');
      return {s,cfg,tick};
    }
    assert.equal(s.balls.length,2,'a shut mouth still contained room for both marbles');
    squeezed||=s.balls.some(b=>b.flat<.6);
  }
  assert.fail('mechanical contact never arrived');
}
test('A closure multiplies both captured marbles exactly once, respects capacity and leaves an open chamber',()=>{
  for(const multiplier of [1,2,3]){
    const {s,cfg,tick}=controlledCapture(multiplier);
    assert.equal(s.lastCapture.parents,2);
    assert.equal(s.balls.length,2*multiplier);
    const after=at(cfg,tick+1);
    assert.equal(after.balls.length,2*multiplier);
  }
  const {s,cfg,tick}=controlledCapture(3,1);
  assert.equal(s.balls.length,3);assert.equal(s.lastCapture.births,1);
  const released=s.released;
  assert.ok(released!==null);
  for(let k=tick+1;k<tick+900;k+=19){
    const later=at(cfg,k);
    assert.equal(later.released,released);assert.ok(later.balls.length<=3);assert.equal(later.chapter,0);
  }
});

test('Square racers launch independently, exchange momentum in the same shaft and replay deterministically',()=>{
  const cfg=settings('pressure_race',631);
  const start=at(cfg,0);
  assert.equal(new Set(start.balls.map(b=>b.vx)).size,6);
  assert.equal(new Set(start.balls.map(b=>b.r)).size,6);
  const sample=()=>JSON.stringify(at(cfg,1150).balls.map(({x,y,vx,vy})=>[x,y,vx,vy]));
  const first=sample();at(cfg,0);assert.equal(first,sample());
  const other=at(settings('pressure_race',632),1150);
  assert.notEqual(first,JSON.stringify(other.balls.map(({x,y,vx,vy})=>[x,y,vx,vy])));
  const isolated=settings('pressure_race',837);
  const s=at(isolated,0);s.balls=s.balls.slice(0,2);
  const [a,b]=s.balls;
  Object.assign(a,{x:195,y:161,vx:72,vy:0});Object.assign(b,{x:195+a.r+b.r-.35,y:161,vx:-48,vy:0});
  const momentum=a.r*a.r*a.vx+b.r*b.r*b.vx;
  const result=at(isolated,1);
  assert.ok(result.pairImpacts>0);assert.ok(a.vx<0&&b.vx>0);
  assert.ok(Math.abs(a.r*a.r*a.vx+b.r*b.r*b.vx-momentum)<1e-7);
});

test('Curved petals, angular jaws and claw lips cross while the closed chamber retains the beads',()=>{
  function crosses(a,b,c,d){
    const cross=(p,q,r)=>(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]);
    const s1=cross(a,b,c),s2=cross(a,b,d),t1=cross(c,d,a),t2=cross(c,d,b);
    return s1*s2<-.00001 && t1*t2<-.00001;
  }
  for(const id of ids){
    const cfg=settings(id,26);
    let crossed=false;
    for(let k=0;k<540;k+=3){
      const s=at(cfg,k),parts=s.shapes.filter(p=>p.style!=='rail');
      for(let i=0;i<parts.length;i++)for(let j=i+1;j<parts.length;j++){
        const a=parts[i].pts,b=parts[j].pts;
        for(let u=1;u<a.length;u++)for(let v=1;v<b.length;v++)
          crossed||=crosses(a[u-1],a[u],b[v-1],b[v]);
      }
      for(const b of s.balls){
        const radialClearance=b.seat ? 0 : b.r;
        if(id==='gate_press')assert.ok(Math.abs(b.x-200)+radialClearance<=142.1 && Math.abs(b.y-172)+radialClearance<=157.1);
        else assert.ok(Math.hypot(b.x-200,b.y-172)+radialClearance<=152.1,id+' escaped the closed chamber');
      }
    }
    if(['claw_press','petal_press','jaw_press'].includes(id))assert(crossed,id+' never crossed the opposing blade');
  }
});

test('The outside face of a moving jaw reflects a bead without feeding it into the multiplier',()=>{
  const cfg=settings('jaw_press',34);let s=at(cfg,0),hits=0;
  for(let tick=1;tick<=210;tick++){
    const b=s.balls[0],before=s.toolImpacts;
    let aim;
    for(const shape of s.shapes){
      for(let j=1;j<shape.pts.length;j++){
        const a=shape.pts[j-1],z=shape.pts[j],dx=z[0]-a[0],dy=z[1]-a[1],length=Math.hypot(dx,dy);
        for(const sign of [-1,1]){
          const nx=-sign*dy/length,ny=sign*dx/length,gap=b.r+shape.w/2+.02;
          const x=(a[0]+z[0])/2+nx*gap,y=(a[1]+z[1])/2+ny*gap;
          if(Math.hypot(x-200,y-172)>142 || s.pockets.some(p=>inside([x,y],p.poly)))continue;
          aim={x,y,vx:-nx*155,vy:-ny*155};break;
        }
        if(aim)break;
      }
      if(aim)break;
    }
    if(!aim){const {point:[x,y],nx,ny}=sterilePoint(s,'jaw_press');aim={x,y,vx:90*nx,vy:90*ny};}
    Object.assign(b,aim);
    s=at(cfg,tick);if(s.toolImpacts>before)hits++;
    assert.equal(s.balls.length,1,'outer-side touch generated a child');
  }
  assert.ok(hits>75,'the test must strike moving steel, not only open air');
});

test('The petal shafts travel continuously in opposite directions with rigid hooks',()=>{
  const cfg=settings('petal_press',2092111043);
  const measure=k=>{
    const shape=at(cfg,k).shapes;
    return [0,1].map(i=>{
      const [h,...chain]=shape[i].pts,z=chain.at(-1);
      return {a:Math.atan2(z[1]-h[1],z[0]-h[0]),r:Math.hypot(z[1]-h[1],z[0]-h[0])};
    });
  };
  let prev=measure(0),referenceRadius=prev[0].r,sweep=0;
  for(let k=1;k<=480;k++){
    const next=measure(k);
    const change=next.map((v,i)=>Math.atan2(Math.sin(v.a-prev[i].a),Math.cos(v.a-prev[i].a)));
    assert.ok(Math.abs(change[0]+change[1])<1e-8);
    assert.ok(Math.abs(Math.abs(change[0])-1.34/90)<1e-7,'hook stalled or reversed at the crossover');
    assert.ok(next.every(v=>Math.abs(v.r-referenceRadius)<1e-8));
    sweep+=change[0];prev=next;
  }
  assert.ok(Math.abs(sweep)>2*Math.PI);
});

test('Both rotor faces meet and rebound at the exact stop even between display frames',()=>{
  for(const seed of [17,37,2026,2092111043]){
    const cfg=settings('cone_press',seed);
    let count=0,last=-1,priorBand=[];
    for(let k=1;k<=90*6;k++){
      const s=at(cfg,k),hit=s.impact;
      if(hit && hit.time!==last){
        assert(Math.abs(k/90-hit.time)<1/90+1e-7);
        if(last>0)assert(Math.abs(hit.time-last-.95)<1e-6);
        assert(priorBand.at(-2)>priorBand.at(-1));
        const before=Math.min(...s.pockets.map(p=>p.gap));
        const next=Math.min(...at(cfg,k+2).pockets.map(p=>p.gap));
        assert(next>before+8,'the cams stopped at impact');
        last=hit.time;count++;k+=2;priorBand=[];
      }
      priorBand.push(Math.min(...s.pockets.map(p=>p.gap)));
    }
    assert(count>=5);
  }
});

test('Both newborn rotor beads clear the visible solid blades after the impact',()=>{
  for(const seed of [17,37,2026,2092111043]){
    const cfg=settings('cone_press',seed);let contact;
    for(let k=1;k<6*90;k++)if(at(cfg,k).lastCapture){contact=k;break;}
    assert.ok(contact);
    const s=at(cfg,contact+12);
    assert.equal(s.balls.length,2);
    for(const b of s.balls){
      assert.equal(b.outlet,undefined);
      for(const part of s.shapes.filter(p=>p.style==='cone'))
        assert(!inside([b.x,b.y],part.pts),'offspring remained inside the solid cone');
    }
  }
});
