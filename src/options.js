import { composePreset } from "./model.js";
import { mergeTuning } from "./tuning.js";

export function tasks(p){
  return p.prompt_order.flatMap(g=>{const a=g.xiaobai_ext?.scheduledTasks;return Array.isArray(a)?a.filter(t=>t && typeof t.name==="string"):[]});
}
export const defaults="不由自主地=>下意识地\n在这一刻，=>此刻，\n空气仿佛凝固了=>四下静了下来";
export function compileRules(text){
  const lines=text.split(/\r?\n/).filter(s=>s.trim());
  if(lines.length>80)throw Error("规则上限为 80 行");
  return lines.map((line,i)=>{
    const pair=line.split("=>").map(s=>s.trim());
    if(pair.length!==2 || !pair[0] || /[{}<>$]/.test(pair.join("")))throw Error(`检查去八股规则第 ${i+1} 行`);
    const find=Array.from(pair[0],c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0")+(c.length>1?"\\u"+c.charCodeAt(1).toString(16):"")).join("");
    return {id:`bf55a642-8617-42da-8580-${String(i).padStart(12,"0")}`,scriptName:`Ny 精简 · ${i+1}`,findRegex:`/${find}/g`,replaceString:pair[1],placement:[2],trimStrings:[],disabled:false,markdownOnly:true,promptOnly:false,runOnEdit:true,substituteRegex:0,minDepth:null,maxDepth:null};
  });
}
export function prepare(body,item){
  // 高级调参随预设走：始终落成完整形状，默认全关（对载荷零影响）。
  body.tuning = mergeTuning(item?.tuning);
  if(item.clean){
    body.extensions??={};
    const rules=body.extensions.regex_scripts??=[];
    for(const rule of compileRules(item.rules??defaults)){
      const idx=rules.findIndex(r=>r.id===rule.id);
      if(idx<0)rules.push(rule);else rules[idx]=rule;
    }
  }
  return body;
}

/** 0.8.0 原件模式：保留原任务的 commands、提示词、正则与宿主扩展；不注入本插件的正则计划或局部上下文标记。 */
export function compileOriginalPreset(preset,item={}){
  return composePreset(preset,{selections:item?.selections??item?.choices??{},replyMode:item?.replyMode,replyValue:item?.replyValue});
}

// 统一编译：手选/AP 配置 → 字数 → 双容器同序 → 去八股正则。保留原件提示词、正则与采样参数。
export function compilePreset(preset,item={}){
  const body=composePreset(preset,{
    selections:item.selections??item.choices??{},
    replyMode:item.replyMode,
    replyValue:item.replyValue,
  });
  prepare(body,item);
  return body;
}
