import test from 'node:test';
import assert from 'node:assert/strict';
import {GAME_INFO, gameStateAt, playbackStateAt} from '../static/games.js';
import {mediaPlan} from '../static/compositor.js';

const chords = {animation_preset:'chord_growth', animation_seed:2026, animation_speed:4};
const duration = 120;

function firstChange(settings) {
  // Check at the same cadence as an exported 24 fps clip.
  for (let frame=1; frame<24*40; frame++) {
    const state=playbackStateAt(settings,frame/24,duration);
    if(state.c.id!==settings.animation_preset) return {frame,id:state.c.id,seed:state.c.seed};
  }
  assert.fail('The filled circle remained on screen for 40 seconds');
}

function snapshot(settings,time,clipLength=duration) {
  const state=playbackStateAt(settings,time,clipLength);
  return {id:state.c.id,seed:state.c.seed,tick:state.tick,score:state.score,
    balls:state.balls.map(({x,y,vx,vy,r})=>[x,y,vx,vy,r])};
}

test('A filled Хорды circle gives way to a moving catalog effect',()=>{
  const {frame,id}=firstChange(chords);
  const legacy=gameStateAt(chords,frame/24,duration);
  assert.equal(legacy.result?.won,true,'Хорды must reach the contact that fills the circle');
  assert.ok(legacy.result.at<=frame/24*4+1e-6);
  // Leave the terminal pose visible even at the minimum supported 15 fps.
  assert.ok(frame/24<=legacy.result.at/4+1/15+1/24+1/90);
  assert.ok(frame/24<8,'Do not leave a static full circle on the track');
  assert.equal(playbackStateAt(chords,(frame-1)/24,duration).c.id,'chord_growth');
  assert.ok(Object.hasOwn(GAME_INFO,id));
  const entry=snapshot(chords,frame/24);
  const later=snapshot(chords,(frame+12)/24);
  assert.equal(later.id,id);
  assert.ok(later.tick>entry.tick);
  assert.notDeepEqual(later.balls,entry.balls,'the next effect must actually move');
});

test('A working press can finish its real stroke sequence beyond the reference clip length',()=>{
  const s={animation_preset:'petal_press',animation_seed:2026};
  const time=GAME_INFO.petal_press.round+1;
  const state=playbackStateAt(s,time,120);
  assert.equal(state.c.id,'petal_press');
  assert.ok(state.score>1 && state.score<state.target);
});

test('A ×1 press also advances when it cannot grow a winning population',()=>{
  const s={animation_preset:'petal_press',animation_seed:2026,animation_multiplier:1};
  const state=playbackStateAt(s,GAME_INFO.petal_press.round+1,120);
  assert.notEqual(state.c.id,'petal_press');
  assert.ok(Object.hasOwn(GAME_INFO,state.c.id));
});

test('Editing, reopening and scrubbing a clip reproduce its seeded sequence',()=>{
  const frame=firstChange(chords).frame;
  const times=[0,(frame-1)/24,frame/24,(frame+12)/24,14,31];
  const expected=times.map(t=>snapshot(chords,t));
  for(const index of [5,0,2,4,1,3,0]) {
    const reopened=JSON.parse(JSON.stringify(chords));
    assert.deepEqual(snapshot(reopened,times[index]),expected[index]);
    assert.deepEqual(snapshot(reopened,times[index],60),expected[index]);
  }
  assert.equal(expected[0].id,chords.animation_preset);
  assert.equal(expected[0].seed,chords.animation_seed);
});

test('Editing a later card keeps the exact completion tick of an unchanged first scene',()=>{
  const s={animation_preset:'chord_growth',animation_seed:2026};
  const feedback=gameStateAt(s,32,120).result;
  assert.ok(feedback?.won);
  const goalTick=Math.round(feedback.at*90);
  let cutTick=goalTick;
  while(cutTick<goalTick+25&&playbackStateAt(s,cutTick/90,120).c.id===s.animation_preset)cutTick++;
  const before=snapshot(s,cutTick/90);
  assert.notEqual(before.id,s.animation_preset);
  const unused=Object.keys(GAME_INFO).find(id=>id!==s.animation_preset&&id!==before.id);
  const edited={...s,scene_variants:{[unused]:{animation_seed:11}}};
  assert.deepEqual(snapshot(edited,cutTick/90),before);
});

test('Old repeat settings also advance, and another seed can pick a different successor',()=>{
  const first=firstChange(chords);
  for(const animation_repeat of [true,false]) {
    assert.deepEqual(firstChange({...chords,animation_repeat}),first);
  }
  const alternatives=new Set([first.id]);
  for(const seed of [7,19,83,173]) {
    const next=firstChange({...chords,animation_seed:seed});
    assert.notEqual(next.id,chords.animation_preset);
    alternatives.add(next.id);
  }
  assert.ok(alternatives.size>1);
});

test('A trimmed insert keeps its scene time while the main clip pauses for a banner',()=>{
  const first=firstChange(chords);
  const start=first.frame/24-.5;
  const settings={...chords,duration:8,fps:24,layout:'top',secondary_enabled:true,
    secondary_kind:'bounce',timeline:{secondary:{start:0,end:8,source:start}},
    banner_enabled:true,banner_mode:'once',banner_events:[{at:.25}]};
  const project={settings,media:{banner:{kind:'video',duration:2}}};
  const sceneAt=t=>{
    const plan=mediaPlan(project,t);
    return snapshot(settings,plan.secondary.source,plan.secondaryDuration);
  };
  const paused=sceneAt(.25);
  assert.equal(paused.id,'chord_growth');
  assert.deepEqual(sceneAt(2.125),paused);
  assert.equal(sceneAt(2.5).id,first.id);
});
