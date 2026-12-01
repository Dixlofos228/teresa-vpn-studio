import assert from 'node:assert/strict';
import {normalizeProjectFile,resolveProjectMedia} from '../static/project-file.js';
import {defaults} from '../static/editor.js';

const assetId='1234567890abcdef1234567890abcdef';
const base={schema:3,name:'Вечерний ролик',creator:'Автор',profane:false,demo:false,
  media:{main:{id:assetId,kind:'video',name:'Ролик.mp4',width:1080,height:1920,duration:85,has_audio:true,
    extension:'.mp4',bytes:23000,url:'/media/upload/'+assetId}},
  settings:{...defaults,start:7.5,duration:30,main_crop:{x:.12,y:.06,w:.8,h:.4},
    placement:{secondary:{x:.41,y:-.22,scale:1.2}},timeline:{main:{start:1.1,end:27.3,source:7.5}},
    reaction_times:[4.7,{time:14.1}],captions:[{start:1.7,end:3.3,text:'2 < 3, кадр «А»'}]}};
const p=normalizeProjectFile(base);
assert.equal(p.name,base.name);
assert.deepEqual(p.settings.captions,base.settings.captions);
assert.deepEqual(p.settings.main_crop,base.settings.main_crop);
assert.deepEqual(p.settings.placement,base.settings.placement);
assert.deepEqual(p.settings.timeline,base.settings.timeline);
assert.deepEqual(p.settings.reaction_times,[4.7,14.1]);
assert.equal(p.media.main.url,'/media/upload/'+assetId);
assert.deepEqual(normalizeProjectFile(p),p);

const sparse=normalizeProjectFile({schema:3,demo:true,settings:{},media:{}});
assert.equal(sparse.settings.animation_timer,false);
assert.equal(sparse.settings.animation_goal,false);
const tagged=structuredClone(base);
tagged.media.secondary={...tagged.media.main,name:'Исходный футаж'};
Object.assign(tagged.settings,{animation_preset:'glass_delta',secondary_kind:'clip',reference_scene:'glass_delta',
  animation_seed:81,scene_edition:33,animation_repeat:true,scene_variants:{jaw_press:{animation_seed:42}}});
const converted=normalizeProjectFile(tagged);
assert.equal(converted.settings.secondary_kind,'bounce');
assert.equal(converted.settings.reference_scene,'');
assert.equal(converted.settings.animation_seed,81);
assert.equal(converted.settings.scene_variants.jaw_press.animation_seed,42);
assert.equal(converted.settings.animation_repeat,true);
assert.equal(converted.media.secondary,undefined);
assert.deepEqual(converted.media.main,p.media.main);
assert.deepEqual(normalizeProjectFile(converted),converted);
tagged.settings.reference_scene='';
assert.equal(normalizeProjectFile(tagged).media.secondary.id,assetId);
tagged.settings.secondary_kind='bounce';tagged.settings.scene_edition=33;
tagged.media.secondary.source={platform:'tiktok',source_url:'https://www.tiktok.com/@midletipe/video/7707386043053428001'};
assert.equal(normalizeProjectFile(tagged).media.secondary,undefined,'3.3 could leave a reference clip attached to a script');
tagged.media.secondary.source={platform:'tiktok',source_url:'https://www.tiktok.com/@creator/video/123456789'};
assert.equal(normalizeProjectFile(tagged).media.secondary.id,assetId,'an inactive personal insert must remain in the library');
assert.deepEqual(sparse.settings.captions,[]);
assert.deepEqual(sparse.settings.placement,{});

const invalid=structuredClone(base);
Object.assign(invalid.settings,{quality:'1080 additional',fps:'thirty',caption_size:{value:60},main_crop:{x:3,y:-7},
  caption_background:'invalid color',signature:'Весна',layout:'missing',main_pan_x:100000,animation_count:-10,
  reaction_times:[null,'not a timestamp',[7],5],caption_font:'unknown',particles_count:Infinity,banner_enabled:'false',
  timeline:{main:{start:90,end:32,source:'bad'}},captions:[null,[],{start:'word',end:2,text:'bad'},
    {start:'1.2',end:'2.3',text:'valid'}, {start:4,end:3,text:'bad'}]});
invalid.settings.unrecognized={};invalid.media.main.url='https://invalid.example/resource';
invalid.media.main.source={platform:'youtube',title:'Первая серия',source_url:'https://unrelated.example/watch'};
const n=normalizeProjectFile(invalid);
assert.equal(n.settings.quality,'1080');assert.equal(n.settings.fps,30);assert.equal(n.settings.caption_size,65);
assert.equal(n.settings.main_pan_x,100);assert.equal(n.settings.animation_count,1);assert.equal(n.settings.particles_count,20);
assert.equal(n.settings.caption_background,'#000000');assert.equal(n.settings.banner_enabled,false);
assert.equal(n.settings.timeline.main.end,90);assert.equal(n.settings.timeline.main.source,7.5);
assert.deepEqual(n.settings.reaction_times,[5]);
assert.equal(n.settings.main_crop.x,.97);assert.equal(n.settings.main_crop.y,0);
assert.equal(n.settings.caption_font,'Inter');assert.equal(n.settings.layout,'top');
assert.deepEqual(n.settings.captions,[{start:1.2,end:2.3,text:'valid'}]);
assert.ok(!Object.hasOwn(n.settings,'unrecognized'));assert.ok(!Object.hasOwn(n.media.main.source,'source_url'));
assert.equal(n.media.main.url,'/media/upload/'+assetId);

for(const bad of [null,[],{schema:9,settings:{},media:{}},{...base,media:{main:{id:'missing',kind:'video'}}},
  {...base,media:{audio:{id:assetId,kind:'image'}}}]) assert.throws(()=>normalizeProjectFile(bad),Error);
const resolved=await resolveProjectMedia(n,async asset=>({...asset,width:720}));
assert.equal(resolved.project.media.main.width,720);assert.equal(n.media.main.width,1080);
const exists=await resolveProjectMedia(n,async()=>true);assert.deepEqual(exists.missing,[]);
const missing=await resolveProjectMedia(n,async()=>null);
assert.deepEqual(missing.missing,[{role:'main',name:'Ролик.mp4',id:assetId}]);
assert.deepEqual(missing.project.media,{});assert.deepEqual(missing.project.settings,n.settings);
await assert.rejects(resolveProjectMedia(n,async()=>{throw Error('Библиотека недоступна');}),/недоступна/);
await assert.rejects(resolveProjectMedia(n,async asset=>({...asset,id:'missing'})),/идентификатор/i);
console.log('✓ .sdvig typed settings, defaults, captions, timeline, placement, local references, metadata and missing media recovery');

const photos=normalizeProjectFile({...base,settings:{secondary_kind:'photos',photo_set:'kirman',photo_speed:1.4}});
assert.equal(photos.settings.secondary_kind,'photos');
assert.equal(photos.settings.photo_set,'kirman');
assert.equal(photos.settings.photo_speed,1.4);
