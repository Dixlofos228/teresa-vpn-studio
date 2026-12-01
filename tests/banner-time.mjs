import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults} from '../static/editor.js';
import {mediaPlan} from '../static/compositor.js';
import {contentDuration,timelineDate} from '../static/timeline.js';
import {bannerSlots,outputPoint,screenTime} from '../static/banner-time.js';
const main={kind:'video',duration:125},banner={kind:'video',duration:4.6},media={main,banner,audio:{duration:125}};
const s={...defaults,duration:125,banner_enabled:true,banner_mode:'auto',banner_seed:789,caption_enabled:true,captions:[{start:0,end:125,text:'Речь'}]};
test('Ads preserve the edit clock, speaking frame and full tail, and only one banner plays',()=>{
  const slots=bannerSlots(s,banner,contentDuration(s,media));
  assert(slots.length>=2);assert(slots[0].start>=20&&slots[0].start<=40);
  assert.deepEqual(slots,bannerSlots({...s},banner,125));
  for(const [i,slot] of slots.entries()) {
    if(i)assert(slot.start-slots[i-1].end>=40&&slot.start-slots[i-1].end<=60);
    for(const delta of [0,.7,1.9,4.5]) {
      const p=mediaPlan({settings:s,media},slot.start+delta);
      assert(p.pause);assert(p.main.held&&p.secondary.held&&p.audio.held);assert.equal(p.cue,null);
      assert(Math.abs(p.main.source-slot.at)<1e-7);
      assert(Math.abs(p.banner.source-delta)<1e-7);
    }
    const resumed=mediaPlan({settings:s,media},slot.end+.15);
    assert(!resumed.main.held&&!resumed.banner.active&&resumed.cue);
    assert(Math.abs(resumed.main.source-slot.at-.15)<1e-6);
    assert(Math.abs(resumed.audio.source-resumed.main.source)<1e-7);
  }
  const duration=timelineDate(s,media);
  assert(Math.abs(mediaPlan({settings:s,media},duration-.1).main.source-124.9)<1e-6);
  for(const t of [0,4,38,62,111,125])assert(Math.abs(outputPoint(slots,screenTime(slots,t)).content-t)<1e-6);
});
test('One-shot, short projects, stills, custom trim and disabling the banner',()=>{
  assert.equal(bannerSlots({...s,banner_mode:'once'},banner,125).length,1);
  assert.equal(bannerSlots(s,banner,19.95).length,0);
  const custom={...s,banner_events:[{at:2,source:.4,length:1.8}]};
  const slot=bannerSlots(custom,banner,10)[0];
  assert.deepEqual(slot,{at:2,start:2,end:3.8,source:.4});
  assert.deepEqual(bannerSlots({...s,banner_enabled:false},banner,125),[]);
  assert.equal(bannerSlots({...s,banner_events:[{at:3}]},{kind:'image'},10)[0].end,8);
  const manual={...s,banner_mode:'overlay',timeline:{banner:{start:5,end:125,source:0}}};
  assert.equal(mediaPlan({settings:manual,media},10).banner.active,false);
});
