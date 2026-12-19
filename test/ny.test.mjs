import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as m from "../src/model.js";
import {activate} from "../src/host.js";
for(const file of fs.readdirSync("presets"))test(file,()=>{
 const p=m.parsePreset(fs.readFileSync("presets/"+file,"utf8"));
 const gem=file.includes("Gemini");assert.equal(p.prompts.length,gem?104:87);
 const groups=m.optionGroups(p);assert.equal(groups.length,11);
 const strict=groups.find(g=>g.id==="length").options.find(o=>o.name.includes("严格"));
 const q=m.applyChoicePreset(p,{length:strict.id});
 assert.equal(m.bounds(q).min,gem?1500:500);
 for(const g of q.prompt_order)for(const o of g.order)if(o.identifier===strict.id)assert.equal(o.enabled,true);
 assert.throws(()=>m.changeRange(q,800,500));m.changeRange(q,600,900);
 assert.equal(m.bounds(q).max,900);assert.equal(m.bounds(p).min,gem?800:1200);
 assert.deepEqual(q.extensions,p.extensions);assert.equal(q.extensions.regex_scripts.length,7);
 for(const g of groups){const r=m.applyChoicePreset(p,{[g.id]:[]});assert.ok(!m.optionGroups(r).find(x=>x.id===g.id).options.some(o=>o.enabled))}
});
test("loom",()=>{
 const data=JSON.parse(fs.readFileSync("scripts/saussure-context-loom-v1.3.0.json","utf8").replace(/^\uFEFF/,""));
 const {script}=m.makeHelperScript("loom",data);const a=m.attachHelperScripts({},[script,script]).extensions.tavern_helper.scripts;
 assert.equal(a.length,1);assert.equal(a[0].enabled,false);assert.ok(a[0].content===data.content);
});
test("manager",async()=>{let name;const api={savePreset:n=>{name=n},findPreset:n=>n===name?0:null,selectPreset:v=>assert.equal(v,0),getSelectedPresetName:()=>name};
 await activate(api,"Ny",{});await assert.rejects(activate({},"Ny",{}));});