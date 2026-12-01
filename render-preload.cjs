const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('sdvigRender',{
  project:()=>ipcRenderer.invoke('render:project'),
  write:(position,bytes)=>ipcRenderer.invoke('render:write',position,bytes),
  progress:percent=>ipcRenderer.invoke('render:progress',percent),
  poster:bytes=>ipcRenderer.invoke('render:poster',bytes),
  finish:info=>ipcRenderer.invoke('render:done',info),
  fail:message=>ipcRenderer.invoke('render:fail',message)
});
