const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('sdvigDesktop', {
  revealScene:filename=>ipcRenderer.invoke('sdvig:reveal-scene',filename),
  pendingProject:()=>ipcRenderer.invoke('sdvig:pending-project'),
  readClipboard:()=>ipcRenderer.invoke('sdvig:read-clipboard'),
  revealExport:id=>ipcRenderer.invoke('sdvig:reveal-export',id),
  copyExportPath:id=>ipcRenderer.invoke('sdvig:copy-export-path',id),
  copyCaption:caption=>ipcRenderer.invoke('sdvig:copy-caption',caption),
  saveReturnPage:()=>ipcRenderer.invoke('sdvig:save-return-page'),
  openPublishingLogin:url=>ipcRenderer.invoke('sdvig:open-publishing-login',url),
  tiktokBrowser:(action,...args)=>ipcRenderer.invoke('sdvig:tiktok-browser',action,...args),
  importFile(file) {
    const source = webUtils.getPathForFile(file);
    if (!source) return Promise.reject(new Error('Выберите файл на диске.'));
    return ipcRenderer.invoke('sdvig:import-file', source);
  },
  pickFiles(role) {
    return ipcRenderer.invoke('sdvig:pick-files',role);
  },
  openProject(id) {
    return ipcRenderer.invoke('sdvig:open-project', id);
  },
  onCommand(handler) {
    ipcRenderer.on('sdvig:command', (_event, command) => handler(command));
  },
});
