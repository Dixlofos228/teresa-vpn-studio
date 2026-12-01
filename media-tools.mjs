import {open} from 'node:fs/promises';
import {Input, ALL_FORMATS, CustomSource, Output, Mp4OutputFormat, StreamTarget,
  EncodedVideoPacketSource, EncodedAudioPacketSource, EncodedPacketSink} from './static/vendor/mediabunny.mjs';

async function input(path) {
  const file=await open(path,'r');
  return new Input({formats:ALL_FORMATS,source:new CustomSource({
    getSize:async()=>(await file.stat()).size,
    read:async(start,end)=>{
      const data=Buffer.allocUnsafe(end-start);
      let offset=0;
      while(offset<data.length) {
        const {bytesRead}=await file.read(data,offset,data.length-offset,start+offset);
        if (!bytesRead) throw new Error('Источник оказался короче заявленного размера.');
        offset+=bytesRead;
      }
      return data;
    },
    dispose:()=>file.close(),prefetchProfile:'fileSystem',
  })});
}

async function probe(source) {
  const [video,audio,duration]=await Promise.all([source.getPrimaryVideoTrack(),source.getPrimaryAudioTrack(),
    source.getDurationFromMetadata().then(value=>value??source.computeDuration())]);
  if (!(video||audio)||!(duration>0)) throw new Error('Файл не содержит доступной дорожки.');
  return {has_video:!!video,has_audio:!!audio,width:video?await video.getDisplayWidth():0,
    height:video?await video.getDisplayHeight():0,duration,still:false};
}

async function remux(videoInput,audioInput,path) {
  const [video,audio]=await Promise.all([videoInput.getPrimaryVideoTrack(),audioInput.getPrimaryAudioTrack()]);
  if (!video || (audioInput!==videoInput && !audio)) throw new Error('В исходнике отсутствует дорожка.');
  const file=await open(path,'wx');
  try {
    const stream=new WritableStream({async write({position,data}) {
      let offset=0;
      while(offset<data.length) {
        const {bytesWritten}=await file.write(data,offset,data.length-offset,position+offset);
        if (!bytesWritten) throw new Error('Не удалось записать данные.');
        offset+=bytesWritten;
      }
    }});
    const output=new Output({format:new Mp4OutputFormat({fastStart:false}),
      target:new StreamTarget(stream,{chunked:true,chunkSize:1024**2})});
    const feeds=[];
    for (const [track,isVideo] of [[video,true],[audio,false]]) {
      if (!track) continue;
      const codec=await track.getCodec();
      const sink=new EncodedPacketSink(track);
      const source=isVideo?new EncodedVideoPacketSource(codec):new EncodedAudioPacketSource(codec);
      if(isVideo) output.addVideoTrack(source,{rotation:await video.getRotation()});
      else output.addAudioTrack(source);
      const config=await track.getDecoderConfig();
      // Transport streams may start at an absolute broadcast timestamp. Preserve A/V offset
      // inside a shared source, and normalize independently downloaded representations.
      const epoch=Math.max(0,await (isVideo?videoInput:audioInput).getFirstTimestamp());
      feeds.push(async()=>{
        let first=true;
        for await (const packet of sink.packets()) {
          await source.add(epoch?packet.clone({timestamp:packet.timestamp-epoch}):packet,first?{decoderConfig:config}:undefined);
          first=false;
        }
        source.close();
      });
    }
    await output.start();
    await Promise.all(feeds.map(feed=>feed()));
    await output.finalize();
  } finally { await file.close(); }
}

async function main() {
  const [command,path,extra,target]=process.argv.slice(2);
  const source=await input(path);
  try {
    if (command==='probe') return console.log(JSON.stringify(await probe(source)));
    if (command!=='remux') throw new Error('Неизвестная операция.');
    const audio=extra==='-'?source:await input(extra);
    try {await remux(source,audio,target);} finally {if(audio!==source)audio.dispose();}
  } finally {source.dispose();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
