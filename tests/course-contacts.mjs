import assert from 'node:assert/strict';
import test from 'node:test';
import {drawGame,gameStateAt,playbackStateAt} from '../static/games.js';

const dt=1/90;
const at=(preset,seed,frame,extra={})=>gameStateAt({animation_preset:preset,animation_seed:seed,...extra},frame*dt);
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
function captureGeometry(settings,time=0) {
  const polygons=[],circles=[],rectangles=[],strokes=[];
  let path=[];
  const gradient={addColorStop(){}};
  const context=new Proxy({
    globalAlpha:1,createLinearGradient:()=>gradient,createRadialGradient:()=>gradient,
    createConicGradient:()=>gradient,measureText:()=>({width:0}),
    beginPath(){path=[];},moveTo(x,y){path.push({x,y});},lineTo(x,y){path.push({x,y});},
    arc(x,y,r,a,b){circles.push({x,y,r,a,b,style:this.fillStyle});},
    fill(){if(path.length>=3)polygons.push({points:[...path],style:this.fillStyle});},
    stroke(){strokes.push({style:this.strokeStyle,points:[...path]});},
    fillRect(x,y,w,h){rectangles.push({x,y,w,h,style:this.fillStyle});},
  },{get(obj,key){return obj[key]??(()=>{});}});
  drawGame(context,{...settings,animation_goal:false,animation_timer:false},time,0,0,400,346);
  return {polygons,circles,rectangles,strokes};
}

test('Each racer has a separate launch, collides as a square and crosses the actual finish tiles',()=>{
  const layouts=new Set(),winners=new Set();
  let bodyHits=0,eliminations=0,finished=0;
  for(const seed of [0,2,4,7,13,37,387,2026]) {
    const s0=at('maze_sprint',seed,0);
    layouts.add(JSON.stringify(s0.course.walls));
    const initial=s0.balls.map(b=>({x:b.x,y:b.y,vx:b.vx,vy:b.vy,r:b.r}));
    assert.equal(new Set(initial.map(b=>Math.floor((Math.atan2(b.vy,b.vx)+Math.PI*2+.78)%(Math.PI*2)/(Math.PI/2)))).size,4);
    for(let i=0;i<4;i++)for(let j=i+1;j<4;j++) {
      const a=initial[i],b=initial[j];
      assert(Math.abs(a.x-b.x)>=a.r+b.r || Math.abs(a.y-b.y)>=a.r+b.r);
    }
    assert(at('maze_sprint',seed,1).balls.every((b,i)=>distance(b,initial[i])>.40));
    const [fx,fy,fw,fh]=s0.course.finish;
    const {rectangles}=captureGeometry({animation_preset:'maze_sprint',animation_seed:seed});
    const checks=rectangles.filter(r=>r.style==='#faf9ee'||r.style==='#263529');
    assert.equal(checks.length,8);assert.equal(Math.min(...checks.map(r=>r.x)),fx);
    assert.equal(Math.max(...checks.map(r=>r.x+r.w)),fx+fw);
    assert.equal(Math.min(...checks.map(r=>r.y)),fy);assert.equal(Math.max(...checks.map(r=>r.y+r.h)),fy+fh);
    let previous=initial;
    for(let frame=1;frame<48*90;frame++) {
      const s=at('maze_sprint',seed,frame);
      for(const [i,b] of s.balls.entries()) {
        assert(distance(b,previous[i])<4,'jumped through collider');
        if(b.arrived)assert(b.x+b.r>=fx && b.x-b.r<=fx+fw && b.y+b.r>=fy && b.y-b.r<=fy+fh);
        if(!b.out&&!b.arrived)for(const [x,y,w,h] of s.course.walls) {
          const overlap=Math.min(b.x+b.r-x,x+w-b.x+b.r,b.y+b.r-y,y+h-b.y+b.r);
          assert(overlap<.075,'square overlapped a wall');
        }
      }
      previous=s.balls.map(b=>({x:b.x,y:b.y}));
      if(s.result || frame===48*90-1) {
        bodyHits+=s.pairHits;eliminations+=s.balls.filter(b=>b.out).length;
        if(s.winner){winners.add(s.winner);finished++;}break;
      }
    }
  }
  assert(layouts.size>4 && winners.size>=2 && finished>=6);
  assert(bodyHits>=20 && eliminations>=1);
});

test('Two square racers exchange their incoming normal velocities on touching',()=>{
  const s=at('maze_sprint',73019,0),[a,b]=s.balls;
  Object.assign(a,{x:160,y:288,vx:68,vy:0});Object.assign(b,{x:160+a.r+b.r+.6,y:288,vx:-54,vy:0});
  s.balls[2].x=230;s.balls[3].x=265;
  at('maze_sprint',73019,1);
  assert(s.pairHits>0 && a.vx<-30 && b.vx>35);
  assert(b.x-a.x>=a.r+b.r-.015);
});

test('A bead is deflected only by a visible edge of the white triangle',()=>{
  const preset='cascade';
  const triangles=captureGeometry({animation_preset:preset,animation_seed:5041}).polygons.filter(p=>p.style==='#f4f1ef');
  assert.equal(triangles.length,1);
  const [a,,b]=triangles[0].points;
  const mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2},dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
  const center=triangles[0].points.reduce((p,q)=>({x:p.x+q.x/3,y:p.y+q.y/3}),{x:0,y:0});
  let nx=dy/len,ny=-dx/len;
  if((mid.x-center.x)*nx+(mid.y-center.y)*ny<0){nx=-nx;ny=-ny;}
  for(const [gap,touch] of [[.35,true],[3.5,false]]) {
    const seed=50420+Number(touch),s=at(preset,seed,0),ball=s.balls[0];
    Object.assign(ball,{x:mid.x+nx*(ball.r+gap),y:mid.y+ny*(ball.r+gap),vx:-nx*108,vy:-ny*108,mode:'fall',delay:0});
    at(preset,seed,1);
    assert.equal(s.shots,Number(touch));
    if(touch){assert(distance(s.deflection,mid)<1.2);assert(ball.vx*nx+ball.vy*ny>0);}
  }
});

test('A swept visible multiplier contact returns exactly its displayed number of beads',()=>{
  const preset='cascade',seed=1063;
  const {circles}=captureGeometry({animation_preset:preset,animation_seed:seed});
  const targets=circles.filter(c=>Math.abs(c.r-11.6)<.001);
  assert.equal(targets.length,4);
  for(const [lane,target] of targets.entries()) {
    for(const near of [false,true]) {
      const key=seed+lane*17+Number(near)+7,s=at(preset,key,0),ball=s.balls[0];
      const clearance=ball.r+target.r;
      Object.assign(ball,{mode:'fall',delay:0,lane,
        x:target.x+clearance+(near?.45:3.8),y:target.y,vx:-110,vy:0});
      at(preset,key,1);
      if(!near){assert.equal(s.lastMarker,undefined);assert.equal(s.score,1);continue;}
      assert.equal(s.lastMarker.lane,lane);assert(distance(s.lastMarker,target)<=clearance+.001);
      assert.equal(s.score,4-lane);
      assert(s.balls.every(b=>b.mode==='rim' && Math.abs(b.x-(200+152-b.r-.9))<.001));
    }
  }
});

test('Shrinking gates never reverse, never steer toward the ball, and can reach their physical minimum',()=>{
  let closed=0,escaped=0,smallest=Infinity;
  for(const [seed,extra] of [[4,{}],[52,{animation_spin:0}],[37,{animation_spin:-1.5}],[17,{animation_ball_size:170}]]) {
    let s=at('gate_carousel',seed,0,extra);
    let last=s.gates.map(g=>({...g})),previous={...s.balls[0]},score=0;
    let sawContraction=false;
    for(let frame=1;frame<60*90;frame++) {
      s=at('gate_carousel',seed,frame,extra);
      const gate=s.gates[score],before=last[score],ball=s.balls[0];
      if(before.activated!==undefined) {
        const delta=gate.a-before.a;
        assert(delta*before.speed>=-1e-8);assert(Math.abs(delta)<=Math.abs(before.speed)*dt+1e-8);
        assert(gate.r<=before.r+1e-8);sawContraction||=gate.r<before.r;
      }
      assert(distance(ball,previous)<6,'gate ejected its ball in one tick');
      const minimum=ball.r+1.25;
      if(gate.clearedAt!==undefined) {
        if(gate.closed) {
          assert(Math.abs(gate.r-minimum)<.001);closed++;
          assert(Math.hypot(ball.vx,ball.vy)<15,'forced launch at closure');
        } else {
          const a=Math.atan2(ball.y-172,ball.x-200);
          assert(Math.abs(Math.atan2(Math.sin(a-gate.a),Math.cos(a-gate.a)))<gate.halfGap);
          escaped++;
        }
      }
      smallest=Math.min(smallest,gate.r);score=s.score;
      if(s.result)break;
      previous={x:ball.x,y:ball.y};last=s.gates.map(g=>({...g}));
    }
    assert(sawContraction);
  }
  assert(escaped>8 && closed>0 && smallest<10);
});

test('Stacks descend monotonically and the rebound never leaves the viewport, including low gravity',()=>{
  for(const [seed,gravity] of [[4,.05],[37,1],[203,2.9]]) {
    let last=0,view=-Infinity,contactFloor=null,bounces=0,maxHeight=0;
    for(let f=0;f<64*90;f++) {
      const s=at('stack_depth',seed,f,{animation_gravity:gravity}),b=s.balls[0];
      assert(s.view+1e-8>=view);assert(s.score>=last);
      if(s.score>last) {assert(Math.abs((182+s.score*3.8)-(b.y+b.r))<=3.81);contactFloor=b.y;}
      if(contactFloor!==null && b.vy<0 && s.remainingLayers===0) {
        maxHeight=Math.max(maxHeight,contactFloor-b.y);bounces++;
        assert(b.y-s.view>65 && b.y-s.view<190);
      }
      view=s.view;last=s.score;
      if(s.result)break;
    }
    assert(maxHeight<83 && bounces>0 && last>3,'must penetrate and rebound at each tested gravity');
  }
});

test('The thousand-ring field paints feedback at the collision point and distinguishes an open passage',()=>{
  const preset='radial_sweep';
  for(const [seed,scenario] of [[71219,'hit'],[71220,'miss'],[71221,'pass']]) {
    const settings={animation_preset:preset,animation_seed:seed};
    const s=playbackStateAt(settings,0),b=s.balls[0],angle=scenario==='pass'?s.phase:Math.PI;
    const d=scenario==='pass'?80.8:81-b.r-(scenario==='hit'?.35:2.8);
    const nx=Math.cos(angle),ny=Math.sin(angle);
    Object.assign(b,{x:200+d*nx,y:172+d*ny,vx:110*nx,vy:110*ny});
    playbackStateAt(settings,dt);
    if(scenario==='hit') {
      assert.equal(s.score,0);assert(s.flash>.97 && b.vx*nx+b.vy*ny<0);
      const p={x:200+81*Math.cos(s.contact),y:172+81*Math.sin(s.contact)};
      const marks=captureGeometry(settings,dt).circles;
      assert(marks.some(m=>distance(p,m)<.1 && m.r<4),'expected a local impact pulse at the rim');
    } else {
      assert.equal(s.flash,0);assert.equal(s.score,Number(scenario==='pass'));
    }
  }
});

test('The rim multiplier splits on contact and does not multiply children again inside the same marker',()=>{
  for(const hit of [false,true]) {
    const preset='bloom_split',seed=hit?71331:71330,extra={animation_spin:0};
    const s=at(preset,seed,0,extra),b=s.balls[0],a=s.phase+(hit?0:Math.PI);
    const nx=Math.cos(a),ny=Math.sin(a);
    b.r=6;b.x=200+nx*(165-b.r-15-.4);b.y=172+ny*(165-b.r-15-.4);b.vx=nx*128;b.vy=ny*128;
    at(preset,seed,1,extra);
    assert.equal(s.balls.length,hit?2:1);
    if(hit) {
      const [p,q]=s.balls;
      assert(distance(p,q)>=p.r+q.r-.08);assert(s.balls.every(v=>v.onPort));
      at(preset,seed,2,extra);
      assert.equal(s.balls.length,2);
    }
  }
});

test('An incoming ball above the equator bounces off the visible rounded lip of an open bowl',()=>{
  const preset='cascade',seed=11931;
  const s=at(preset,seed,0),b=s.balls[0];
  const {circles}=captureGeometry({animation_preset:preset,animation_seed:seed});
  const inner=circles.find(c=>c.r===31 && c.a===0 && c.b===Math.PI);
  assert(inner);
  Object.assign(b,{mode:'fall',delay:0,lane:-1,x:inner.x-inner.r,y:inner.y-b.r-.9-.42,vx:0,vy:148});
  at(preset,seed,1);
  assert(b.vy<0 && b.y<=inner.y-b.r-.89);
  assert.equal(s.score,1);assert.equal(s.lastMarker,undefined);
});

test('The cascade arch closes precisely on the penultimate cup on the right and the outer return on the left',()=>{
  const {circles}=captureGeometry({animation_preset:'cascade',animation_seed:5});
  const arch=circles.find(c=>c.a===Math.PI && c.b===2*Math.PI);
  const cups=circles.filter(c=>c.a===0 && c.b===Math.PI).sort((a,b)=>a.r-b.r);
  assert.equal(cups.length,5);
  assert.equal(arch.x+arch.r,cups.at(-2).x+cups.at(-2).r);
  assert.equal(arch.x-arch.r,cups.at(-1).x-cups.at(-1).r);
  assert.equal(arch.y,cups.at(-1).y);
});
