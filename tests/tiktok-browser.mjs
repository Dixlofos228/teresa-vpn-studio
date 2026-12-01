import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {existsSync,mkdtempSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';

import manager from '../tiktok-browser.cjs';

test('TikTok profiles persist and launch with separate browser data directories',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'teresa-tiktok-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const launched=[];
  const options={
    browser:selection=>'/test/'+selection,
    fetchProfile:async handle=>({displayName:handle,metrics:{followers:12},updatedAt:new Date().toISOString()}),
    start:(executable,args)=>{
      launched.push({executable,args});
      const child=new EventEmitter();
      child.unref=()=>{};
      queueMicrotask(()=>child.emit('spawn'));
      return child;
    },
  };
  const first=manager.createTikTokBrowser(directory,options);
  assert.deepEqual(first.list(),[]);
  const profiles=first.create(true);
  assert.equal(profiles.length,10);
  assert.equal(new Set(profiles.map(row=>row.id)).size,10);
  assert.deepEqual(first.create(true),profiles);
  first.rename(profiles[0].id,'@example');
  if(process.platform!=='win32') assert.equal(statSync(join(directory,'profiles.json')).mode&0o777,0o600);
  const reopened=manager.createTikTokBrowser(directory,options);
  assert.equal(reopened.list()[0].name,'@example');
  assert.equal(reopened.create().length,11);
  assert.equal(existsSync(join(directory,profiles[0].id)),false);
  await reopened.open(profiles[0].id,'studio');
  await reopened.open(profiles[1].id,'upload');
  await reopened.open(profiles[0].id,'upload');
  assert.equal(launched[0].args[0],launched[2].args[0]);
  assert.notEqual(launched[0].args[0],launched[1].args[0]);
  assert.equal(launched[0].args.at(-1),'https://www.tiktok.com/tiktokstudio');
  assert.equal(launched[1].args.at(-1),'https://www.tiktok.com/tiktokstudio/upload');
  await assert.rejects(reopened.open('../foreign-profile','studio'),/не найден/);
  await assert.rejects(reopened.open(profiles[0].id,'https://example.test'),/не найден/);
  assert.equal(launched.length,3);

  assert.equal(reopened.getBrowser(),'chromium');
  assert.throws(()=>reopened.setBrowser('/test/firefox'),/не поддерживается/);
  const withoutFirefox=manager.createTikTokBrowser(directory,{browser:()=>undefined});
  assert.throws(()=>withoutFirefox.setBrowser('firefox'),/Установите Firefox/);
  assert.equal(reopened.getBrowser(),'chromium');
  reopened.setBrowser('firefox');
  assert.equal(first.getBrowser(),'firefox');
  await first.open(profiles[0].id,'upload');
  await first.open(profiles[1].id,'studio');
  assert.deepEqual(launched[3],{executable:'/test/firefox',args:[
    '--profile',join(directory,'firefox',profiles[0].id),'--new-window','https://www.tiktok.com/tiktokstudio/upload',
  ]});
  assert.equal(launched[4].args[1],join(directory,'firefox',profiles[1].id));
  assert.ok(first.overview().every(row=>!row.initialized));
  writeFileSync(join(directory,'firefox',profiles[0].id,'places.sqlite'),'');
  assert.deepEqual(first.overview().filter(row=>row.initialized).map(row=>row.id),[profiles[0].id]);
  assert.ok(existsSync(join(directory,profiles[0].id)));
  first.setBrowser('chromium');
  assert.ok(first.overview().every(row=>!row.initialized));
  await reopened.open(profiles[0].id,'studio');
  assert.deepEqual(launched[5],launched[0]);
  assert.throws(()=>first.setHandle(profiles[0].id,'https://example.com/@other'),/Введите/);
  first.setHandle(profiles[0].id,'https://www.tiktok.com/@Example.one/');
  await first.refreshProfiles();
  assert.equal(reopened.overview()[0].handle,'example.one');
  assert.equal(reopened.overview()[0].publicData.metrics.followers,12);
  first.setHandle(profiles[0].id,'@changed');
  assert.equal(reopened.overview()[0].publicData,undefined);
});
