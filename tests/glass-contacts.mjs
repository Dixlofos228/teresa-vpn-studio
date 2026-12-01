import assert from 'node:assert/strict';
import test from 'node:test';
import {gameStateAt} from '../static/games.js';

const dt=1/90, cx=200,cy=172;
const near=(a,b,eps=1e-8)=>assert.ok(Math.abs(a-b)<eps,`${a} vs ${b}`);
const settings=(id,seed)=>({animation_preset:id,animation_seed:seed});
function ballAt(ball,x,y,vx,vy){
  Object.assign(ball,{x,y,vx,vy});
}
test('A high-speed ×2 entry consumes one ball, flashes the marker and releases exactly two at the inlet',()=>{
  const c=settings('glass_delta',703291),s=gameStateAt(c,0),pad=s.buttons[0],b=s.balls[0];
  ballAt(b,pad.x-33,pad.y,6000,0);
  gameStateAt(c,dt);
  assert.equal(pad.hits,1);near(pad.last,dt);
  assert.ok(!s.balls.includes(b));assert.equal(b.collected,true);
  assert.equal(s.balls.length,1);assert.equal(s.inletQueue.length,1);
  const lead=s.balls[0];near(lead.x,cx+143);near(lead.y,cy-5);assert(lead.vy>300);
  for(let tick=2;tick<14;tick++)gameStateAt(c,tick*dt);
  assert.equal(s.balls.length,1);assert.equal(pad.hits,1);
  gameStateAt(c,14*dt);
  assert.equal(s.inletQueue.length,0);assert.equal(s.balls.length,2);
  assert.equal(pad.hits,1);near(s.balls[1].x,cx+143);near(s.balls[1].y,cy-5);
  assert(lead.y>s.balls[1].y+lead.r*2);
});
test('The ×3, ×4 and ×5 deliver their entire award at the same inlet, one train per physical entry',()=>{
  for(let i=1;i<4;i++){
    const c=settings('glass_delta',22000+i),s=gameStateAt(c,0),pad=s.buttons[i],b=s.balls[0];
    for(const cell of s.cells)cell.live=false;
    ballAt(b,pad.x-1,pad.y,100,-4);gameStateAt(c,dt);
    assert.equal(pad.hits,1);assert.equal(s.balls.length,1);assert.equal(s.inletQueue.length,pad.n-1);
    let observed=1;
    for(let tick=2;tick<=55;tick++){
      gameStateAt(c,tick*dt);
      if(s.balls.length>observed){
        const released=s.balls.at(-1);near(released.x,cx+143);near(released.y,cy-5);observed++;
      }
    }
    assert.equal(pad.hits,1);assert.equal(s.inletQueue.length,0);assert.equal(observed,pad.n);
    assert.equal(s.balls.filter(m=>m.carrier).length,1);
  }
});
test('The glass reflects on the actual pane edge and breakage remains connected to the impact',()=>{
  const c=settings('glass_delta',551991),s=gameStateAt(c,0),b=s.balls[0];
  const contact=[cx,cy-72];
  ballAt(b,cx-b.r-1,contact[1],600,0);
  assert(s.cells.every(q=>q.live));
  gameStateAt(c,dt);
  assert(b.vx<0,'the center passed through the flat face');
  assert(b.x<=cx-b.r+.01);
  const broken=s.cells.filter(q=>!q.live);
  assert.ok(broken.length>0);assert.equal(broken.length,s.score);
  for(const q of broken)assert.ok(Math.hypot(q.x-contact[0],q.y-contact[1])<54);
});
test('A fast marble rebounds from the stroked lower guide before clearing the next lane',()=>{
  const c=settings('glass_delta',944131),s=gameStateAt(c,0),b=s.balls[0];
  const a=2.3,nx=Math.cos(a),ny=Math.sin(a),wall=104;
  ballAt(b,cx+nx*(wall-b.r-2),cy+ny*(wall-b.r-2),nx*2700,ny*2700);
  gameStateAt(c,dt);
  assert.ok(Math.hypot(b.x-cx,b.y-cy)<wall-b.r);
  assert.equal(s.buttons.reduce((sum,p)=>sum+p.hits,0),0);
});
test('The spiked ring serves identical launches; a previously frozen ball is the first divergence',()=>{
  for(const seed of [4,2026,99183]){
    const c=settings('spike_molt',seed),s=gameStateAt(c,0),{x,y,vx,vy}=s.launch;
    assert.equal(s.target,36);assert.equal(s.teeth.length,33);
    assert(Math.abs(vx)<1);assert(vy>0);
    const trajectory=[];
    let tick=0;
    for(;tick<600;tick++){
      const b=gameStateAt(c,tick*dt).balls[0];
      if(!b)break;
      trajectory.push([b.x,b.y,b.vx,b.vy]);
    }
    assert.equal(s.markers.length,1);
    while(!s.balls[0]&&tick<700)gameStateAt(c,++tick*dt);
    const serve=s.balls[0];assert.deepEqual([serve.x,serve.y,serve.vx,serve.vy],[x,y,vx,vy]);
    let firstContact=false;
    for(let i=1;i<trajectory.length;i++){
      const b=gameStateAt(c,(tick+i)*dt).balls[0],expected=trajectory[i];
      if(Math.hypot(b.x-expected[0],b.y-expected[1])<1e-8){near(b.vx,expected[2]);near(b.vy,expected[3]);continue;}
      const marker=s.markers[0];
      assert.ok(Math.hypot(b.x-marker.x,b.y-marker.y)<=b.r+marker.r+4);
      firstContact=true;break;
    }
    assert.ok(firstContact);
  }
  assert.notDeepEqual(gameStateAt(settings('spike_molt',4),0).launch,gameStateAt(settings('spike_molt',37),0).launch);
});
test('Every aperture uses its solid face for a bounce and its opening for an irreversible pass',()=>{
  for(const [id,radius] of [['aperture_wave',31],['layered_arcs',28]]){
    for(const [seed,gap,expectPass] of [[1452,Math.PI,false],[952,0,true]]){
      const c=settings(id,seed),s=gameStateAt(c,0),b=s.balls[0];
      s.gates[0].a=gap;
      ballAt(b,cx+radius-(expectPass?.5:b.r+3),cy,260,0);
      gameStateAt(c,dt);
      if(expectPass){assert.ok(s.score>=1);near(s.exits[0].radius,radius,.09);}
      else{assert.equal(s.score,0);assert.ok(b.vx<0);assert.ok(b.x<=cx+radius-b.r);}
    }
  }
});
test('The ball and moving field stay on screen through the end of a long insert',()=>{
  for(const id of ['aperture_wave','layered_arcs'])for(const seed of [4,37,2026]){
    const c=settings(id,seed);
    let last=[cx+1,cy],score=0;
    for(let tick=0;tick<=90*90;tick++){
      const s=gameStateAt(c,tick*dt),b=s.balls[0];
      const x=cx+(b.x-cx)*s.viewScale,y=cy+(b.y-cy)*s.viewScale;
      assert.ok(Math.hypot(x-cx,y-cy)<=151+b.r);
      assert.ok(Math.hypot(x-last[0],y-last[1])<11,'camera jumped between ticks');
      assert.ok(s.score>=score);assert.equal(s.chapter,0);
      last=[x,y];score=s.score;
    }
    assert.ok(score>8);
  }
});
test('The motor rotates and contracts continuously with no steering toward an approaching ball',()=>{
  for(const id of ['aperture_wave','layered_arcs']){
    const observations=[];
    for(const x of [-5,5]){
      const c={...settings(id,12542),animation_color:x<0?'#abcdef':'#fedcba'},s=gameStateAt(c,0);
      s.score=4; // Same four cleared layers in both experiments activate the contracting bank.
      ballAt(s.balls[0],cx+x,cy,20*x,-5);
      const before=s.gates[5].a;gameStateAt(c,dt);
      observations.push([s.gates[5].a-before,s.contraction]);
      assert.ok(s.contraction>0 && s.contraction<2);
      assert.ok(Math.abs(s.gates[5].a-before)>0 && Math.abs(s.gates[5].a-before)<.08);
    }
    near(observations[0][0],observations[1][0]);near(observations[0][1],observations[1][1]);
  }
});
test('The last ×5 is fully credited before the full-field result closes the pads',()=>{
  const c=settings('glass_delta',72991),s=gameStateAt(c,0),pad=s.buttons[3],b=s.balls[0];
  for(const cell of s.cells)cell.live=false;
  ballAt(b,pad.x-1,pad.y,100,0);
  for(let i=1;i<359;i++)s.balls.push({...b,x:cx-64,y:cy-62,vx:0,vy:0,trail:[]});
  gameStateAt(c,dt);
  assert.equal(pad.hits,1);assert.equal(s.balls.length+s.inletQueue.length,359+4);
  assert.equal(s.full,true);assert.equal(s.result,null);
  gameStateAt(c,.65);
  assert.equal(s.inletQueue.length,0);assert.equal(s.result.message,'Поле заполнено');
  assert.equal(pad.hits,1);assert.equal(s.balls.length,363);
});
