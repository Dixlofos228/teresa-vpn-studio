import assert from 'node:assert/strict';
import test from 'node:test';
import {captionFacts} from '../static/caption-facts.js';
import {createCaptionPlan,factCaption} from '../static/caption-plan.js';

test('all 15 sourced captions fit platform limits',()=>{
  assert.equal(captionFacts.length,15);
  assert.equal(new Set(captionFacts.map(fact=>fact.id)).size,15);
  for(const fact of captionFacts) {
    assert.equal(new URL(fact.source).protocol,'https:');
    const caption=factCaption(fact);
    assert.ok(fact.description.length>=250);
    assert.ok(caption.length<=2200&&Buffer.byteLength(caption,'utf8')<=5000);
    assert.match(fact.hashtags,/^#[\p{L}\p{N}_]+(?: #[\p{L}\p{N}_]+)*$/u);
  }
});

test('each video deals unique captions to different accounts and keeps a retry stable',()=>{
  let draws=0;
  const pick=createCaptionPlan(captionFacts,()=>((++draws)%7)/7);
  const first=pick('video-a','account-0');
  const assignments=Array.from({length:15},(_,index)=>pick('video-a','account-'+index));
  assert.equal(new Set(assignments.map(fact=>fact.id)).size,15);
  assert.equal(pick('video-a','account-0'),first);
  assert.ok(pick('video-a','account-15'));
  const previousDraws=draws;
  assert.ok(pick('video-b','account-0'));
  assert.ok(draws>previousDraws);
});
