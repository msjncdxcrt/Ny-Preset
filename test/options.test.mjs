import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {tasks,compileRules,prepare} from "../src/options.js";
for(const f of fs.readdirSync("presets"))test("tasks "+f,()=>{
 const p=JSON.parse(fs.readFileSync("presets/"+f));assert.equal(tasks(p).length,f.includes("Claude")?6:7);
 tasks(p)[0].disabled=true;assert.equal(p.prompt_order[0].xiaobai_ext.scheduledTasks[0].disabled,true);
 const q=prepare(structuredClone(p),{clean:true});prepare(q,{clean:true});assert.equal(q.extensions.regex_scripts.length,10);assert.deepEqual(q.extensions.regex_scripts.slice(0,7),p.extensions.regex_scripts);
});
test("literal",()=>{const [r]=compileRules("a.*🌈=>b");assert.equal("a.*🌈 abc".replace(new RegExp(r.findRegex.slice(1,-2),"g"),r.replaceString),"b abc");assert.throws(()=>compileRules("=>"));});