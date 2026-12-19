import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {convert,extract,register,slots,unregister} from "../src/context.js";
for(const f of fs.readdirSync("presets"))test("context "+f,()=>{
 const p=JSON.parse(fs.readFileSync("presets/"+f)),q=structuredClone(p);convert(q);
 assert.ok(p.prompt_order[0].xiaobai_ext.scheduledTasks.length);assert.ok(!q.prompt_order[0].xiaobai_ext.scheduledTasks);
 const text=JSON.stringify(q.prompts);slots.forEach((_,i)=>assert.ok(text.includes(`[[NyLocalV3:${i}]]`)));assert.ok(!text.includes("xbgetvar::NY-"));
});
test("history",()=>{assert.deepEqual(extract([{mes:"[summary]a[/summary][Sigon.summary]b[/Sigon.summary]"},{is_user:true,mes:"[summary]x[/summary]"}]).slice(0,2),["b","a"])});
test("chat isolation",()=>{
 let handler,name="Ny · A";const ctx={eventTypes:{CHAT_COMPLETION_PROMPT_READY:"ready"},eventSource:{on:(e,h)=>{assert.ok(!handler);handler=h}},getPresetManager:()=>({getSelectedPresetName:()=>name}),chatMetadata:{nyLocalV3:{[name]:["a"]}},chat:[]};
 register(()=>ctx);register(()=>ctx);const marker="[[NyLocalV3:0]]";const run=()=>{const chat=[{role:"system",content:marker},{role:"user",content:marker}];handler({chat});assert.equal(chat[1].content,marker);return chat[0].content};
 assert.equal(run(),"a");ctx.chatMetadata={};assert.equal(run(),"");name="Other";assert.equal(run(),marker);
});

test("context under TT resolves selected preset through host manager",()=>{
 unregister();
 let handler=null;let name="Ny · TT";
 const manager={getSelectedPresetName:()=>name};
 const ctx={main_api:"textgenerationwebui",getPresetManager:(kind)=>kind==="textgenerationwebui"?manager:null,eventTypes:{CHAT_COMPLETION_PROMPT_READY:"ready"},eventSource:{on:(e,h)=>{if(e==="ready")handler=h;return()=>{};}},chatMetadata:{nyLocalV3:{[name]:["tt-slot"]}},chat:[]};
 assert.equal(register(()=>ctx),true);
 assert.equal(typeof handler,"function");
 const marker="[[NyLocalV3:0]]";
 const build=()=>[{role:"system",content:marker},{role:"user",content:marker}];
 const first=build();handler({chat:first});
 assert.equal(first[0].content,"tt-slot");
 assert.equal(first[1].content,marker);
 name="Other";
 const second=build();handler({chat:second});
 assert.equal(second[0].content,marker,"非 Ny 预设不注入");
 unregister();
});