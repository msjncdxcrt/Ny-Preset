import {applyLength} from "./src/model.js";
const labels={none:"不设置",approx:"约等于",atLeast:"不小于",atMost:"不大于"};
function lengthPicker(id,title,mode,n,disabled=false){
 const lock=disabled?"disabled":"";
 return `<div class="ny-row" style="flex-wrap:wrap"><label>${title} <select id="ny-${id}-mode" ${lock}>${Object.entries(labels).map(([v,s])=>`<option value="${v}" ${v===mode?"selected":""}>${s}</option>`).join("")}</select></label><label><input id="ny-${id}-value" type="number" min="1" step="1" list="ny-sizes" style="width:8em" aria-label="${title}字数" value="${Number(n)}" ${lock} ${mode==="none"?"disabled":""}> 字</label></div>`;
}
import {archive,weave} from "./src/memory.js";
import {slots,convert,extract,register} from "./src/context.js";
import {tasks,defaults,prepare,compileRules} from "./src/options.js";
import { applyChoicePreset, attachHelperScripts, copy, detectModel, makeHelperScript, optionGroups, parsePreset, bounds, changeRange } from "./src/model.js";
import { activate, announce, loadLibrary, saveLibrary, st } from "./src/host.js";
const bundled=["Ny-Gemini-1.4.5_SogonSigon_1.json","Ny-Claude-1.6.8_SogonSigon.json"];
const state={library:null,current:null};
const $ = (selector, root = document) => root.querySelector(selector);
const esc = (value) => String(value).replace(/[&<>"\']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "\'": "&#39;" }[char] || char));
function ensureLibrary() {
  if (!state.library || typeof state.library !== "object") state.library = { presets: [], selectedId: null, scripts: [], appliedPresetName: null };
  if (!Array.isArray(state.library.presets)) state.library.presets = [];
  if (!Array.isArray(state.library.scripts)) state.library.scripts = [];
}
function persist() { ensureLibrary(); saveLibrary(state.library); }
function presetId(preset, filename) { return `${detectModel(preset, filename)}:${filename || preset.name || Date.now()}`; }
function upsertPreset(preset, filename) {
  ensureLibrary(); const id = presetId(preset, filename);
  const item = { id, name: filename || preset.name || "Ny 预设", model: detectModel(preset, filename), preset: copy(preset), filename: filename || "" };
  delete item.preset.__nyId;
  const index = state.library.presets.findIndex((entry) => entry.id === id);
  if (index >= 0) state.library.presets[index] = item; else state.library.presets.push(item);
  state.library.selectedId = id; state.current = item; persist(); return item;
}
function selectedItem() { ensureLibrary(); return state.current || state.library.presets.find((entry) => entry.id === state.library.selectedId) || state.library.presets[0] || null; }
const presetName=item=>`Ny · ${item.name.replace(/.json$/i,"")}`;
function renderGroups() {
  const item = selectedItem(); const target = $("#ny-options"); if (!target) return;
  if (!item) { target.innerHTML = `<p class="ny-note">先导入或选择一份 Ny 预设。</p>`; return; }
  state.current = item;
  item.localMode??=true;
  const b=bounds(item.preset);
  target.innerHTML = optionGroups(item.preset).map((group) => `<section class="ny-card"><h3>${esc(group.label)}</h3><div class="ny-grid">${(group.exclusive?[...group.options,{id:"",name:"关闭",enabled:!group.options.some(o=>o.enabled)}]:group.options).map((option) => `<label class="ny-field"><input type="${group.exclusive ? "radio" : "checkbox"}" name="ny-${esc(group.id)}" value="${esc(option.id)}" ${option.enabled ? "checked" : ""}><span>${esc(option.name)}</span></label>`).join("")}</div>${group.id==="length" && b ? `${lengthPicker("reply","回复长度",item.replyMode??"none",item.replyValue??Math.round((b.min+b.max)/2))}<div class="ny-row" style="${item.replyMode && item.replyMode!=="none"?"display:none":""}"><label>最少 <input id="ny-min" type="number" min="1" value="${b.min}"></label><label>最多 <input id="ny-max" type="number" min="1" value="${b.max}"></label> 字</div>`:""}</section>`).join("");
  const context=st(),values=extract(context?.chat);
  const overrides=context?.chatMetadata?.nyLocalV3?.[presetName(item)]??[];
  target.insertAdjacentHTML("afterbegin",`<details class="ny-card"><summary>独立上下文 · ${item.localMode?"开启":"关闭"}</summary>
    <label class="ny-field"><input type="checkbox" id="ny-local" ${item.localMode?"checked":""}>应用时替换小白盒变量，移除副本中的脚本任务</label>
    <p>以下覆盖值仅保存到当前聊天，留空自动读取最近 40 条消息内的 AI 标签。只在相应提示词启用时生效。</p>
    ${slots.map((key,i)=>`<label>${key}<textarea class="text_pole" maxlength="1800" data-memory="${i}" placeholder="${esc(values[i]||"暂无标签")}">${esc(overrides[i]??"")}</textarea></label>`).join("")}</details>`);
  target.dataset.chat=String(context?.chatId??context?.getCurrentChatId?.()??"");
  const list=tasks(item.preset);
  const rows=archive(context?.chat);
  const budget=item.budget||800,mode=item.budgetMode??(item.budget===0?"none":"atMost");
  target.insertAdjacentHTML("afterbegin",`<details class="ny-card" id="ny-archive"><summary>档案馆 · ${rows.length} 条摘录 · ${item.localMode?(mode==="none"?"不设置":labels[mode]+budget+" 字"):"兼容模式"}</summary>
    ${lengthPicker("budget","上下文召回",mode,budget,!item.localMode)}
    <datalist id="ny-sizes">${[400,800,1200,1800,2400,3200,5000].map(n=>`<option value="${n}"></option>`).join("")}</datalist>
    <p>应用后，按最近用户消息召回旧线索并附带近期摘录。预览：</p><pre id="ny-preview"></pre>
    <input id="ny-search" class="text_pole" placeholder="查找楼层或关键词"><div id="ny-results"></div></details>`);
  const search=$("#ny-search",target);
  search.oninput=()=>{const q=search.value.trim().toLowerCase();$("#ny-results",target).textContent=rows.filter(r=>(r.floor+" "+r.text.toLowerCase()).includes(q)).map(r=>`#${r.floor} ${r.text}`).join("\n")||"暂无匹配";};
  search.oninput();
  $("#ny-preview",target).textContent=item.localMode?weave(context?.chat,budget,mode)||"暂无摘录":"请开启独立上下文";
  target.insertAdjacentHTML("beforeend",`<section class="ny-card"><h3>去八股 · 显示精简</h3>
    <label class="ny-field"><input type="checkbox" id="ny-clean" ${item.clean?"checked":""}>仅处理 AI 回复显示（需开启预设正则）</label>
    <textarea class="text_pole" rows="4" id="ny-rules" aria-label="替换规则">${esc(item.rules??defaults)}</textarea>
    <small>每行 原词=>替换词，右侧留空表示删除。</small></section>`);
  if(list.length&&!item.localMode)target.insertAdjacentHTML("beforeend",`<details class="ny-card"><summary>小白盒任务 · ${list.length} 项</summary><p>仅保存开关，由 LittleWhiteBox 执行。</p>${list.map((t,i)=>`<label class="ny-field"><input type="checkbox" data-task="${i}" ${t.disabled?"":"checked"}>${esc(t.name)} · ${esc(({any_message:"任意消息",after_ai:"回复后",chat_changed:"切换聊天"})[t.triggerTiming]??t.triggerTiming)}</label>`).join("")}</details>`);
}
function renderPresets() {
  const target = $("#ny-presets"); if (!target) return;
  ensureLibrary();
  target.innerHTML = state.library.presets.length ? state.library.presets.map((item) => `<button class="ny-preset-choice ${selectedItem()?.id === item.id ? "is-selected" : ""}" data-id="${esc(item.id)}"><b>${esc(item.name)}</b><small>${esc(item.model)}</small></button>`).join("") : `<p class="ny-note">尚未导入预设。</p>`;
  target.querySelectorAll("[data-id]").forEach((button) => button.addEventListener("click", () => { state.current = state.library.presets.find((item) => item.id === button.dataset.id) || null; state.library.selectedId = state.current?.id || null; state.selections = {}; persist(); render(); }));
}
function renderScripts() {
  const target = $("#ny-scripts"); if (!target) return;
  const item=selectedItem();
  target.innerHTML=state.library.scripts.map((s,i)=>`<label class="ny-field"><input type="checkbox" data-script="${i}" ${item?.attachments?.includes(s.id)?"checked":""} ${item?"":"disabled"}>${esc(s.name)}</label>`).join("");
}
function renderStatus(text = "") { const node = $("#ny-status"); if (node) node.textContent = text; }
function render(){
  renderPresets(); renderGroups(); renderScripts();
  const live=st()?.getPresetManager?.("openai")?.getSelectedPresetName?.();
  renderStatus(`草稿：${selectedItem()?.model??"未选择"} · 酒馆：${live||"未知"}`);
}
async function editDraft({target:t}){
  const item=selectedItem(); if(!item)return;
  try{
    if(t.dataset.memory!=null){
      const c=st(),id=c?.chatId??c?.getCurrentChatId?.();
      if(!id||String(id)!==$("#ny-options").dataset.chat||!c.chatMetadata||!c.saveMetadata)throw Error("请打开聊天并重新选择预设");
      const memory=c.chatMetadata.nyLocalV3??={};
      (memory[presetName(item)]??=[])[Number(t.dataset.memory)]=t.value;
      await c.saveMetadata();renderStatus("已保存至当前聊天");return;
    }
    if(t.id==="ny-search")return;
    const field=/^ny-(budget|reply)-(mode|value)$/.exec(t.id);
    if(field){
      const [,key,kind]=field;
      const n=$("#ny-"+key+"-value").valueAsNumber;
      if(!Number.isSafeInteger(n)||n<1)throw Error("字数必须是正整数");
      item[key+"Mode"]=$("#ny-"+key+"-mode").value;
      item[key==="budget"?key:"replyValue"]=n;
      renderGroups();if(key==="budget")$("#ny-archive").open=true;
    }
    else if(t.id==="ny-local"){item.localMode=t.checked;renderGroups();$("#ny-local").closest("details").open=true;}
    else if(t.dataset.task!=null)tasks(item.preset)[Number(t.dataset.task)].disabled=!t.checked;
    else if(t.id==="ny-clean")item.clean=t.checked;
    else if(t.id==="ny-rules"){compileRules(t.value);item.rules=t.value;}
    else if(t.dataset.script!=null){
      const ids=new Set(item.attachments);const id=state.library.scripts[t.dataset.script].id;
      if(t.checked)ids.add(id);else ids.delete(id); item.attachments=[...ids];
    } else if(t.type==="number"){
      changeRange(item.preset,$("#ny-min").valueAsNumber,$("#ny-max").valueAsNumber);
    } else {
      const key=t.name.slice(3);
      const ids=[...$("#ny-options").querySelectorAll(`[name="ny-${key}"]:checked`)].map(n=>n.value).filter(Boolean);
      item.preset=applyChoicePreset(item.preset,{[key]:ids});
      if(key==="length")renderGroups();
    }
    persist();renderStatus("草稿已保存 · 点击应用后生效");
  }catch(e){renderGroups();renderStatus(e.message)}
}
async function asset(path){
  const response=await fetch(new URL(path,import.meta.url));
  if(!response.ok)throw Error(`资源读取失败 ${response.status}`);
  return {name:path.split("/").pop(),text:()=>response.text()};
}
async function importPresetFile(file) {
  const text = await file.text(); const preset = parsePreset(text); upsertPreset(preset, file.name); render(); announce("success", `已导入 ${file.name}`);
}
async function importScriptFile(file) {
  const payload = JSON.parse((await file.text()).replace(/^\uFEFF/,"")); const { script, gzipShell } = makeHelperScript(file, payload);
  state.library.scripts = [...(state.library.scripts || []).filter((item) => item.id !== script.id && item.content !== script.content), { ...script, gzipShell }];
  persist(); renderScripts(); renderStatus(gzipShell ? "已导入 Gzip 自解压语境织机（请勾选附件，默认禁用）" : "已导入助手脚本（默认禁用）");
}
async function applyCurrent() {
  const item = selectedItem(); if (!item) return announce("error", "请先选择预设");
  const scripts=state.library.scripts.filter(s=>item.attachments?.includes(s.id));
  const name=presetName(item);
  const body=scripts.length?attachHelperScripts(item.preset,scripts):copy(item.preset);
  prepare(body,item);
  applyLength(body,item.replyMode,item.replyValue);
  if(item.localMode){
    if(!register(st))throw Error("当前酒馆缺少聊天补全事件");
    convert(body);
  }
  const profile={budget:item.localMode?(item.budget??800):0,mode:item.budgetMode??"atMost"};
  await activate(st()?.getPresetManager?.("openai"),name,body);
  (state.library.applied??={})[name]=profile;persist();
  renderStatus(`已应用：${name}`);
}
function openPanel() {
  if ($(".ny-preset-modal")) return;
  state.library=loadLibrary();state.current=null;ensureLibrary();
  const modal = document.createElement("div"); modal.className = "ny-preset-modal"; modal.innerHTML = `<main id="ny-preset" role="dialog" aria-label="Ny Preset"><div class="ny-head"><div><h2>Ny Preset</h2><div class="ny-note">选择草稿 · Gemini / Claude</div></div><button type="button" data-close>×</button></div><div class="ny-layout"><aside class="ny-sidebar"><h3>预设库</h3><button type="button" id="ny-built">添加内置双预设</button><div id="ny-presets" class="ny-list"></div><label class="ny-action">导入 Ny JSON<input id="ny-preset-file" type="file" accept="application/json,.json" hidden></label><h3>附件 · 按预设勾选</h3><button type="button" id="ny-loom">添加语境织机 1.3</button><label class="ny-action">导入语境织机 / 助手脚本<input id="ny-script-file" type="file" accept="application/json,.json" hidden></label><div id="ny-scripts"></div></aside><section><div id="ny-options"></div><div class="ny-card"><h3>语境织机附件</h3><p class="ny-note">脚本写入所选预设的 <code>extensions.tavern_helper.scripts</code>，默认禁用，由 Tavern Helper 自行管理。</p></div></section></div><div class="ny-footer"><span id="ny-status" class="ny-status"></span><button type="button" data-close>关闭</button><button type="button" id="ny-apply">应用到酒馆</button></div></main>`; document.body.append(modal);
  modal.addEventListener("click", (event) => { if (event.target === modal || event.target.closest("[data-close]")) modal.remove(); });
  $("#ny-preset-file", modal).addEventListener("change", (event) => event.target.files[0] && importPresetFile(event.target.files[0]).catch((error) => announce("error", error.message)));
  $("#ny-script-file", modal).addEventListener("change", (event) => event.target.files[0] && importScriptFile(event.target.files[0]).catch((error) => announce("error", error.message)));
  $("#ny-options").onchange=editDraft; $("#ny-scripts").onchange=editDraft;
  function bind(selector,action){
    $(selector).onclick=async e=>{const btn=e.currentTarget;btn.disabled=true;
      try{await action()}catch(err){renderStatus(err.message)}finally{btn.disabled=false}};
  }
  bind("#ny-built",async()=>{
    for(const name of bundled)if(!state.library.presets.some(p=>p.filename===name))await importPresetFile(await asset("presets/"+name));
  });
  bind("#ny-loom",async()=>importScriptFile(await asset("scripts/saussure-context-loom-v1.3.0.json")));
  bind("#ny-apply",applyCurrent);render();
}
function addMenuButton() {
  const host = $("#extensions_settings, #extensionsMenu"); if (!host || $("#ny-preset-open")) return;
  const button = document.createElement("button"); button.id = "ny-preset-open"; button.className = "menu_button"; button.textContent = "Ny Preset 面板"; button.addEventListener("click", openPanel); host.append(button);
}
function init(){
  register(st);addMenuButton();
  const c=st(),types=c?.eventTypes||{},bus=c?.eventSource;
  if(bus?.on&&types.APP_READY)bus.on(types.APP_READY,()=>{register(st);addMenuButton()});
  if(bus?.on&&types.CHAT_CHANGED)bus.on(types.CHAT_CHANGED,()=>{if($("#ny-options"))render()});
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true }); else init();
