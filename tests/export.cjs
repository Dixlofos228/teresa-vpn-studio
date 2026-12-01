// Run with Electron from a graphical session (or xvfb-run).
// Uses a private temp library and exports a seeded game with an offset music cue.
const {app,dialog}=require('electron');
const assert=require('node:assert/strict');
const {mkdtempSync,readFileSync,writeFileSync,rmSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const dir=mkdtempSync(join(tmpdir(),'sdvig-export-test-'));
process.env.SDVIG_DATA=join(dir,'library');
process.env.SDVIG_PROFILE=join(dir,'profile');
const tone=join(dir,'cue.wav');
const rate=48000, samples=rate;
const wav=Buffer.alloc(44+samples*2);
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28);wav.writeUInt16LE(2,32);
wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(samples*2,40);
for(let i=0;i<samples;i++)wav.writeInt16LE(Math.round(12000*Math.sin(2*Math.PI*330*i/rate)),44+2*i);
writeFileSync(tone,wav);
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[tone]});
require('../desktop.cjs');

async function check(web) {
  const js=expression=>web.executeJavaScript(expression);
  const settings=await js("import('/editor.js').then(m=>m.defaults)");
  const [media]=await js("sdvigDesktop.pickFiles('audio')");
  assert.equal(media.kind,'audio');
  const snapshot={demo:true,name:'Export regression',media:{audio:media.id},settings:{...settings,
    quality:'720',fps:24,duration:1.5,captions:[],animation_seed:720819,animation_preset:'spiral',
    timeline:{audio:{start:.5,end:1.25,source:.1}}}};
  const {id}=await js('fetch("/api/exports",{method:"POST",body:'+JSON.stringify(JSON.stringify(snapshot))+'}).then(r=>r.json())');
  const deadline=Date.now()+90000;
  let job;
  while(Date.now()<deadline) {
    job=await js('fetch("/api/exports/'+id+'").then(r=>r.json())');
    if(['done','failed'].includes(job.state))break;
    await new Promise(resolve=>setTimeout(resolve,160));
  }
  assert.equal(job.state,'done',job.message);
  assert.equal(job.duration,1.5);
  const project=await js('sdvigDesktop.openProject('+JSON.stringify(id)+')');
  assert.equal(project.settings.animation_seed,snapshot.settings.animation_seed);
  const mediaUrl='/media/export/'+id+'/short.mp4';
  const decoded=await js(`(async()=>{
    const {Input,ALL_FORMATS,UrlSource,AudioBufferSink,EncodedPacketSink}=await import('/vendor/mediabunny.mjs');
    const input=new Input({formats:ALL_FORMATS,source:new UrlSource(new URL(${JSON.stringify(mediaUrl)},location.href))});
    try {
      const video=await input.getPrimaryVideoTrack(),audio=await input.getPrimaryAudioTrack();
      const sink=new AudioBufferSink(audio);
      const rms=async t=>{
        const {buffer}=await sink.getBuffer(t);
        const data=buffer.getChannelData(0);
        return Math.sqrt(data.reduce((total,value)=>total+value*value,0)/data.length);
      };
      let frames=0;
      for await(const packet of new EncodedPacketSink(video).packets())frames++;
      return {width:await video.getDisplayWidth(),height:await video.getDisplayHeight(),frames,
        codec:await audio.getCodec(),quiet:await rms(.2),loud:await rms(.8),tail:await rms(1.4)};
    } finally {input.dispose();}
  })()`);
  assert.deepEqual([decoded.width,decoded.height,decoded.frames,decoded.codec],[720,1280,36,'aac']);
  assert(decoded.quiet<.001&&decoded.loud>.05&&decoded.tail<.001,JSON.stringify(decoded));
  assert.equal(readFileSync(join(process.env.SDVIG_DATA,'exports',id,'preview.png')).subarray(1,4).toString(),'PNG');
  console.log('Export, project restore and decoded audio timing passed.');
}

app.on('browser-window-created',(_event,window)=>{
  window.webContents.once('did-finish-load',()=>{
    if(window.webContents.getURL()!=='sdvig://studio/')return;
    check(window.webContents).then(()=>app.quit(),error=>{
      console.error(error);process.exitCode=1;app.quit();
    });
  });
});
app.on('quit',()=>rmSync(dir,{recursive:true,force:true}));
