const {randomUUID}=require('node:crypto');
const {spawn}=require('node:child_process');
const {accessSync,constants,existsSync,mkdirSync,readFileSync,renameSync,unlinkSync,writeFileSync}=require('node:fs');
const {join}=require('node:path');
const {parseHandle,fetchPublicTikTokProfile}=require('./tiktok-public-profile.cjs');

const idPattern=/^[a-f0-9]{32}$/;
const browserNames={chromium:'Chromium, Chrome или Edge',firefox:'Firefox'};
const pages={
  studio:'https://www.tiktok.com/tiktokstudio',
  upload:'https://www.tiktok.com/tiktokstudio/upload',
};

function systemBrowser(selection) {
  let candidates=[];
  if(process.platform==='linux') {
    candidates=selection==='firefox'?['/usr/bin/firefox','/usr/bin/firefox-esr','/usr/local/bin/firefox']:
      ['/usr/bin/chromium','/usr/bin/chromium-browser','/usr/bin/google-chrome-stable',
      '/usr/bin/google-chrome','/usr/bin/brave-browser','/usr/bin/microsoft-edge-stable'];
  } else if(process.platform==='darwin') {
    candidates=selection==='firefox'?['/Applications/Firefox.app/Contents/MacOS/firefox']:
      ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium','/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'];
  } else if(process.platform==='win32') {
    const directories=[process.env.LOCALAPPDATA,process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter(Boolean);
    candidates=directories.flatMap(dir=>selection==='firefox'?[join(dir,'Mozilla Firefox','firefox.exe')]:[
      join(dir,'Google','Chrome','Application','chrome.exe'),
      join(dir,'Microsoft','Edge','Application','msedge.exe'),
    ]);
  }
  return candidates.find(path=>{
    try {accessSync(path,constants.X_OK);return true;} catch {return false;}
  });
}

function profileName(value) {
  if(typeof value!=='string'||!value.trim()||value.trim().length>80||/[\u0000-\u001f\u007f]/u.test(value)) {
    throw new Error('Введите имя профиля длиной до 80 символов.');
  }
  return value.trim();
}

function createTikTokBrowser(directory,{browser=systemBrowser,start=spawn,fetchProfile=fetchPublicTikTokProfile}={}) {
  const store=join(directory,'profiles.json');
  const browserStore=join(directory,'browser.json');

  function list() {
    let text;
    try {text=readFileSync(store,'utf8');}
    catch(error) {
      if(error.code==='ENOENT') return [];
      throw error;
    }
    const profiles=JSON.parse(text);
    if(!Array.isArray(profiles)||!profiles.every(row=>row&&typeof row.id==='string'&&idPattern.test(row.id)&&
      typeof row.name==='string')) throw new Error('Не удалось прочитать профили TikTok.');
    return profiles;
  }

  function save(file,value) {
    mkdirSync(directory,{recursive:true,mode:0o700});
    const temp=join(directory,randomUUID()+'.tmp');
    writeFileSync(temp,JSON.stringify(value),{flag:'wx',mode:0o600});
    try {renameSync(temp,file);}
    catch(error) {unlinkSync(temp);throw error;}
    return value;
  }

  function getBrowser() {
    try {
      const selection=JSON.parse(readFileSync(browserStore,'utf8'));
      if(typeof selection==='string'&&Object.hasOwn(browserNames,selection)) return selection;
      throw new Error('Не удалось прочитать выбранный браузер TikTok.');
    } catch(error) {
      if(error.code==='ENOENT') return 'chromium';
      throw error;
    }
  }

  function setBrowser(selection) {
    if(typeof selection!=='string'||!Object.hasOwn(browserNames,selection)) throw new Error('Браузер не поддерживается.');
    if(!browser(selection)) throw new Error('Установите '+browserNames[selection]+' для открытия профилей TikTok.');
    return save(browserStore,selection);
  }

  function profilePath(id,selection) {
    return selection==='firefox'?join(directory,'firefox',id):join(directory,id);
  }

  function overview() {
    const selection=getBrowser();
    const marker=selection==='firefox'?['places.sqlite']:['Default','Preferences'];
    return list().map(profile=>({...profile,initialized:existsSync(join(profilePath(profile.id,selection),...marker))}));
  }

  function create(prepareTen=false) {
    const profiles=list();
    const count=prepareTen?Math.max(0,10-profiles.length):1;
    if(!count) return profiles;
    const names=new Set(profiles.map(row=>row.name));
    for(let added=0,slot=1;added<count;slot++) {
      const name='TikTok '+slot;
      if(names.has(name)) continue;
      names.add(name);
      profiles.push({id:randomUUID().replaceAll('-',''),name});
      added++;
    }
    return save(store,profiles);
  }

  function rename(id,name) {
    const profiles=list();
    const profile=profiles.find(row=>row.id===id);
    if(!profile) throw new Error('Профиль TikTok не найден.');
    profile.name=profileName(name);
    return save(store,profiles);
  }

  function setHandle(id,value) {
    const profiles=list();
    const profile=profiles.find(row=>row.id===id);
    if(!profile) throw new Error('Профиль TikTok не найден.');
    const handle=parseHandle(value);
    if(profile.handle!==handle) {
      profile.handle=handle;
      delete profile.publicData;
      save(store,profiles);
    }
  }

  async function refreshProfile(id) {
    const handle=list().find(row=>row.id===id)?.handle;
    if(!handle) throw new Error('Добавьте @ник профиля TikTok.');
    const data=await fetchProfile(handle);
    const profiles=list();
    const profile=profiles.find(row=>row.id===id);
    if(profile?.handle!==handle) return;
    profile.publicData=data;
    save(store,profiles);
  }

  async function refreshProfiles() {
    const staleBefore=Date.now()-5*60*1000;
    const pending=list().filter(row=>row.handle&&!(Date.parse(row.publicData?.updatedAt)>staleBefore));
    for(let index=0;index<pending.length;index+=4) {
      await Promise.allSettled(pending.slice(index,index+4).map(row=>refreshProfile(row.id)));
    }
  }

  async function open(id,page) {
    if(!list().some(row=>row.id===id)||!Object.hasOwn(pages,page)) throw new Error('Профиль TikTok не найден.');
    const selection=getBrowser();
    const executable=browser(selection);
    if(!executable) throw new Error('Установите '+browserNames[selection]+' для открытия профилей TikTok.');
    const profileDirectory=profilePath(id,selection);
    mkdirSync(profileDirectory,{recursive:true,mode:0o700});
    const profileArgs=selection==='firefox'?['--profile',profileDirectory]:[
      '--user-data-dir='+profileDirectory,'--no-first-run','--no-default-browser-check',
    ];
    await new Promise((resolve,reject)=>{
      const child=start(executable,[
        ...profileArgs,'--new-window',pages[page],
      ],{detached:true,stdio:'ignore',windowsHide:true});
      child.once('error',()=>reject(new Error('Не удалось открыть браузер TikTok.')));
      child.once('spawn',()=>{
        child.unref();
        resolve();
      });
    });
  }

  return {list,overview,create,rename,setHandle,refreshProfile,refreshProfiles,open,getBrowser,setBrowser};
}

module.exports={createTikTokBrowser};
