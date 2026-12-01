import {loadCaptionFonts} from './captions.js';
import {ALL_FORMATS, Input, UrlSource, Output, Mp4OutputFormat, StreamTarget, AudioBufferSink,
  CanvasSink, CanvasSource, EncodedPacket, EncodedAudioPacketSource, canEncodeVideo} from './vendor/mediabunny.mjs';
import encodeAac from './vendor/fdk/aac-encode.js';
import {drawFrame,mediaPlan} from './compositor.js';
import {bannerSlots,screenTime} from './banner-time.js';
import {timelineDate,trackWindow,contentDuration} from './timeline.js';
import {loadPhotoInserts} from './photo-inserts.js';

const sampleRate=48000;
const roleList=['main','secondary','webcam','banner'];

function urlInput(url) {
  return new Input({formats:ALL_FORMATS,source:new UrlSource(new URL(url,location.href),{
    getRetryDelay:attempt=>attempt<2?.25:null,maxCacheSize:12*1024**2,
  })});
}

function loadImage(url) {
  return new Promise((resolve,reject)=>{
    const image=new Image();
    image.onload=()=>resolve(image);
    image.onerror=()=>reject(new Error('Не удалось открыть изображение в проекте.'));
    image.src=url;
  });
}

export function audioSegments(project,role,duration) {
  const {settings:s,media}=project,base=contentDuration(s,media);
  const slots=bannerSlots(s,media.banner,base);
  const track=trackWindow(s,role,base,media);
  const main=trackWindow(s,'main',base,media),banner=trackWindow(s,'banner',base,media);
  const manualHold=s.banner_enabled&&media.banner&&s.banner_mode==='pause';
  const first=Math.max(main.start,banner.start),last=Math.min(main.end,banner.end);
  const intro=main.start+Math.min(Number(s.intro_duration)||0,(main.end-main.start)*.75,
    Math.max(0,(media.main?.duration||0)-(Number(s.intro_start)||0)));
  const edges=[track.start,track.end,main.start,main.end,banner.start,banner.end,intro,
    intro+(manualHold?Math.max(0,last-first):0)];
  if(role==='secondary') {
    const period=media.secondary?.duration;
    if(s.secondary_kind!=='clip'||!s.secondary_enabled||s.layout==='full'||!(period>0))return [];
    for(let x=track.start+period-track.source%period;x<track.end;x+=period)edges.push(x);
  }
  const times=[0,duration,...edges.map(t=>screenTime(slots,t)),...slots.flatMap(b=>[b.start,b.end])];
  const points=[...new Set(times.filter(t=>t>=0&&t<=duration))].sort((a,b)=>a-b);
  const spans=[];
  for(let i=1;i<points.length;i++) {
    const first=points[i-1],last=points[i],mid=(first+last)/2;
    const point=mediaPlan(project,mid)[role];
    if(!point.active||point.held) continue;
    const source=Math.max(0,point.source-(mid-first)*point.rate);
    const previous=spans.at(-1);
    if(previous&&previous.last===first&&previous.rate===point.rate&&
        Math.abs(previous.source+(first-previous.first)*point.rate-source)<1e-5) previous.last=last;
    else spans.push({first,last,source,rate:point.rate});
  }
  return spans;
}

// Decode only the selected source ranges, including separate ranges around intro cuts and holds.
async function mixTrack(project,role,input,channels,duration,gain) {
  const track=await input.getPrimaryAudioTrack();
  if(!track) throw new Error('Не удалось прочитать звуковую дорожку исходника.');
  if(!await track.canDecode()) throw new Error('Этот аудиокодек не поддерживается устройством.');
  const epoch=Math.max(0,await input.getFirstTimestamp());
  const sink=new AudioBufferSink(track);
  for(const span of audioSegments(project,role,duration)) {
    const source=span.source+epoch;
    const sourceEnd=source+(span.last-span.first)*span.rate;
    for await(const chunk of sink.buffers(source,sourceEnd)) {
      const buffer=chunk.buffer;
      const lo=Math.max(0,Math.ceil(Math.max(span.first,span.first+(chunk.timestamp-source)/span.rate)*sampleRate-1e-6));
      const hi=Math.min(channels[0].length,Math.ceil(Math.min(span.last,span.first+
        (chunk.timestamp+buffer.duration-source)/span.rate)*sampleRate-1e-6));
      if(hi<=lo)continue;
      const step=span.rate*buffer.sampleRate/sampleRate;
      const initial=(source+(lo/sampleRate-span.first)*span.rate-chunk.timestamp)*buffer.sampleRate;
      for(let c=0;c<2;c++){
        const values=buffer.getChannelData(Math.min(c,buffer.numberOfChannels-1)),dest=channels[c];
        let at=initial;
        for(let index=lo;index<hi;index++,at+=step){
          const position=Math.max(0,Math.min(values.length-1,at));
          const left=Math.floor(position);
          dest[index]+=(values[left]+(values[Math.min(left+1,values.length-1)]-values[left])*(position-left))*gain;
        }
      }
    }
  }
}

async function addAudio(channels,source,duration) {
  const encoder=await encodeAac({sampleRate,channels:2,bitrate:160,requirePriming:true});
  const delay=encoder.priming??0, frameLength=encoder.frameLength??1024;
  // AudioSpecificConfig: AAC-LC, 48 kHz, 2 channels.
  const config={codec:'mp4a.40.2',sampleRate,numberOfChannels:2,description:new Uint8Array([0x11,0x90])};
  let sample=-delay;
  async function submit(data) {
    for(let i=0;i<data.length;){
      if(data[i]!==255||(data[i+1]&0xf6)!==0xf0||i+7>data.length) throw new Error('Повреждён пакет AAC.');
      const size=((data[i+3]&3)<<11)|(data[i+4]<<3)|(data[i+5]>>5);
      if(size<7||i+size>data.length)throw new Error('Неполный пакет AAC.');
      if(sample>=0&&sample<channels[0].length) {
        await source.add(new EncodedPacket(data.slice(i+7,i+size),'key',sample/sampleRate,
          Math.min(frameLength/sampleRate,duration-sample/sampleRate)),{decoderConfig:config});
      }
      sample+=frameLength;
      i+=size;
    }
  }
  try {
    for(let start=0;start<channels[0].length;start+=8192)
      await submit(await encoder.encode(channels.map(channel=>channel.subarray(start,start+8192))));
    await submit(await encoder.flush());
    source.close();
  } finally {encoder.free?.();}
}

async function prepareReader(asset,role,plans,getInput) {
  if(!asset)return null;
  if(asset.kind==='image')return {image:await loadImage(asset.url)};
  const points=plans.filter(p=>p[role].active);
  if(!points.length)return null;
  const input=getInput(asset.url),track=await input.getPrimaryVideoTrack();
  if(!track||!await track.canDecode()) throw new Error('На устройстве отсутствует декодер для видео «'+asset.name+'».');
  const epoch=Math.max(0,await input.getFirstTimestamp());
  const first=await track.getFirstTimestamp();
  const times=points.map(p=>Math.max(first,epoch+Math.min(p[role].source,Math.max(0,asset.duration-.0001))));
  const iterator=new CanvasSink(track,{poolSize:2}).canvasesAtTimestamps(times);
  return {iterator};
}

export async function renderMP4(project,{write,progress=()=>{},poster}) {
  const s=project.settings, fps=Math.max(15,Math.min(60,Number(s.fps)||30));
  if(s.caption_enabled && s.captions?.length) await loadCaptionFonts();
  const width=Number(s.quality)===720?720:1080,height=width*16/9;
  const frames=Math.max(1,Math.round(timelineDate(s,project.media)*fps)),duration=frames/fps;
  const bitrate=Math.round(width*height*fps*.16);
  const level=width===1080?(fps>30?'2a':'28'):(fps>30?'20':'1f');
  const profiles=[undefined,'avc1.4200'+level,'avc1.42e0'+level,'avc1.4d00'+level,'avc1.42002a'];
  let videoConfig=null;
  for(const profile of profiles) {
    const config={width,height,bitrate,frameRate:fps,...(profile?{fullCodecString:profile}:{})};
    if(await canEncodeVideo('avc',config)) {
      videoConfig={codec:'avc',bitrate,keyFrameInterval:2,...(profile?{fullCodecString:profile}:{})};
      break;
    }
  }
  if(!videoConfig)throw new Error('Кодирование H.264 недоступно при выбранном разрешении. Проверьте системный видеокодек или выберите 720p.');
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d',{alpha:false});
  const plans=Array.from({length:frames},(_,i)=>mediaPlan(project,i/fps));
  const assets={...project.media};
  const photos=s.secondary_kind==='photos'?await loadPhotoInserts():null;
  if(!assets.main&&project.demo)assets.main={kind:'image',url:'/media/ridge.png'};
  if(s.secondary_kind!=='clip')delete assets.secondary;
  if(s.secondary_kind==='webcam')assets.webcam ||= assets.main;
  else delete assets.webcam;
  if(!s.banner_enabled)delete assets.banner;
  const cache=new Map(), readers={};
  function getInput(url) {
    if(!cache.has(url))cache.set(url,urlInput(url));
    return cache.get(url);
  }
  let output,finished=false;
  try {
    for (const role of roleList) readers[role]=await prepareReader(assets[role],role,plans,getInput);
    const volumes={banner:s.banner_volume??100,main:s.main_volume??100,secondary:s.secondary_volume??0,audio:s.music_volume??45};
    const audioTracks=Object.keys(volumes).filter(role=>!s.muted&&assets[role]?.has_audio&&
      volumes[role]>0&&audioSegments(project,role,duration).length);
    const channels=audioTracks.length?[new Float32Array(Math.ceil(duration*sampleRate)),new Float32Array(Math.ceil(duration*sampleRate))]:null;
    for(const role of audioTracks) await mixTrack(project,role,getInput(role==='banner'&&assets.banner.audio_url||assets[role].url),channels,duration,
      volumes[role]/100);
    const target=new StreamTarget(new WritableStream({write:({position,data})=>write(position,data)}),
      {chunked:true,chunkSize:1024**2});
    output=new Output({format:new Mp4OutputFormat({fastStart:false}),target});
    const video=new CanvasSource(canvas,videoConfig);
    output.addVideoTrack(video,{frameRate:fps});
    const audio=channels?new EncodedAudioPacketSource('aac'):null;
    if(audio)output.addAudioTrack(audio);
    await output.start();
    async function renderVideo() {
      let previous=-1;
      for(let i=0;i<frames;i++) {
        const sources={photos};
        for(const role of roleList){
          const reader=readers[role];
          if(!reader||!plans[i][role].active)continue;
          sources[role]=reader.image || (await reader.iterator.next()).value?.canvas;
          if(!sources[role])throw new Error('Не удалось получить кадр исходника «'+(assets[role].name||role)+'».');
        }
        drawFrame(ctx,project,i/fps,sources);
        if(i===Math.min(frames-1,Math.floor(fps/2))&&poster) {
          const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
          if(blob)await poster(blob);
        }
        await video.add(i/fps,1/fps);
        const pct=Math.floor(5+(i+1)/frames*92);
        if(pct!==previous) {previous=pct;await progress(pct);}
      }
      video.close();
    }
    await Promise.all([renderVideo(),audio?addAudio(channels,audio,duration):null]);
    await output.finalize();finished=true;
    return {width,height,fps,duration};
  } finally {
    if(output&&!finished)await output.cancel().catch(()=>{});
    for(const reader of Object.values(readers))await reader?.iterator?.return().catch(()=>{});
    for(const input of cache.values())input.dispose();
  }
}
