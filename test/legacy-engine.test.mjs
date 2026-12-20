import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chooseOriginalEngine, inspectOriginalEngine, originalEngineEntryURL, activateOriginalEngine, getOriginalEngineState, resetOriginalEngineForTests, UPSTREAM } from '../src/legacy-engine.js';
import { compileOriginalPreset } from '../src/options.js';
const here=new URL('./',import.meta.url);
const read=(p)=>JSON.parse(readFileSync(new URL(p,here),'utf8'));
const gemini=read('../presets/Ny-Gemini-1.4.5_SogonSigon_1.json');
const claude=read('../presets/Ny-Claude-1.6.8_SogonSigon.json');
const tasksOf=(p)=>p.prompt_order.flatMap(g=>g.xiaobai_ext?.scheduledTasks||[]);
test('原版引擎只按宿主可观察选择：外部启用/初始化中/就绪不导入内置副本，关闭或缺失才内置',()=>{
  assert.equal(chooseOriginalEngine({}).mode,'bundled');
  assert.equal(chooseOriginalEngine({isXiaobaixEnabled:false}).mode,'bundled');
  const mid={isXiaobaixEnabled:true}; assert.equal(chooseOriginalEngine(mid).mode,'external');
  assert.equal(inspectOriginalEngine(mid).externalReady,false);
  const ready={isXiaobaixEnabled:true,__XB_TASKS_INITIALIZED__:true,XBTasks:{find(){}},xiaobaixStreamingGeneration:{xbgenrawCommand(){}}};
  assert.deepEqual(chooseOriginalEngine(ready).reason,'external-ready');
  assert.equal(inspectOriginalEngine(ready).externalReady,true);
});
test('原版入口 URL 只允许 canonical 扩展目录内真实资源，防深浅错位或外部路径',()=>{
  const base='http://127.0.0.1:8000/scripts/extensions/third-party/Ny-Preset/src/legacy-engine.js';
  assert.equal(originalEngineEntryURL(base),'http://127.0.0.1:8000/scripts/extensions/third-party/Ny-Preset/dist/host/plugin.js');
  assert.throws(()=>originalEngineEntryURL('http://x/evil/src/legacy-engine.js'),/不在酒馆扩展目录/);
  assert.throws(()=>originalEngineEntryURL(new URL('../src/legacy-engine.js',here).href),/不在酒馆扩展目录/);
});
test('原版引擎装载：外部可用不 import；外部关闭只装载一次并等待就绪；超时给出可读诊断',async()=>{
  resetOriginalEngineForTests(); let calls=0; let w={isXiaobaixEnabled:true,XBTasks:{},xiaobaixStreamingGeneration:{xbgenrawCommand(){}},__XB_TASKS_INITIALIZED__:true};
  const ext=await activateOriginalEngine({window:w,importer:async()=>{calls++;return {};},url:'http://x/dist/host/plugin.js'});
  assert.equal(ext.mode,'external'); assert.equal(calls,0);
  resetOriginalEngineForTests(); w={isXiaobaixEnabled:false}; let release; const gate=new Promise(r=>release=r);
  const opts={window:w,url:'http://x/dist/host/plugin.js',pollMs:1,timeoutMs:50,importer:async()=>{calls++;w.__XB_TASKS_INITIALIZED__=true;w.XBTasks={find(){}};w.xiaobaixStreamingGeneration={xbgenrawCommand(){}};w.isXiaobaixEnabled=true;return gate;}};
  const first=activateOriginalEngine(opts), second=activateOriginalEngine(opts); assert.equal(first,second); release({}); setTimeout(()=>{},0);
  const done=await first; assert.equal(calls,1); assert.equal(done.status,'ready'); assert.equal(done.mode,'bundled');
  resetOriginalEngineForTests(); const bad=await activateOriginalEngine({window:{isXiaobaixEnabled:false},url:'http://x/dist/host/plugin.js',pollMs:1,timeoutMs:2,importer:async()=>({})});
  assert.equal(bad.status,'error'); assert.match(bad.error,/tasks, streaming, initialized/);
  resetOriginalEngineForTests(); const failed=await activateOriginalEngine({window:{isXiaobaixEnabled:false},url:'http://x/dist/host/plugin.js',importer:async()=>{throw Error('网络中断');}}); assert.equal(failed.error,'网络中断');
  resetOriginalEngineForTests(); assert.equal(getOriginalEngineState().status,'idle');
});
test('内置装载在 import 后调用上游 activate()；内置全局不会被误判成外部而跳过',async()=>{
  resetOriginalEngineForTests(); const w={isXiaobaixEnabled:false}; let acts=0;
  const done=await activateOriginalEngine({window:w,url:'http://x/dist/host/plugin.js',pollMs:1,timeoutMs:80,importer:async()=>{w.XBTasks={find(){}};w.xiaobaixStreamingGeneration={xbgenrawCommand(){}};return {async activate(){acts++;w.isXiaobaixEnabled=true;w.__XB_TASKS_INITIALIZED__=true;}};}});
  assert.equal(done.status,'ready'); assert.equal(done.mode,'bundled'); assert.equal(acts,1);
  assert.equal(chooseOriginalEngine(w).mode,'bundled');
});
test('原件模式不剥离两份 Ny 的任务/commands，原生任务仍为 7 与 6',()=>{
  for (const [name,p,count] of [['gemini',gemini,7],['claude',claude,6]]) {
    const before=tasksOf(p); assert.equal(before.length,count); assert.ok(before.some(t=>typeof t.commands==='string' && t.commands.length>50000));
    const out=compileOriginalPreset(p,{selections:{length:'nope'},rules:'x=>y'});
    const after=tasksOf(out); assert.equal(after.length,count); assert.deepEqual(after.map(t=>t.commands),before.map(t=>t.commands));
    assert.equal(out.prompts.length,p.prompts.length); assert.equal(out.tuning,undefined);
    assert.deepEqual(out.extensions,(p.extensions??out.extensions)); assert.equal(JSON.stringify(out.extensions),JSON.stringify(p.extensions??out.extensions));
  }
});
test('发行目录内置原版 3.4.2 核心文件完整且旧 vendor/lwb/dist 不存在',()=>{
  const root=new URL('../',here);
  const plugin=readFileSync(new URL('dist/host/plugin.js',root)); assert.equal(plugin.length,2044615);
  const manifest=read('../vendor/lwb/manifest.json'); assert.equal(manifest.version,UPSTREAM.version);
  for (const f of ['style.css','settings.html']) assert.ok(readFileSync(new URL('vendor/lwb/'+f,root)).length>1000);
  const shared=readFileSync(new URL('dist/shared/constants-RJ4jNr01.js',root),'utf8'); assert.match(shared,/vendor\/lwb/);
});
