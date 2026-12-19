import {test} from "node:test";
import assert from "node:assert/strict";
import {archive,weave,inject} from "../src/memory.js";
const h=[{mes:"星港留下线索"},...Array.from({length:6},(_,i)=>({mes:`旅途${i}`})),{mes:"星港在哪",is_user:true}];
test("archive isolation",()=>{assert.deepEqual(archive([{mes:"a",is_user:true},{mes:"b",is_system:true},{mes:"[summary]c[/summary]"}]),[{floor:3,text:"c"}]);assert.equal(archive(Array(250).fill({mes:"a"})).length,200)});
test("recall and limits",()=>{assert.ok(weave(h).includes("星港留下线索"));assert.equal(weave(h,0),"");assert.ok(weave(h,20).length<=20)});
test("inject once",()=>{const chat=[{role:"user",content:"ask"}];inject(chat,h,{budget:0});assert.equal(chat.length,1);for(let i=0;i<2;i++)inject(chat,h,{budget:800});assert.equal(chat.length,2);assert.equal(chat.at(-1).content,"ask");assert.ok(chat[0].content.includes("星港"))});