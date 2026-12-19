import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {applyLength,bounds} from "../src/model.js";
import {weave} from "../src/memory.js";
for(const f of fs.readdirSync("presets"))test(f+" length",()=>{
const p=JSON.parse(fs.readFileSync("presets/"+f));for(const [mode,op] of Object.entries({approx:"约等于",atMost:"不大于",atLeast:"不小于"})){const q=structuredClone(p),b=bounds(q);applyLength(q,mode,2345);assert.ok(b.prompt.content.includes(op+"2345字"))}
const q=structuredClone(p);applyLength(q,"none",567);assert.deepEqual(q,p);assert.throws(()=>applyLength(q,"approx",0));});
test("budget modes",()=>{const h=Array.from({length:60},(_,i)=>({mes:i+"山".repeat(130)}));assert.equal(weave(h,300,"none"),"");assert.equal(weave(h,2356,"atMost").length,2356);assert.ok(weave(h,2356,"atLeast").length>=2356);assert.ok(Math.abs(weave(h,2356,"approx").length-2356)<140)});