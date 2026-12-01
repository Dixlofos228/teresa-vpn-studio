// Only included by the native WebView when loading its trusted application document.
(() => {
  const replies = new Map();
  let seq = 0;
  function request(operation, data = {}) {
    const token = String(++seq);
    return new Promise((resolve, reject) => {
      replies.set(token, {resolve, reject});
      try { SdvigNative.call(token, operation, JSON.stringify(data)); }
      catch (error) { replies.delete(token); reject(error); }
    });
  }
  window.__sdvigReply = (token, error, value) => {
    const pending = replies.get(token);
    if (!pending) return;
    replies.delete(token);
    if (error) pending.reject(new Error(error)); else pending.resolve(value);
  };
  async function write(operation, id, name, offset, bytes) {
    for (let i = 0; i < bytes.byteLength; i += 384 * 1024) {
      const chunk = bytes.subarray(i, i + 384 * 1024);
      const pieces = [];
      for (let j = 0; j < chunk.length; j += 8192)
        pieces.push(String.fromCharCode(...chunk.subarray(j, j + 8192)));
      await request(operation,{id,name,position:offset+i,bytes:btoa(pieces.join(''))});
    }
  }
  async function supportedModes() {
    const modes={720:[],1080:[]};
    if (!window.VideoEncoder) return modes;
    for (const width of [720,1080]) for (const framerate of [24,30,60]) {
      const height=width*16/9;
      const level=width===1080?(framerate>30?'2a':'28'):(framerate>30?'20':'1f');
      const profiles=['avc1.6400'+level,'avc1.42e0'+level,'avc1.4200'+level,'avc1.4d00'+level,'avc1.42002a'];
      for (const codec of profiles) {
        try {
          const config={codec,width,height,framerate,bitrate:Math.round(width*height*framerate*.16)};
          if ((await VideoEncoder.isConfigSupported(config)).supported) {modes[width].push(framerate);break;}
        } catch { /* Probe the next installed profile. */ }
      }
    }
    return modes;
  }
  const mobileModes=supportedModes();
  const nativeFetch = window.fetch.bind(window);
  const jobs = [];
  let running = false;
  async function renderJobs() {
    if (running || !jobs.length) return;
    running = true;
    await request('wake',{active:true});
    try {
      while (jobs.length) {
        const id = jobs.shift();
        try {
          await request('export-update',{id,state:'running',progress:0,message:'Подготовка дорожек…'});
          const {renderMP4} = await import('/exporter.js');
          const p = await request('export-project',{id});
          let last = -1;
          let progressWrites = Promise.resolve();
          let hasPoster = false;
          const result = await renderMP4(p, {
            write:(pos,bytes)=>write('write-export',id,'short.mp4',pos,bytes),
            progress:(pct)=>{
              const progress = Math.min(99,Math.floor(pct));
              if (!Number.isFinite(progress) || progress <= last) return;
              last=progress;
              progressWrites=progressWrites.then(()=>request('export-update',{id,state:'running',progress,message:'Экспорт видео · '+progress+'%'}));
            },
            poster:async blob=>{
              await write('write-export',id,'preview.png',0,new Uint8Array(await blob.arrayBuffer()));
              hasPoster=true;
            }
          });
          await progressWrites;
          await request('export-update',{id,...result,state:'done',message:'Экспорт готов.',progress:100,preview:hasPoster});
        } catch(error) {
          await request('export-update',{id,state:'failed',message:error?.message||'Экспорт прерван.'});
        }
      }
    } finally {running=false;await request('wake',{active:false});}
  }
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input==='string'||input instanceof URL?input:input.url,location.href);
    if (url.origin!==location.origin || !url.pathname.startsWith('/api/')) return nativeFetch(input,init);
    try {
      const path=url.pathname, body=init.body?JSON.parse(init.body):{};
      let result;
      if(path==='/api/capabilities') {
        const modes=await mobileModes;
        const quality=[1080,720].find(w=>modes[w].includes(30))||[1080,720].find(w=>modes[w].length)||0;
        result={platform:'android',mobileQuality:quality,mobileModes:modes,engine:quality>0,import:true,speech:false,analyze:false,publishing:false};
      }
      else if(path==='/api/import-url') result=await request('import-url',body);
      else if(path==='/api/exports' && init.method==='POST') {
        result=await request('export-start',body);
        if(result.state==='queued') {jobs.push(result.id);void renderJobs();}
      } else if(path==='/api/exports') result=await request('export-list');
      else if(/^\/api\/exports\/[a-f0-9]{32}$/.test(path)) result=await request('export-state',{id:path.split('/').pop()});
      else throw new Error('Эта операция доступна в настольной версии студии.');
      return new Response(JSON.stringify(result),{headers:{'Content-Type':'application/json'}});
    } catch(error) {
      return new Response(JSON.stringify({error:error.message}),{status:400,headers:{'Content-Type':'application/json'}});
    }
  };
  window.sdvigAndroid=Object.freeze({
    readClipboard:()=>request('clipboard'),shareExport:id=>request('share',{id}),
    saveExport:(id,name)=>request('save',{id,name}),
  });
  window.sdvigDesktop=Object.freeze({
    platform:'android',pickFiles:role=>request('pick',{role}),onCommand:()=>{},
    importFile:async file=>{
      const id=await request('begin-input');
      try {
        for(let i=0;i<file.size;i+=384*1024) await write('write-input',id,file.name,i,new Uint8Array(await file.slice(i,i+384*1024).arrayBuffer()));
        return await request('finish-input',{id,name:file.name});
      } catch(error) {await request('abort-input',{id}).catch(()=>{});throw error;}
    }
  });
  document.addEventListener('click',event=>{
    const anchor=event.target.closest?.('a[href]');
    if(!anchor) return;
    const url=new URL(anchor.href,location.href);
    const pair=/^\/media\/export\/([a-f0-9]{32})\/(short\.mp4|short\.sdvig|preview\.png)$/.exec(url.pathname);
    if(url.origin===location.origin && pair && (url.searchParams.has('download')||anchor.hasAttribute('download'))) {
      event.preventDefault();
      request('save',{id:pair[1],name:pair[2]}).catch(error=>window.alert(error.message));
    }
  },true);
})();
