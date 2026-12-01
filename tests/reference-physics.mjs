import assert from 'node:assert/strict';
import test from 'node:test';
import {gameStateAt} from '../static/games.js';

test('The 1000-ring field loses rings only while the ball crosses the inner rim',()=>{
  const settings={animation_preset:'radial_sweep',animation_seed:2026};
  let cleared=0;
  for(let frame=0;frame<20*90;frame++) {
    const state=gameStateAt(settings,frame/90);
    assert.equal(state.target,1000);
    if(state.score===cleared) continue;
    assert.ok(state.score>cleared);
    const ball=state.balls[0];
    assert.ok(Math.abs(Math.hypot(ball.x-200,ball.y-172)-81)<4.25);
    cleared=state.score;
  }
  assert.ok(cleared>900);
});

test('Web anchors stay at real rim contacts and the active gate moves first',()=>{
  const web={animation_preset:'chord_weave',animation_seed:37};
  const state=gameStateAt(web,24);
  assert.ok(state.knots.length>4);
  for(const [x,y] of state.knots) assert.ok(Math.abs(Math.hypot(x-200,y-172)-165)<.001);

  const gate={animation_preset:'gate_carousel',animation_seed:37};
  for(const t of [.35,2,14,39]) {
    const frame=gameStateAt(gate,t);
    assert.ok(frame.gates.slice(frame.score+1).every(ring=>ring.a===-Math.PI/2));
  }
});

test('Multiplier bowls repopulate the inlet only after a visible marker contact',()=>{
  const settings={animation_preset:'cascade',animation_seed:4};
  let population=1,branches=0;
  assert.equal(gameStateAt(settings,0).balls.length,population);
  for(let frame=1;frame<=29*90;frame++) {
    const state=gameStateAt(settings,frame/90);
    if(state.balls.length>population) {
      assert.equal(state.lastMarker?.at,state.t);
      assert.ok(state.balls.some(b=>b.mode==='rim'&&b.delay>0));
      branches++;
    }
    population=state.balls.length;
  }
  assert.ok(branches>2 && population>1 && population<=360);
});

test('The loaded vise carries large neighboring color groups into the release',()=>{
  const settings={animation_preset:'jaw_press',animation_seed:2026};
  let filled;
  // Population is the outcome of actual strokes. Its count at a fixed source
  // timestamp is not an invariant across seeded launches or speed settings.
  for(let tick=0;tick<=90*110;tick+=15){
    const state=gameStateAt(settings,tick/90);
    if(state.released===null && state.score>state.target*.62){filled=state;break;}
  }
  assert.ok(filled?.lastCapture?.parents>0,'the vise must first load through real captures');
  const balls=filled.balls;
  assert.ok(new Set(balls.map(ball=>ball.color)).size>=3);
  let matched=0;
  for(const ball of balls) {
    let best,nearest=Infinity;
    for(const other of balls) {
      if(other===ball) continue;
      const d=(ball.x-other.x)**2+(ball.y-other.y)**2;
      if(d<nearest){nearest=d;best=other;}
    }
    if(ball.color===best.color) matched++;
  }
  assert.ok(matched/balls.length>.80);
  let released;
  for(let t=filled.t;t<125;t+=.12){
    const state=gameStateAt(settings,t);
    if(state.released!==null){released=state;break;}
  }
  assert.ok(released?.result?.won);
  const colors=new Map(released.balls.map(b=>[b,b.color]));
  const later=gameStateAt(settings,released.t+.6);
  assert.ok(later.balls.every(b=>colors.get(b)===b.color),'marbles must keep their dye during discharge');
});

