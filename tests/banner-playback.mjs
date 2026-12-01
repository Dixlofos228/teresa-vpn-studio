import test from 'node:test';
import assert from 'node:assert/strict';
import {createPreview, defaults} from '../static/editor.js';

class Media extends EventTarget {
  dataset = {};
  duration = 5;
  currentTime = 0;
  readyState = 4;
  playbackRate = 1;
  paused = true;
  seeking = false;
  ended = false;
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  load() {}
  removeAttribute() {}
}

function canvas() {
  const surface = {width: 108, height: 192};
  const ctx = new Proxy({canvas: surface, measureText: () => ({width: 0})}, {
    get: (target, name) => target[name] ?? (() => {})
  });
  surface.getContext = () => ctx;
  return surface;
}

test('A delayed animation frame still plays every sponsor break from its beginning', t => {
  globalThis.Audio = Media;
  globalThis.document = {createElement: canvas};
  t.after(() => { delete globalThis.Audio; delete globalThis.document; });
  const elements = {canvas: canvas()};
  for (const name of ['main','secondary','webcam','banner','demo','secondaryImage','bannerImage']) {
    elements[name] = new Media();
  }
  const {main, banner} = elements;
  main.duration = 80;
  const preview = createPreview(elements);
  preview.setProject({
    settings: {...defaults, duration: 80, secondary_enabled: false, banner_enabled: true,
      banner_events: [{at: 20}, {at: 62}]},
    media: {main: {kind: 'video', duration: 80, url: '/main'}, banner: {kind: 'video', duration: 5, url: '/ad'}}
  });

  for (const start of [20, 67]) {
    preview.frame(start - 0.12, true);
    assert.equal(preview.advanceTime(start - 0.12, 7), start);
    // Previous audition stopped during the first syllable.
    banner.currentTime = 0.12;
    preview.frame(start, true);
    assert.equal(banner.currentTime, 0);
    assert.equal(banner.paused, false);
    assert.equal(main.paused, true);
    banner.seeking = true;
    assert.equal(preview.advanceTime(start, 1.8), start);
    banner.seeking = false;
    banner.currentTime = 0.35;
    assert.equal(preview.advanceTime(start, 1.8), start + 0.35);
    preview.frame(start + 0.35, true);
    banner.currentTime = banner.duration;
    banner.ended = true;
    const resumed = preview.advanceTime(start + 0.35, 0.05);
    assert.ok(resumed >= start + 5);
    preview.frame(resumed, true);
    assert.equal(main.paused, false);
    assert.equal(banner.paused, true);
    banner.ended = false;
  }
});
