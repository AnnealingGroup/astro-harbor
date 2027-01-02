'use strict';
// Offline review of recorded facts. No submission is executed by this module.
const proof=require('./evidence.js');
const present=x=>typeof x==='string'&&!!x.trim();
const count=x=>Number.isSafeInteger(x)&&x>=0;
const tracks=['paper','task'];
const roles=['competitor','test','organizer','unknown'];
const blank=()=>({state:'unknown',evidence:''});
const keys=['T1','T2','T3','T4','T5'];
function family(x){
  const name=present(x)?x.normalize('NFKC').toLowerCase().replace(/[\s_.-]/g,''):'';
  return ['unknown','unknownmodel','na','none','待核','未知'].includes(name)?'':name;
}
const taskNames=['天文问题价值','真实推理瓶颈','解题区分度','抗捷径与稳健性','可迁移诊断'];
function template(track,version){
  if(!tracks.includes(track))throw Error('比赛赛道选 paper 或 task。主赛工程核查请用 protocol.js main。');
  return {track,version,rules:'',role:'unknown',integrity:blank(),selection:blank(),coverage:blank(),
    claim:{original:'',current:'',change:'unknown',retained:'',baseline:'',gain:''},
    anchors:Object.fromEntries(keys.map(k=>[k,''])),
    ...(track==='task'?{package:{format:'Harbor',bytes:null,limitBytes:10000000,offline:null,deterministic:null,
      oracle:[],nop:[],log:'',agents:[],contrast:'',shortcut:blank()}}:{})};
}
function taskCheck(p,errors){
  const rates=[];
  if(!p||p.format!=='Harbor'||!count(p.bytes)||!p.bytes||![10000000,10485760].includes(p.limitBytes)||p.bytes>p.limitBytes)
    errors.push('核对 Harbor 格式、实测字节及赛方 10 MB 口径');
  if(p?.offline!==true||p?.deterministic!==true||!present(p?.log))errors.push('需离线确定性复跑记录和日志定位');
  for(const [name,target] of [['oracle',1],['nop',0]]){
    const x=p?.[name];
    if(!Array.isArray(x)||x.length<2||!Array.from(x).every(v=>v===target))
      errors.push(name+' 至少两次独立复跑需一致为 '+target);
  }
  const ids=new Set();
  for(const a of Array.isArray(p?.agents)?p.agents:[]){
    const id=present(a?.id)?a.id.trim().toLowerCase():'';
    if(!id||ids.has(id)||['oracle','nop'].includes(id)||!count(a.attempts)||!a.attempts||
      !count(a.solved)||a.solved>a.attempts||!present(a.log)){
      errors.push('核对解题基线代号、尝试数、通过数和日志');continue;
    }
    ids.add(id);
    rates.push({id,attempts:a.attempts,solved:a.solved,rate:a.solved/a.attempts});
  }
  const comparable=rates.length>=2&&present(p?.contrast);
  if(!comparable)errors.push('T3 待核，补同预算不同解题基线的实测及差异解释。oracle 与 nop 不计入');
  if(p?.shortcut?.state!=='pass'||!present(p.shortcut.evidence))
    errors.push('缺少成功的防查表、泄漏与硬编码对照核验');
  const spread=rates.length<2?null:Math.max(...rates.map(x=>x.rate))-Math.min(...rates.map(x=>x.rate));
  return {rates,spread,comparable};
}
function assess(s,final,finalTaste){
  const c=s.contest,j=s.editorial?.judge;
  if(!j&&c===undefined)return null;
  const waiting=[],notes=[];
  const track=c?.track;
  if(!c||!tracks.includes(track))waiting.push('缺赛道记录，按比赛复核流程补录');
  if(c?.version!==proof.version(s)||!present(c?.rules))waiting.push('补本版核验和冻结规则代号');
  if(!roles.includes(c?.role)||c.role==='unknown')waiting.push('组织者尚未核实参赛资格');
  if(j){
    if(!['human','model'].includes(j.kind))waiting.push('补评委类型');
    if(j.kind==='model'&&!family(j.family))waiting.push('补组织者核实的模型族代号');
    if(j.kind==='model'&&!['distinct','shared','unknown'].includes(j.authorRelation))waiting.push('补作者与评委的同源审查状态');
  }
  const integrity=c?.integrity;
  const quarantine=!['clear','isolated'].includes(integrity?.state)||!present(integrity.evidence);
  if(quarantine)waiting.push('需核实稿件中的嵌入指令、外部内容及其隔离情况，受影响票须重评');
  const x=c?.claim;
  if(!x||![x.original,x.current,x.retained,x.baseline,x.gain].every(present)||
    !['same','narrowed','retested'].includes(x.change))waiting.push('补原始与当前主张、保留结果、最强基线及实际增量');
  if(x?.change==='narrowed')notes.push('仅收窄表述，须重核保留贡献及 T3/T4，不能恢复方法有效性');
  const missing=keys.filter((k,i)=>finalTaste?.[i]!=='U'&&!present(c?.anchors?.[k]));
  if(missing.length)waiting.push('补相邻档证据 '+missing.join('、'));
  if(!finalTaste)waiting.push('比赛需要完整双评');
  let task;
  if(track==='task'){
    task=taskCheck(c.package,waiting);
    if(s.significance)waiting.push('出题赛道须移除论文专用贡献上限流程，按解题证据另评');
    if(task.spread===0){
      notes.push('基线通过率相同，不能仅据复算成功判定题目有区分度');
      if(Number(finalTaste?.[2])>8)waiting.push('T3 高于弱区分档，需追加可复核的区分实验或重评');
    }
  }
  return {track:track||null,rules:c?.rules||null,role:c?.role||'unknown',waiting,notes,quarantine,task};
}
function render(s,r){
  const lines=['','## 赛道与取证','', (r.track==='task'?'出题赛道':r.track==='paper'?'论文赛道':'赛道待核')+
    '　规则 '+(r.rules||'待核')+'　资格 '+r.role,''];
  for(const m of [...r.waiting,...r.notes])lines.push('- '+m);
  const c=s.contest;
  if(c){
    for(const [k,n] of [['integrity','材料隔离'],['selection','选择过程'],['coverage','区间校准']])
      lines.push('- '+n+'　'+(c[k]?.state||'待核')+'　'+(c[k]?.evidence||'待核'));
    for(const [k,n] of [['original','原主张'],['current','当前主张'],['retained','保留结果'],['baseline','基线'],['gain','增量']])
      lines.push('- '+n+'　'+(c.claim?.[k]||'待核'));
    keys.forEach((k,i)=>lines.push('- '+k+(r.track==='task'?' '+taskNames[i]:'')+' 对照　'+(c.anchors?.[k]||'待核')));
    if(r.task){
      const p=c.package;
      lines.push('- Harbor　字节 '+(p?.bytes??'待核')+'　验收记录 '+(p?.log||'待核'));
      for(const z of r.task.rates)lines.push('- '+z.id+' 解题通过 '+z.solved+'/'+z.attempts);
      lines.push('- 同预算对照　'+(p?.contrast||'待核'),'- 查表和硬编码对照　'+(p?.shortcut?.evidence||'待核'));
    }
  }
  return lines.concat('');
}
// A main-track preflight is separate from the paper and task scoring paths.
function mainAudit(m){
  const issues=[];
  if(!present(m?.rules)||!present(m?.config)||!present(m.taskConfig)||m.config.trim()===m.taskConfig.trim())
    issues.push('核实主赛与出题配置的独立标识及冻结版本');
  for(const track of ['main','task']){
    const contract=m?.contracts?.[track],expected=contract?.expected,actual=contract?.effective;
    if(!expected||expected.track!==track||Object.keys(expected).length<2||!actual){
      issues.push(track+' 需记录冻结约束与实际运行参数');continue;
    }
    for(const [name,value] of Object.entries(expected)){
      if(!['string','boolean','number'].includes(typeof value)||!Object.hasOwn(actual,name)||actual[name]!==value)
        issues.push(track+' 参数不一致或缺失 '+name);
    }
  }
  if(!count(m?.quota)||!m.quota||!count(m?.submitted)||m.submitted>m.quota)issues.push('提交配额缺失或已超限');
  if(m?.role!=='competitor')issues.push('测试、组织方或资格未知的账号不得入榜');
  for(const [k,label] of [['hidden','隔离终局隐藏集'],['lookup','公开星表查表对照与泄漏排查'],['uncertainty','分数误差带和边界复核']]){
    const a=m?.[k];
    if(a?.state!=='pass'||!present(a.evidence))issues.push(label+' 依据不足');
  }
  if(m?.phase==='complete'&&(![m?.score,m?.low,m?.high].every(Number.isFinite)||!(m.low<=m.score&&m.score<=m.high)))
    issues.push('成绩或误差带缺失、顺序不符');
  if(m?.phase==='complete'&&m.cutoff!==undefined){
    if(!Number.isFinite(m.cutoff))issues.push('获奖线无效');
    else if(m.low<=m.cutoff&&m.cutoff<=m.high)issues.push('获奖线落入分数误差带，交独立人类领域专家复核');
  }
  if(m?.phase!=='complete')issues.push('评测未完成，禁止以零分代替失败');
  const failure=require('./publication.js').failure(m||{});
  if(failure&&['stage','type','log','timingScope'].some(k=>!failure[k]))issues.push('失败阶段、错误类型、日志定位或计时范围未查清');
  return {mode:'main-preflight',ready:issues.length===0,issues,failure,rankable:false};
}
module.exports={template,assess,render,mainAudit,tracks,roles,taskNames,family};
if(require.main===module){
  try{
    const [mode,file]=process.argv.slice(2);
    if(mode!=='main'||!file)throw Error('node scripts/protocol.js main 主赛检查.json');
    console.log(JSON.stringify(mainAudit(JSON.parse(require('node:fs').readFileSync(file,'utf8').replace(/^\uFEFF/,''))),null,2));
  }catch(e){console.error(e.message);process.exitCode=1}
}
