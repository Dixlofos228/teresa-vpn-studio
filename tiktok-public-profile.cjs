const origin='https://www.tiktok.com';

function parseHandle(value) {
  if(typeof value!=='string') throw new Error('Введите @ник или ссылку на профиль TikTok.');
  let handle=value.trim();
  try {
    const link=new URL(handle);
    if(link.protocol==='https:'&&!link.username&&!link.password&&!link.port&&
      ['www.tiktok.com','tiktok.com'].includes(link.hostname)) {
      handle=link.pathname.replace(/^\/@/,'').replace(/\/$/,'');
    }
  } catch {}
  handle=handle.replace(/^@/,'').toLowerCase();
  if(!/^[a-z0-9_.]{2,24}$/.test(handle)||handle.endsWith('.')) throw new Error('Введите @ник или ссылку на профиль TikTok.');
  return handle;
}

function avatarUrl(value) {
  if(typeof value!=='string') return '';
  try {
    const url=new URL(value);
    if(url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&
      /\.(?:tiktokcdn(?:-us|-eu|-in)?\.com|ibyteimg\.com|tiktokv\.com)$/.test(url.hostname)) return url.href;
  } catch {}
  return '';
}

async function fetchPublicTikTokProfile(handle) {
  const path='/embed/@'+parseHandle(handle);
  let user;
  try {
    const response=await fetch(origin+path,{redirect:'error',signal:AbortSignal.timeout(8500)});
    if(response.ok) {
      const html=await response.text();
      const json=/<script\b[^>]*\bid="__FRONTITY_CONNECT_STATE__"[^>]*>([^]*?)<\/script>/i.exec(html)?.[1];
      user=json&&JSON.parse(json)?.source?.data?.[path]?.userInfo;
    }
  } catch {}
  if(typeof user?.uniqueId!=='string'||user.uniqueId.toLowerCase()!==handle||user.privateAccount===true) {
    throw new Error('TikTok не предоставил данные публичного профиля.');
  }
  const metrics={};
  for(const [name,key] of Object.entries({followers:'followerCount',following:'followingCount',likes:'heartCount',posts:'videoCount'})) {
    if(Number.isSafeInteger(user[key])&&user[key]>=0) metrics[name]=user[key];
  }
  return {
    displayName:typeof user.nickname==='string'?user.nickname.trim().slice(0,100):'',
    avatarUrl:avatarUrl(user.avatarThumbUrl),
    metrics,
    updatedAt:new Date().toISOString(),
  };
}

module.exports={parseHandle,fetchPublicTikTokProfile};
