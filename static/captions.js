// All sizes are in the composition's 1080-pixel coordinate system.
import {clamp} from './editor-values.js';

export const CAPTION_STYLES = {
  pill:     {label:'Плашка', background:true},
  boxed:    {label:'Блок', background:true},
  outline:  {label:'Контур'},
  karaoke:  {label:'Караоке', accent:'#bdf34c', timed:true},
  marker:   {label:'Маркер', accent:'#ffe24f', timed:true},
  punch:    {label:'По слову', accent:'#ffcd5a', timed:true},
  print:    {label:'Печать', accent:'#9eeac9', background:true, timed:true, font:'JetBrains Mono'},
  quote:    {label:'Цитата', accent:'#ffc477', background:true, font:'Liberation Serif'},
  impact:   {label:'Объём', accent:'#f07253'}
};
export const CAPTION_FONTS=['Inter','JetBrains Mono','Liberation Serif','Arial','DejaVu Sans','Noto Sans','Roboto'];
const fontFiles=[
  ['Studio Inter','InterVariable.ttf',{weight:'100 900'}],
  ['Studio Mono','JetBrainsMono-Bold.ttf',{weight:'700'}],
  ['Studio Serif','LiberationSerif-BoldItalic.ttf',{weight:'700',style:'italic'}]
];
const families={'Inter':'Studio Inter','JetBrains Mono':'Studio Mono','Liberation Serif':'Studio Serif'};
let fontsReady, fontRevision=0;
export function loadCaptionFonts() {
  if(typeof document==='undefined'||!document.fonts) return Promise.resolve();
  if(!fontsReady) fontsReady=Promise.all(fontFiles.map(async ([family,file,descriptors])=>{
    const url=new URL('./media/caption-fonts/'+file,import.meta.url);
    const face=await new FontFace(family,'url("'+url.href+'")',descriptors).load();
    document.fonts.add(face);
  })).then(()=>{fontRevision++;});
  return fontsReady;
}

const getWords=text=>String(text??'').trim().split(/\s+/u).filter(Boolean);
export function validWordTimes(values,length) {
  if(!Array.isArray(values)||values.length!==length||!length) return false;
  let last=0;
  return values.every(pair=>{
    if(!Array.isArray(pair)||pair.length!==2) return false;
    const [a,b]=pair;
    if(!Number.isFinite(a)||!Number.isFinite(b)||a<last-.00001||a<0||b>1||b<=a) return false;
    last=b;return true;
  });
}

// Relative timings survive moving or stretching a cue on the timeline. The optional
// mapping covers trimming a source, changing playback rate, and inserting an intro.
export function mapSpeechCue(cue,mapTime,lower,upper) {
  const start=clamp(mapTime(cue.start),lower,upper),end=clamp(mapTime(cue.end),lower,upper);
  const result={text:cue.text,start,end};
  const full=getWords(cue.text);
  const words=Array.isArray(cue.words)?cue.words:validWordTimes(cue.word_times,full.length)?
    cue.word_times.map(([a,b],i)=>({text:full[i],start:cue.start+a*(cue.end-cue.start),end:cue.start+b*(cue.end-cue.start)})):null;
  if(!(end>start)||!Array.isArray(words)||!words.length) return result;
  const matched=words.filter(w=>w&&typeof w.text==='string'&&Number.isFinite(w.start)&&Number.isFinite(w.end)&&
    w.end>w.start&&mapTime(w.start)<end&&mapTime(w.end)>start);
  const spans=matched.map(w=>[clamp((mapTime(w.start)-start)/(end-start),0,1),clamp((mapTime(w.end)-start)/(end-start),0,1)]);
  if(!matched.length||!validWordTimes(spans,matched.length)) return result;
  if(full.length!==words.length || full.some((v,i)=>v!==words[i]?.text?.trim())) return result;
  result.text=matched.map(w=>w.text.trim()).join(' ');
  result.word_times=spans;
  return result;
}

function estimatedTimings(words) {
  const weights=words.map(word=>Math.max(2,Math.min(12,Array.from(word).length)));
  const total=weights.reduce((sum,v)=>sum+v,0);let elapsed=0;
  return weights.map(w=>{const a=elapsed/total;elapsed+=w;return [a,elapsed/total];});
}

const cache=new WeakMap();
function canvasFont(settings,style,size) {
  const wanted=settings.caption_font==='preset'||!settings.caption_font?style.font||'Inter':settings.caption_font;
  const family=CAPTION_FONTS.includes(wanted)?wanted:'Inter';
  const first=families[family]||family;
  const weight=family==='JetBrains Mono'||family==='Liberation Serif'?700:800;
  return (family==='Liberation Serif'?'italic ':'')+weight+' '+size+'px "'+first+'", "'+family+'", sans-serif';
}

function wrapLines(ctx,text,width,upper) {
  const lines=[];let idx=0;
  const space=ctx.measureText(' ').width;
  for(const paragraph of text.split('\n')) {
    let row={runs:[],w:0};
    for(const word of getWords(paragraph)) {
      const shown=upper?word.toLocaleUpperCase():word;
      let chunks=[shown];
      if(ctx.measureText(shown).width>width) {
        chunks=[];let part='';
        for(const char of shown) {
          if(part&&ctx.measureText(part+char).width>width) {chunks.push(part);part='';}
          part+=char;
        }
        if(part) chunks.push(part);
      }
      for(let j=0;j<chunks.length;j++) {
        const token=chunks[j],w=ctx.measureText(token).width;
        if(row.runs.length&&(j>0||row.w+space+w>width)) {lines.push(row);row={runs:[],w:0};}
        if(row.runs.length) row.w+=space;
        row.runs.push({text:token,w,x:row.w,i:idx});
        row.w+=w;
      }
      idx++;
    }
    lines.push(row);
  }
  return lines;
}
export function captionLayout(ctx,s,cue,maxW=1080,maxH=1600) {
  const name=Object.hasOwn(CAPTION_STYLES,s.caption_style)?s.caption_style:'pill';
  const style=CAPTION_STYLES[name],text=String(cue?.text||'Субтитры').trim();
  const requested=clamp(Number(s.caption_size)||65,12,180);
  const key=JSON.stringify([text,name,s.caption_font,requested,maxW,maxH,fontRevision]);
  let memo=cache.get(ctx);
  if(!memo){memo=new Map();cache.set(ctx,memo);}
  if(memo.has(key)) return memo.get(key);
  let size=requested,lines,h,w,lineHeight,padX,padY,font;
  const upper=name==='punch'||name==='impact';
  for(let i=0;i<8;i++){
    font=canvasFont(s,style,size);ctx.font=font;
    lineHeight=size*(name==='marker'?1.35:1.18);padX=size*.48;padY=size*.25;
    lines=wrapLines(ctx,text,maxW*.9-2*padX,upper);
    let count=lines.length,widest=Math.max(0,...lines.map(l=>l.w));
    if(style.timed) count=Math.min(2,count);
    if(name==='punch') {
      count=1;widest=Math.min(maxW*.82,Math.max(...getWords(text).map(word=>ctx.measureText(word.toLocaleUpperCase()).width),1));
    }
    w=Math.min(maxW*.95,widest+2*padX);h=lineHeight*count+2*padY;
    if(h<=maxH||size===12) break;
    size=Math.max(12,Math.floor(size*Math.min(.95,maxH/h)));
  }
  const words=getWords(text);
  const layout={name,style,words,estimated:estimatedTimings(words),w:Math.max(1,w),h,lines,font,size,lineHeight,padX,padY};
  if(memo.size>=64) memo.delete(memo.keys().next().value);
  memo.set(key,layout);return layout;
}

export function spokenWord(layout,cue,now) {
  const fraction=clamp((now-cue.start)/Math.max(.001,cue.end-cue.start),0,1);
  const spans=validWordTimes(cue.word_times,layout.words.length)?cue.word_times:layout.estimated;
  const index=spans.findIndex(([,end])=>fraction<end);
  const i=index<0?Math.max(0,spans.length-1):index;
  const [a,b]=spans[i]||[0,1];
  const active=fraction>=a&&fraction<=b;
  // Keep the previous page on screen in gaps while suppressing its highlight.
  const display=fraction<a?Math.max(0,i-1):i;
  return {index:display,active,progress:active?clamp((fraction-a)/Math.max(.000001,b-a),0,1):1};
}
function plate(ctx,x,y,w,h,r,color) {
  ctx.fillStyle=color;ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fill();
}
function darkInk(hex) {
  const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);
  return rgb[0]*.30+rgb[1]*.59+rgb[2]*.11>.57?'#111111':'#ffffff';
}
export function drawCaption(ctx,s,cue,now,ct) {
  const {name,style,w,h,size,lines,padX,lineHeight}=ct;
  const ink=s.caption_color||'#ffffff',bg=s.caption_background||'#000000',accent=s.caption_accent||style.accent;
  const active=style.timed?spokenWord(ct,cue,now):{index:-1,active:false};
  ctx.save();ctx.font=ct.font;ctx.textBaseline='middle';ctx.lineJoin='round';
  if(style.background) {
    if(name==='quote') ctx.globalAlpha=.85;
    plate(ctx,0,0,w,h,name==='pill'?size*.37:name==='print'?size*.17:3,bg);
    ctx.globalAlpha=1;
  }
  if(name==='quote') plate(ctx,0,0,size*.084,h,2,accent);
  if(name==='punch'){
    const word=ct.words[active.index]?.toLocaleUpperCase()||'';
    const gain=active.active?1+.09*Math.sin(Math.min(active.progress/.45,1)*Math.PI):1;
    ctx.translate(w/2,h/2);ctx.scale(gain,gain);ctx.textAlign='center';
    const max=w-2*padX;
    ctx.strokeStyle='#111';ctx.lineWidth=size*.14;ctx.strokeText(word,0,0,max);ctx.fillStyle=ink;ctx.fillText(word,0,0,max);
    const bar=Math.min(max,ctx.measureText(word).width);
    plate(ctx,-bar/2,size*.42,bar,size*.06,size*.025,accent);
    ctx.restore();return;
  }
  const selectedRow=style.timed?Math.max(0,lines.findIndex(l=>l.runs.some(run=>run.i===active.index))):0;
  const first=style.timed?Math.floor(selectedRow/2)*2:0;
  const rows=style.timed?lines.slice(first,first+2):lines;
  ctx.textAlign='left';
  for(let j=0;j<rows.length;j++) {
    const line=rows[j],left=name==='quote'||name==='print'?padX:(w-line.w)/2;
    const y=h/2+(j-(rows.length-1)/2)*lineHeight;
    for(const run of line.runs) {
      const x=left+run.x,highlight=run.i===active.index&&active.active;
      if(name==='print'&&run.i>active.index) continue;
      const text=name==='print'&&highlight?Array.from(run.text).slice(0,Math.ceil(Array.from(run.text).length*active.progress)).join(''):run.text;
      if(name==='impact') {
        ctx.fillStyle=accent;ctx.fillText(text,x+size*.07,y+size*.085);
      }
      if(name==='marker'&&highlight) plate(ctx,x-size*.075,y-size*.53,run.w+size*.15,size*1.07,size*.14,accent);
      if(['outline','karaoke','impact','marker'].includes(name)&&!(name==='marker'&&highlight)) {
        ctx.lineWidth=name==='impact'?size*.085:size*.12;ctx.strokeStyle='#121212';ctx.strokeText(text,x,y);
      }
      ctx.fillStyle=name==='marker'&&highlight?darkInk(accent):name==='karaoke'&&highlight?accent:ink;
      ctx.fillText(text,x,y);
      if(name==='print'&&highlight) {ctx.fillStyle=accent;ctx.fillRect(x+ctx.measureText(text).width+size*.025,y-size*.42,size*.055,size*.84);}
    }
  }
  ctx.restore();
}

export function paintCaptionCards(root,settings) {
  const cue={text:'Лови момент',start:0,end:1.4,word_times:[[0,.52],[.52,1]]};
  const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  for(const card of root.querySelectorAll('canvas[data-caption-card]')) {
    const s={...settings,caption_style:card.dataset.captionCard,caption_size:54};
    const ctx=card.getContext('2d'),ct=captionLayout(ctx,s,cue,560);
    const draw=t=>{
      ctx.setTransform(1,0,0,1,0,0);ctx.fillStyle='#292929';ctx.fillRect(0,0,card.width,card.height);
      const scale=Math.min((card.width-16)/ct.w,(card.height-8)/ct.h,.92);
      ctx.translate((card.width-ct.w*scale)/2,(card.height-ct.h*scale)/2);ctx.scale(scale,scale);
      drawCaption(ctx,s,cue,t,ct);
    };
    draw(.99);
    if(!ct.style.timed||reduced) continue;
    let frame=0;
    const button=card.closest('button');
    const stop=()=>{cancelAnimationFrame(frame);frame=0;draw(.99);};
    const start=()=>{
      if(frame) return;
      const origin=performance.now();
      function tick(t){if(!button.isConnected){frame=0;return;}draw(((t-origin)%1600)/1000);frame=requestAnimationFrame(tick);}
      frame=requestAnimationFrame(tick);
    };
    button.onpointerenter=start;button.onpointerleave=stop;button.onfocus=start;button.onblur=stop;
  }
}
