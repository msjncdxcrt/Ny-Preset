import {inject} from "./memory.js";
export const slots=["Sigon.summary","Sogon.summary","Sigon.剧情建议","Sigon.WritingStyle","Sogon.角色补丁","Sogon.状态贴片","Sogon.关系进展"];
export function convert(p){
  for(const q of p.prompts){
    if(q.role!=="system"||typeof q.content!=="string")continue;
    for(const [i,key] of slots.entries()){
      const macro="{{xbgetvar::NY-"+key.replace(".","主程序.")+"}}";
      q.content=q.content.replaceAll(macro,`[[NyLocalV3:${i}]]`);
    }
  }
  for(const group of p.prompt_order)if(group.xiaobai_ext)delete group.xiaobai_ext.scheduledTasks;
}
export function extract(history=[]){
  const tags=new Map();
  for(const m of history.slice(-40)){
    if(!m||m.is_user||m.is_system||typeof m.mes!=="string")continue;
    const text=m.mes.slice(-32000);
    for(const tag of new Set([...slots,...slots.map(k=>k.split(".")[1])])){
      const open=`[${tag}]`,close=`[/${tag}]`;
      const end=text.lastIndexOf(close);if(end<0)continue;
      const start=text.lastIndexOf(open,end);if(start<0)continue;
      tags.set(tag,text.slice(start+open.length,end).trim().slice(0,1800));
    }
  }
  return slots.map(k=>tags.get(k)??tags.get(k.split(".")[1])??"");
}
export function fill(chat,history,overrides=[]){
  const values=extract(history);
  for(const m of chat){
    if(m?.role!=="system"||typeof m.content!=="string")continue;
    m.content=m.content.replace(/\[\[NyLocalV3:([0-6])\]\]/g,(_,i)=>overrides[i]?.trim()||values[i]);
  }
}
let registered=false;
export function register(get){
  if(registered)return true;
  const c=get(),event=c?.eventTypes?.CHAT_COMPLETION_PROMPT_READY;
  if(!event||!c.eventSource?.on)return false;
  c.eventSource.on(event,payload=>{
    const ctx=get(),name=ctx?.getPresetManager?.("openai")?.getSelectedPresetName?.();
    if(!name?.startsWith("Ny · ")||!Array.isArray(payload?.chat))return;
    const overrides=ctx.chatMetadata?.nyLocalV3?.[name];
    fill(payload.chat,ctx.chat,overrides);
    inject(payload.chat,ctx.chat,ctx.extensionSettings?.nyPreset?.applied?.[name]);
  });
  registered=true;return true;
}
