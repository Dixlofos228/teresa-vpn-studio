import test from 'node:test';
import assert from 'node:assert/strict';
import {CAPTION_STYLES,captionLayout,spokenWord,mapSpeechCue,validWordTimes} from '../static/captions.js';

const settings={caption_font:'preset',caption_size:65};
function context(){
  return {font:'',measureText(text){return {width:Array.from(text).length*Number(this.font.match(/(\d+(?:\.\d+)?)px/)?.[1]||65)*.64};}};
}

test('Whisper words keep the sound onset, silent pauses and stable timing after a cue move',()=>{
  const input={start:10,end:13,text:'Есть длинная пауза',words:[
    {text:'Есть',start:10,end:10.22},{text:'длинная',start:10.26,end:10.81},{text:'пауза',start:12.5,end:13}]};
  const cue=mapSpeechCue(input,t=>1+(t-10)/2,0,8);
  assert.equal(cue.start,1);assert.equal(cue.end,2.5);
  assert.ok(validWordTimes(cue.word_times,3));
  const layout=captionLayout(context(),{...settings,caption_style:'marker'},cue);
  assert.equal(spokenWord(layout,cue,1.23).index,1);
  assert.equal(spokenWord(layout,cue,2).active,false);
  assert.equal(spokenWord(layout,cue,2.26).index,2);
  const moved={...cue,start:5,end:6.5};assert.deepEqual(spokenWord(layout,moved,6),spokenWord(layout,cue,2));
  const cut=mapSpeechCue(input,t=>t,10.9,13);assert.equal(cut.text,'пауза');assert.equal(cut.word_times.length,1);
});

test('Every subtitle preset wraps Cyrillic, newlines and oversized tokens inside the safe area',()=>{
  const cue={text:'Как оформить\nдлинноесловобезпробелов'.repeat(5),start:1,end:4};
  for(const name of Object.keys(CAPTION_STYLES)){
    const l=captionLayout(context(),{...settings,caption_style:name},cue,1080,850);
    assert.ok(l.w>0&&l.w<=1026&&l.h<=850,name);
    for(const line of l.lines){assert(line.w<=972,name);for(const run of line.runs)assert(run.i<l.words.length);}
    assert.equal(spokenWord(l,cue,1).index,0,name);assert.equal(spokenWord(l,cue,4).index,l.words.length-1,name);
  }
  assert.equal(validWordTimes([[0,.7],[.5,1]],2),false);
  assert.equal(validWordTimes([[0,.4],[NaN,1]],2),false);
});
