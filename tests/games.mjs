import assert from 'node:assert/strict';
import {GAME_INFO,gameStateAt} from '../static/games.js';

function snapshot(settings,time,total) {
  const state=gameStateAt(settings,time,total);
  return JSON.stringify({
    chapter:state.chapter,wave:state.wave,score:state.score,target:state.target,
    events:state.events,balls:state.balls,particles:state.particles,result:state.result,
    rings:state.rings,radius:state.radius,opening:state.opening,
  });
}

const timeline=100.6333;
for(const id of Object.keys(GAME_INFO)) {
  const hashes=new Set();
  let progressEvents=0,visibleMotion=0;
  for(const seed of [4,37,2026,84319]) {
    const settings={animation_preset:id,animation_seed:seed};
    const initial=gameStateAt(settings,.5,timeline);
    hashes.add(JSON.stringify(initial.balls.map(b=>[b.x,b.y,b.vx,b.vy])));
    let previous='';
    for(let t=0;t<timeline;t+=.13) {
      const s=gameStateAt(settings,t,timeline);
      for(const b of s.balls) {
        assert.ok([b.x,b.y,b.vx,b.vy,b.r].every(Number.isFinite),id+' body diverged');
        assert.ok(b.r>0,id+' invalid radius');
      }
      assert.ok(s.score>=0 && s.target>0 && s.remaining>=0);
      const geometry=JSON.stringify(s.balls.map(b=>[b.x,b.y]));
      if(t<12 && geometry!==previous) visibleMotion++;
      if(s.events>0) progressEvents++;
      assert.equal(s.chapter,0,id+' restarted a round without permission');
      previous=geometry;
    }
    // Seeks can move backward from a long source and return to any exact simulation tick.
    for(const time of [97.88,.43,25.63,83.47,3.48]) {
      const before=snapshot(settings,time,timeline);
      snapshot(settings,0,timeline);
      assert.equal(snapshot(settings,time,timeline),before,id+' seek mismatch');
    }
    const end=gameStateAt(settings,timeline,timeline);
    assert.equal(end.chapter,0);
    const repeat={...settings,animation_repeat:true};
    assert.equal(gameStateAt(repeat,GAME_INFO[id].round+.02,timeline).chapter,1);
    assert.equal(gameStateAt(settings,GAME_INFO[id].round+.02,timeline).chapter,0);
    const short=gameStateAt(settings,4.99,5);
    assert.equal(short.chapter,0);
    assert.equal(snapshot(settings,4.99,5),snapshot(settings,4.99,timeline),id+' trimming caused a different collision sequence');
  }
  assert.equal(hashes.size,4,id+' reused trajectories across seeds');
  assert.ok(visibleMotion>40 && progressEvents>200,id+' never played through an interaction');
  console.log('✓',id,'long playback, four seeds, source duration, matching short and long clips, backward and forward seek');
}

const spiral={animation_preset:'spiral',animation_seed:0,animation_gravity:2.5};
let gateCount=0,glassFragments=0,fell=0,prevPhase=0,wave=-1,previous=null,drops=0,clearAttempts=0;
for(let t=0;t<18;t+=1/90) {
  const s=gameStateAt(spiral,t);
  if(wave===s.wave && !s.drop) assert.ok(s.p>=prevPhase-1e-10,'spiral runner reversed');
  if(previous&&wave===s.wave) {
    if(previous.drop) {
      assert.ok(s.drop,'falling marble reattached to the rail');
      if(previous.ball&&s.balls[0]) {
        assert.ok(s.balls[0].vy>=previous.ball.vy-1e-9,'falling marble reset its velocity');
        assert.ok(Math.abs(s.balls[0].x-previous.ball.x)<3.3,'falling marble jumped');
      }
    } else if(s.drop&&s.p<15) {
      assert.equal(s.balls[0].x,previous.ball.x,'the stall moved the ball');
      assert.equal(s.balls[0].vx,0);
      assert.equal(s.balls[0].vy,0);
      drops++;
    }
  } else if(wave>=0) {
    assert.ok(s.p<.12,'fresh wave must begin at the outer entrance');
    clearAttempts++;
  }
  previous={drop:s.drop,ball:s.balls[0]&&{x:s.balls[0].x,vy:s.balls[0].vy}};
  prevPhase=s.p;wave=s.wave;
  assert.equal(s.score,s.gates.filter(g=>!g.live).length);
  gateCount=Math.max(gateCount,s.score);
  glassFragments+=s.particles.filter(p=>p.shards && p.vy>0).length;
  if(s.drop && s.balls[0]?.vy>0) fell++;
}
assert.ok(gateCount>12 && glassFragments>0 && fell>0 && drops>0 && clearAttempts>0,'spiral needs breaking panes, falling shards and gravity release');

const ringSettings={animation_preset:'rings',animation_seed:37,animation_spin:1,animation_ring_count:9,animation_ring_gap:60};
const ringStart=gameStateAt(ringSettings,0).rings.map(r=>r.omega);
assert.ok(new Set(ringStart.map(Math.abs)).size===9,'ring angular speeds must differ');
let previousRing=null,reversed=0;
for(let t=0;t<18;t+=1/90) {
  const state=gameStateAt(ringSettings,t);
  const current=state.rings.map(r=>({...r}));
  if(previousRing?.wave===state.wave) for(const [i,next] of current.entries()) {
    const old=previousRing.rings[i];
    if(next.passedAt!==null&&old.passedAt===null) {
      assert.equal(next.omega,-old.omega);
      assert.ok(Math.abs(next.angle-old.angle)<.05,'reversing a ring jumped its phase');
      reversed++;
    }
  }
  previousRing={wave:state.wave,rings:current};
}
assert.ok(reversed>=4,'not enough independently observed ring reversals');

const trapSettings={animation_preset:'trap',animation_seed:11,animation_spin:1};
let previousTrap=null,wallImpacts=0,escape=0;
for(let t=0;t<22;t+=1/90) {
  const state=gameStateAt(trapSettings,t);
  const b=state.balls[0];
  if(previousTrap?.wave===state.wave) {
    assert.ok(state.radius<=previousTrap.radius+1e-9,'a trapped collision reset the moving wall');
    assert.ok(Math.hypot(b.x-previousTrap.x,b.y-previousTrap.y)<7.5,'trap collision teleported the marble');
    if(state.hitAt!==undefined&&state.hitAt!==previousTrap.hitAt) wallImpacts++;
    if(previousTrap.score<2&&state.score===2) escape++;
  }
  previousTrap={wave:state.wave,hitAt:state.hitAt,radius:state.radius,x:b.x,y:b.y,score:state.score};
}
assert.ok(wallImpacts>0&&escape>0,'must demonstrate both a trap wall bounce and an escape');

const bricks={animation_preset:'breaker',animation_seed:471};
const lanes=new Set();
for(let t=0;t<21;t+=.08) {
  const s=gameStateAt(bricks,t);
  assert.equal(s.score,s.bricks.filter(b=>!b.live).length);
  for(const b of s.bricks) if(!b.live) lanes.add(b.x);
}
assert.ok(lanes.size>=4,'paddle must reach several lanes');

const pins={animation_preset:'bounce',animation_seed:457,animation_multiplier:3};
let sprung=false,payout=false,landed=false;
for(let t=0;t<15;t+=.05) {
  const s=gameStateAt(pins,t);
  sprung ||=s.balls.some(b=>b.rebound!=null && b.vy<0);
  payout ||=s.score>0;
  landed ||=s.balls.some(b=>b.landed!==undefined && b.vy===0);
}
assert.ok(sprung && payout && landed,'spring pocket must pay, rebound and land');
console.log('✓ irreversible spiral fall, ring reversals, continuous trap contacts, multicolumn bricks and multiplier springs');

const {REFERENCE_COLLECTION}=await import('../static/reference-collection.js');
assert.equal(new Set(REFERENCE_COLLECTION.map(item=>item.url)).size,23);
assert.equal(REFERENCE_COLLECTION.filter(item=>!item.preset).length,1);
assert.deepEqual(Object.keys(GAME_INFO),REFERENCE_COLLECTION.flatMap(item=>item.preset?[item.preset]:[]));
assert.equal(Object.hasOwn(GAME_INFO,'spiral'),false);
assert.equal(gameStateAt({animation_preset:'spiral'},0).c.id,'spiral');
console.log('✓ the animation catalog contains only the reviewed collection');
