const {BrowserWindow,ipcMain}=require('electron');
const {open,readFile,writeFile,rename,unlink}=require('node:fs/promises');
const {join}=require('node:path');

function createExportQueue({library,invoke,origin}) {
  let queue=Promise.resolve(),active;
  const update=(job,values)=>invoke({op:'render-update',job,values}).then(response=>{
    if(response.status>=400)throw new Error(response.json?.error||'Запись экспорта недоступна.');
  });
  function listen(action,callback) {
    ipcMain.handle('render:'+action,(event,...args)=>{
      if(!active || event.sender!==active.window.webContents || event.senderFrame?.url!==origin+'/render.html')
        throw new Error('Экспортный процесс недоступен.');
      return callback(active,...args);
    });
  }
  listen('project',job=>job.project);
  listen('poster',(job,data)=>{
    if(!(data instanceof Uint8Array)||data.length>20*1024**2)throw new Error('Кадр слишком большой.');
    return writeFile(join(job.dir,'preview.png'),data);
  });
  listen('write',async(job,position,bytes)=>{
    if(!Number.isSafeInteger(position)||position<0||position>4*1024**3 ||
      !(bytes instanceof Uint8Array)||bytes.length>8*1024**2)throw new Error('Недопустимый фрагмент файла.');
    let offset=0;
    while(offset<bytes.length) {
      const {bytesWritten}=await job.file.write(bytes,offset,bytes.length-offset,position+offset);
      if(!bytesWritten)throw new Error('Не удалось записать MP4.');
      offset+=bytesWritten;
    }
  });
  listen('progress',(job,progress)=>update(job.id,{state:'running',progress,message:'Кодируем кадры · '+progress+'%'}));
  listen('done',(job,info)=>job.resolve(info));
  listen('fail',(job,message)=>job.reject(new Error(String(message).slice(0,500))));

  async function render(id) {
    if(!/^[0-9a-f]{32}$/.test(id)) return;
    const dir=join(library,'exports',id),temporary=join(dir,'short.partial');
    let file,window;
    try {
      await update(id,{state:'running',progress:0,message:'Готовим исходники и звук'});
      const project=JSON.parse(await readFile(join(dir,'short.sdvig'),'utf8'));
      file=await open(temporary,'wx');
      window=new BrowserWindow({show:false,webPreferences:{preload:join(__dirname,'render-preload.cjs'),
        sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,devTools:false}});
      window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      window.webContents.on('will-navigate',event=>event.preventDefault());
      const info=await new Promise((resolve,reject)=>{
        active={id,dir,project,file,window,resolve,reject};
        window.once('closed',()=>reject(new Error('Окно экспорта закрыто.')));
        window.webContents.once('render-process-gone',()=>reject(new Error('Кодировщик прервал экспорт.')));
        window.loadURL(origin+'/render.html').catch(reject);
      });
      if(!(info.duration>0) || !(await file.stat()).size)throw new Error('Кодировщик вернул пустой файл.');
      await file.close();file=null;
      await rename(temporary,join(dir,'short.mp4'));
      await update(id,{state:'done',progress:100,message:'Готово',preview:true,duration:info.duration});
    } catch(error) {
      await update(id,{state:'failed',message:error.message}).catch(()=>{});
    } finally {
      active=null;
      if(window&&!window.isDestroyed())window.destroy();
      if(file)await file.close().catch(()=>{});
      await unlink(temporary).catch(()=>{});
    }
  }
  return id=>{queue=queue.then(()=>render(id),()=>render(id));};
}
module.exports={createExportQueue};
