const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, protocol, session, shell } = require('electron');
const { spawn } = require('node:child_process');
const { createReadStream, statSync, existsSync, mkdirSync } = require('node:fs');
const { Readable } = require('node:stream');
const { createInterface } = require('node:readline');
const { join, resolve } = require('node:path');

const {createExportQueue}=require('./export-manager.cjs');
const {createTikTokBrowser}=require('./tiktok-browser.cjs');

const origin = 'sdvig://studio';
const initialUrl = origin + '/';
const root = __dirname;
const oauthPath = /^\/api\/publish\/oauth\/(?:youtube|tiktok|instagram)\/?$/;
const exportId = /^[0-9a-f]{32}$/;
const mediaTypes = {
  main:['mp4','mov','m4v','webm','mkv','png','jpg','jpeg','webp','gif'],
  secondary:['mp4','mov','m4v','webm','mkv','png','jpg','jpeg','webp','gif','svg'],
  webcam:['mp4','mov','m4v','webm','mkv'],
  banner:['mp4','mov','m4v','webm','mkv','png','jpg','jpeg','webp','gif','svg'],
  audio:['mp3','wav','flac','ogg','m4a','aac'],
};
const externalHosts = new Set(['accounts.google.com','www.tiktok.com','www.instagram.com',
  'zernio.com','my.zernio.com','docs.zernio.com','business.tiktok.com','business-api.tiktok.com','api.instagram.com',
  'console.cloud.google.com','console.developers.google.com','www.facebook.com','business.facebook.com',
  'www.youtube.com','studio.youtube.com','youtube.com','youtu.be','vt.tiktok.com','vm.tiktok.com','bbounce.app','www.pexels.com','instagram.com','developers.tiktok.com','developers.google.com','developers.facebook.com']);
const avatarSources = 'https://*.googleusercontent.com https://*.ggpht.com https://*.tiktokcdn.com ' +
  'https://*.tiktokcdn-us.com https://*.tiktokcdn-eu.com https://*.tiktokcdn-in.com https://*.ibyteimg.com ' +
  'https://*.tiktokv.com https://*.cdninstagram.com https://*.fbcdn.net https://media.zernio.com';
const csp = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob: " + avatarSources + "; " +
  "media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'";
let backend, window, scheduleExport, tiktokBrowser, nextId = 1;
const inflight = new Map();

protocol.registerSchemesAsPrivileged([{scheme:'sdvig',privileges:{
  standard:true,secure:true,supportFetchAPI:true,stream:true,corsEnabled:true,codeCache:true
}}]);

function startBackend() {
  const localPython = join(root,'.venv','bin','python');
  const python = process.env.SDVIG_PYTHON || (existsSync(localPython) ? localPython : 'python3');
  const configuredData = process.env.SDVIG_DATA;
  const data = configuredData ? resolve(configuredData) : join(app.getPath('userData'),'library');
  scheduleExport=createExportQueue({library:data,invoke,origin});
  backend = spawn(python,
    [join(root,'desktop_backend.py'),'--data-dir',data,'--callback-port',process.env.SDVIG_PORT || '8765'],
    {cwd:root,stdio:['pipe','pipe','inherit'],env:{...process.env,SDVIG_NODE:process.execPath,PYTHONDONTWRITEBYTECODE:'1'}});
  createInterface({input:backend.stdout}).on('line', line=>{
    try {
      const result = JSON.parse(line);
      inflight.get(result.id)?.resolve(result);
      inflight.delete(result.id);
    } catch (error) {
      console.error('Invalid desktop backend response:',error.message);
    }
  });
  const drain = error=>{
    for (const request of inflight.values()) request.reject(error);
    inflight.clear();
  };
  backend.on('error',drain);
  backend.on('exit',()=>drain(new Error('Модуль обработки завершился.')));
  backend.stdin.on('error',drain);
}

function invoke(payload) {
  return new Promise((resolve,reject)=>{
    if (!backend || backend.exitCode !== null || backend.stdin.destroyed) {
      reject(new Error('Модуль обработки недоступен.'));
      return;
    }
    const id=nextId++;
    inflight.set(id,{resolve,reject});
    backend.stdin.write(JSON.stringify({...payload,id})+'\n',error=>{
      if (error) {
        inflight.delete(id);
        reject(error);
      }
    });
  });
}

function assetResponse(result, request) {
  const size=statSync(result.file).size;
  const headers=new Headers({'Content-Type':result.mime,'Accept-Ranges':'bytes','Cache-Control':'no-cache'});
  if (result.mime==='image/svg+xml') {
    headers.set('Content-Security-Policy',"sandbox; default-src 'none'; style-src 'unsafe-inline'");
  } else if (result.mime?.startsWith('text/html')) {
    headers.set('Content-Security-Policy',csp);
  }
  if(result.download) headers.set('Content-Disposition','attachment; filename="'+result.download+'"');
  const range=request.headers.get('Range');
  let start=0,end=size-1,status=200;
  if (range) {
    const parts=/^bytes=(\d*)-(\d*)$/.exec(range);
    if (parts && (parts[1] || parts[2])) {
      if (parts[1]) {
        start=Number(parts[1]);
        if(parts[2]) end=Math.min(end,Number(parts[2]));
      } else start=Math.max(0,size-Number(parts[2]));
    } else start=size;
    if (start>end || start>=size) return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}});
    headers.set('Content-Range','bytes '+start+'-'+end+'/'+size);
    status=206;
  }
  headers.set('Content-Length',String(end-start+1));
  const body=request.method==='HEAD' || size===0 ? null :
    Readable.toWeb(createReadStream(result.file,{start,end}));
  return new Response(body,{status,headers});
}

async function external(url) {
  try {
    const target=new URL(url);
    const allowed=externalHosts.has(target.hostname)||target.href==='https://t.me/TeresaVPN_bot';
    if (target.protocol==='https:'&&allowed&&!target.username&&!target.password) {
      await shell.openExternal(target.href);
      return true;
    }
  } catch { /* Browser link has no supported origin. */ }
  return false;
}

async function route(request) {
  const target=new URL(request.url);
  if (target.host!=='studio' || !['GET','HEAD','POST'].includes(request.method)) return new Response(null,{status:403});
  if (oauthPath.test(target.pathname)) {
    const result=await invoke({path:target.pathname,method:'GET'});
    const location=result.headers?.Location;
    if (location&&await external(location)) return new Response(null,{status:204});
    return Response.json(result.json||{error:'Площадка не настроена.'},{status:result.status>=400?result.status:400});
  }
  try {
    let body;
    if (request.method==='POST') {
      const text=await request.text();
      if(text.length>2*1024**2) return Response.json({error:'Настройки проекта слишком велики.'},{status:413});
      body=JSON.parse(text);
    }
    const result=await invoke({path:target.pathname+target.search,method:request.method,body});
    if (result.file) return assetResponse(result,request);
    if(request.method==='POST'&&target.pathname==='/api/exports'&&result.status<400&&result.json?.state==='queued') {
      scheduleExport(result.json.id);
    }
    const headers=new Headers(result.headers);
    headers.set('Content-Type','application/json; charset=utf-8');
    headers.delete('Content-Length');
    return new Response(request.method==='HEAD'?null:JSON.stringify(result.json||{}),{status:result.status,headers});
  } catch (error) {
    return Response.json({error:error.message || 'Действие не завершилось.'},{status:502});
  }
}

function isOwnEvent(event) {
  const sender=event.senderFrame?.url || '';
  return sender===initialUrl || sender.startsWith(initialUrl+'?');
}

ipcMain.handle('sdvig:open-publishing-login', async (event, url)=>{
  if (!isOwnEvent(event)||typeof url!=='string'||!await external(url)) {
    throw new Error('Не удалось открыть страницу входа в системном браузере.');
  }
});

ipcMain.handle('sdvig:tiktok-browser', (event, action, arg1, arg2)=>{
  if(!isOwnEvent(event)) throw new Error('Профили TikTok недоступны.');
  if(action==='list') return tiktokBrowser.list();
  if(action==='overview') return tiktokBrowser.overview();
  if(action==='create') return tiktokBrowser.create(arg1===true);
  if(action==='rename') return tiktokBrowser.rename(arg1,arg2);
  if(action==='set-handle') return tiktokBrowser.setHandle(arg1,arg2);
  if(action==='refresh-profile') return tiktokBrowser.refreshProfile(arg1);
  if(action==='refresh-profiles') return tiktokBrowser.refreshProfiles();
  if(action==='open') return tiktokBrowser.open(arg1,arg2);
  if(action==='get-browser') return tiktokBrowser.getBrowser();
  if(action==='set-browser') return tiktokBrowser.setBrowser(arg1);
  throw new Error('Команда профиля TikTok недоступна.');
});

ipcMain.handle('sdvig:reveal-scene',(event,filename)=>{
  if(!isOwnEvent(event)||!['reference-scenes-a.js','reference-scenes-b.js','reference-scenes-c.js','reference-scenes-studio.js'].includes(filename))
    throw new Error('Файл сцены недоступен.');
  shell.showItemInFolder(join(root,'static',filename));
});

ipcMain.handle('sdvig:import-file',async (event,file)=>{
  if (!isOwnEvent(event)||typeof file!=='string') throw new Error('Источник недоступен.');
  const response=await invoke({op:'import-file',file});
  if(response.status>=400) throw new Error(response.json?.error||'Файл не удалось открыть.');
  return response.json;
});

ipcMain.handle('sdvig:pick-files',async (event,role)=>{
  if (!isOwnEvent(event)||!Object.hasOwn(mediaTypes,role)) throw new Error('Источник недоступен.');
  const properties=['openFile'];
  if (role==='main') properties.push('multiSelections');
  const choice=await dialog.showOpenDialog(window,{title:'Импорт медиа в Teresa VPN Studio',
    properties,filters:[{name:'Медиафайлы',extensions:mediaTypes[role]}]});
  if(choice.canceled) return [];
  const imported=[];
  for (const file of choice.filePaths) {
    const response=await invoke({op:'import-file',file});
    if(response.status>=400) throw new Error(response.json?.error||'Файл не удалось открыть.');
    imported.push(response.json);
  }
  return imported;
});

function projectArgument(args,cwd) {
  const name=args.slice(1).find(arg=>!arg.startsWith('-')&&arg.toLowerCase().endsWith('.sdvig'));
  return name?resolve(cwd,name):null;
}
let pendingProject=projectArgument(process.argv,process.cwd());
ipcMain.handle('sdvig:pending-project',async event=>{
  if(!isOwnEvent(event)||!pendingProject) return null;
  const file=pendingProject;pendingProject=null;
  const stats=statSync(file);
  if(!stats.isFile()||stats.size>8*1024*1024) throw new Error('Некорректный файл проекта.');
  return JSON.parse(await require('node:fs/promises').readFile(file,'utf8'));
});

ipcMain.handle('sdvig:open-project',async (event,id)=>{
  if (!isOwnEvent(event)||typeof id!=='string'||!exportId.test(id)) throw new Error('Проект недоступен.');
  const result=await invoke({path:'/media/export/'+id+'/short.sdvig'});
  if (!result.file) throw new Error('Сохранённый проект отсутствует.');
  return JSON.parse(await require('node:fs/promises').readFile(result.file,'utf8'));
});

ipcMain.handle('sdvig:read-clipboard',event=>{
  if(!isOwnEvent(event))throw new Error('Буфер обмена недоступен.');
  return clipboard.readText().slice(0,4096);
});

async function readyExportPath(id) {
  if (typeof id!=='string'||!exportId.test(id)) throw new Error('Экспорт недоступен.');
  const result=await invoke({path:'/media/export/'+id+'/short.mp4'});
  if (!result.file||result.mime!=='video/mp4') throw new Error('Готовый MP4 не найден.');
  return result.file;
}

ipcMain.handle('sdvig:reveal-export',async (event,id)=>{
  if(!isOwnEvent(event)) throw new Error('Экспорт недоступен.');
  shell.showItemInFolder(await readyExportPath(id));
});

ipcMain.handle('sdvig:copy-export-path',async (event,id)=>{
  if(!isOwnEvent(event)) throw new Error('Экспорт недоступен.');
  clipboard.writeText(await readyExportPath(id));
});

ipcMain.handle('sdvig:copy-caption',(event,caption)=>{
  if (!isOwnEvent(event)||typeof caption!=='string'||caption.length>2200) throw new Error('Проверьте подпись.');
  clipboard.writeText(caption);
});

ipcMain.handle('sdvig:save-return-page',async event=>{
  if (!isOwnEvent(event)) throw new Error('Страница возврата недоступна.');
  const result=await dialog.showSaveDialog(window,{
    title:'Сохранить страницу возврата Instagram',defaultPath:'instagram-return.html',
    filters:[{name:'Страница HTML',extensions:['html']}],
  });
  if (result.canceled || !result.filePath) return false;
  const fs=require('node:fs/promises');
  const template=await fs.readFile(join(root,'docs','instagram-return.html'),'utf8');
  const port=Number(process.env.SDVIG_PORT||8765);
  if (!Number.isInteger(port)||port<1||port>65535) throw new Error('Проверьте порт приложения.');
  await fs.writeFile(result.filePath,template.replace('127.0.0.1:8765/', '127.0.0.1:'+port+'/'));
  return true;
});

function nativeWindow() {
  window=new BrowserWindow({
    title:'Teresa VPN Studio',width:1460,height:985,minWidth:900,minHeight:650,
    icon:join(root,'static','media','studio-icon.png'),backgroundColor:'#000000',show:false,autoHideMenuBar:true,
    webPreferences:{
      preload:join(root,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,
      webSecurity:true,devTools:false,
    },
  });
  window.webContents.setWindowOpenHandler(({url})=>{
    if (url.startsWith(initialUrl+'docs/') || url===initialUrl+'README.md') {
      const doc=new BrowserWindow({parent:window,title:'Teresa VPN Studio — справка',width:900,height:720});
      doc.loadURL(url);
    } else external(url);
    return {action:'deny'};
  });
  window.webContents.on('will-navigate',(event,url)=>{
    const target=new URL(url);
    if (target.protocol==='sdvig:' && oauthPath.test(target.pathname)) {
      event.preventDefault();
      invoke({path:target.pathname}).then(async result=>{
        if(!result.headers?.Location||!await external(result.headers.Location)) {
          dialog.showErrorBox('Подключение площадки',result.json?.error||'Не удалось открыть страницу входа в системном браузере.');
        }
      }).catch(error=>dialog.showErrorBox('Подключение площадки',error.message));
    } else if (!url.startsWith(initialUrl)) {
      event.preventDefault();
      external(url);
    }
  });
  window.webContents.on('page-title-updated',event=>event.preventDefault());
  window.once('ready-to-show',()=>window.show());
  window.once('closed',()=>app.quit());
  window.loadURL(initialUrl);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:'Файл',submenu:[
      {label:'Импорт файла…',accelerator:'CommandOrControl+O',click:()=>send('open-file')},
      {label:'Импорт по ссылке…',accelerator:'CommandOrControl+Shift+O',click:()=>send('open-url')},
      {label:'Экспорт…',accelerator:'CommandOrControl+E',click:()=>send('export')},
      {type:'separator'},{role:'quit',label:'Выход'},
    ]},
    {label:'Правка',submenu:[
      {label:'Отменить правку таймлайна',accelerator:'CommandOrControl+Z',click:()=>send('undo')},
      {label:'Повторить правку таймлайна',accelerator:'CommandOrControl+Shift+Z',click:()=>send('redo')},
      {type:'separator'},{role:'copy'},{role:'paste'},{role:'selectAll'},
    ]},
    {label:'Вид',submenu:[{role:'togglefullscreen',label:'Полноэкранный режим'}]},
  ]));
}

function send(command) {
  window?.webContents.send('sdvig:command',command);
}

if (process.env.SDVIG_PROFILE) {
  const profile=resolve(process.env.SDVIG_PROFILE);
  mkdirSync(profile,{recursive:true});
  app.setPath('userData',profile);
} else {
  const legacy=join(app.getPath('appData'),'Сдвиг');
  if(existsSync(legacy)&&!existsSync(app.getPath('userData'))) app.setPath('userData',legacy);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance',(_event,argv,cwd)=>{
    const next=projectArgument(argv,cwd);
    if(next) {pendingProject=next;send('pending-project');}
    if(window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(()=>{
    startBackend();
    tiktokBrowser=createTikTokBrowser(join(app.getPath('userData'),'tiktok-browser'));
    session.defaultSession.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
    session.defaultSession.setPermissionCheckHandler(()=>false);
    protocol.handle('sdvig',route);
    session.defaultSession.on('will-download',(_event,item)=>{
      item.setSaveDialogOptions({title:'Сохранить из Teresa VPN Studio',defaultPath:item.getFilename()});
    });
    nativeWindow();
  }).catch(error=>{
    dialog.showErrorBox('Teresa VPN Studio',error.message);
    app.quit();
  });
}

app.on('window-all-closed',()=>app.quit());
app.on('before-quit',()=>backend?.stdin.end());
