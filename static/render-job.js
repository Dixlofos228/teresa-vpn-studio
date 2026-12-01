const bridge=window.sdvigRender;
try {
  const {renderMP4}=await import('./exporter.js');
  const project=await bridge.project();
  const info=await renderMP4(project,{write:bridge.write,progress:bridge.progress,
    poster:async blob=>bridge.poster(new Uint8Array(await blob.arrayBuffer()))});
  await bridge.finish(info);
} catch(error) {
  await bridge.fail(error?.message||String(error));
}
