const words=s=>new Set(s.toLowerCase().match(/[a-z0-9]{3,}/g)??[]);
function terms(s){
  const out=words(s);for(const m of s.matchAll(/(?=([\u3400-\u9fff]{2}))/g))out.add(m[1]);return out;
}
export function archive(history=[]){
 const rows=[];
 for(let i=history.length-1;i>=0&&rows.length<200;i--){
   const m=history[i];if(!m||m.is_user||m.is_system||m.extra?.isSmallSys||typeof m.mes!=="string")continue;
   const raw=m.mes.slice(0,24000);
   const text=(raw.match(/\[(?:Si|So)?(?:gon\.)?summary\]([\s\S]*?)\[\/(?:Si|So)?(?:gon\.)?summary\]/i)?.[1]??raw)
     .replace(/<(think|thinking|script|style)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi," ").replace(/<[^>]*>|```[\s\S]*?```/g," ").replace(/\s+/g," ").trim();
   if(!text)continue;
   const sentences=text.split(/(?<=[。！？!?])/);
   const brief=text.length<=180?text:sentences[0].slice(0,85)+"…"+sentences.at(-1).slice(-90);
   rows.push({floor:i+1,text:brief});
 }return rows;
}
export function weave(history=[],budget=800,mode="atMost"){
 if(mode==="none")return "";
 const rows=archive(history);
 const query=terms(history.findLast(m=>m?.is_user&&!m.is_system)?.mes?.slice(-500)??"");
 const recall=rows.slice(4).map(r=>({...r,score:[...terms(r.text)].filter(t=>query.has(t)).length})).filter(r=>r.score>0).sort((a,b)=>b.score-a.score).slice(0,3);
 const chosen=[...rows.slice(0,2),...recall,...rows.slice(2)];
 let left=Number(budget);const lines=[],seen=new Set();
 for(const row of chosen){
   if(left<=0)break;if(seen.has(row.text))continue;seen.add(row.text);
   const raw=`#${row.floor} ${row.text}`;
   if(mode==="approx"&&lines.length&&raw.length>2*left)break;
   const text=mode==="atLeast"?raw:Array.from(raw).slice(0,mode==="approx"?Math.ceil(left*1.1):left).join("");
   lines.push({floor:row.floor,text});left-=Array.from(text).length+1;
 }return lines.sort((a,b)=>a.floor-b.floor).map(x=>x.text).join("\n");
}
export function inject(chat,history,profile){
 if(!profile?.budget||!chat.length||chat.some(m=>m.role==="assistant"&&m.content?.startsWith?.("【Ny 历史摘录】")))return;
 const text=weave(history,profile.budget,profile.mode);if(!text)return;
 const idx=chat.findLastIndex(m=>m.role==="user");if(idx<0)return;
 chat.splice(idx,0,{role:"assistant",content:"【Ny 历史摘录】\n"+text});
}
