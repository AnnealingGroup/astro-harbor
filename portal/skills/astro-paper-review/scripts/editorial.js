'use strict';

const states={ok:'已核查',issue:'已确认问题',pending:'待核实',na:'不适用'};
const priorities={required:'必须解决',recommended:'建议解决',optional:'可选建议'};
const decisions={R0:'接受',R1:'小修',R2:'大修',R3:'当前版本不接受，鼓励重新投稿',R4:'拒绝当前版本'};
const valid=(obj,k)=>typeof k==='string'&&Object.hasOwn(obj,k);
const filled=v=>typeof v==='string'&&!!v.trim();
function create(judge){
  const e={contribution:'',dependencies:[],notes:[],
    decision:{code:'',reason:'',remaining:'',next:'',irreparable:''}};
  if(judge!==undefined){
    if(!filled(judge))throw Error('请提供匿名评委编号。');
    e.judge={id:judge,independent:false,blind:'unknown',conflict:'unknown',kind:'unknown',family:'',authorRelation:'unknown'};
  }
  return e;
}
function priority(c){
  const tag=c.priority??(c.material?'required':'recommended');
  if(!valid(priorities,tag)||typeof c.material!=='boolean'||c.material!==(tag==='required'))
    throw Error(c.id+' 的 priority 与 material 不一致，只有 required 对应 true。');
  if(c.audience!==undefined&&!['author','internal'].includes(c.audience))throw Error(c.id+' 的 audience 无效。');
  return tag;
}
function privateNote(c){
  return c.audience==='internal'||c.item==='process'||c.item==='V5';
}

// Read older cases without keeping a separate checklist or changing their original scores.
const legacy={J1:'T1',J2:'T3',J3:'T3',J4:'D3',J5:'D2',J6:'D1',J7:'E2',J8:'process',J9:'process',J10:'process'};
function upgrade(source){
  if(!source?.editorial?.checks&&!source?.comments?.some?.(c=>c&&('j' in Object(c)||valid(legacy,c.item))))return source;
  const s=structuredClone(source),e=s.editorial;
  if(!e)throw Error('旧记录缺少修订信息。');
  s.evidence??={};e.notes??=[];
  const dest=k=>legacy[k]?.startsWith('T')&&!s.taste?'process':legacy[k];
  for(const [key,row] of Object.entries(e.checks||{})){
    if(!valid(legacy,key)||!row||!valid(states,row.state)||typeof row.evidence!=='string')
      throw Error('旧记录中存在无法迁移的检查项 '+key);
    if(!filled(row.evidence)&&row.state!=='issue')continue;
    const item=dest(key),evidence=row.evidence.trim()||'旧记录缺少证据，请复核。';
    if(item==='process'){
      e.notes.push({state:row.state,evidence});
      if(key==='J8'&&row.state==='issue'&&filled(row.evidence)&&e.decision?.code==='R4')
        e.decision.irreparable=row.evidence;
    }else{
      const entries=s.evidence[item];
      s.evidence[item]=[...(entries===undefined?[]:[entries].flat()),{state:filled(row.evidence)?row.state:'pending',evidence}];
    }
  }
  for(const c of s.comments){
    if(c.j&&!valid(legacy,c.j))throw Error('旧记录中存在无法识别的关联项。');
    if([c.item,c.j].some(k=>k==='J9'||k==='J10'))c.audience='internal';
    if(valid(legacy,c.item))c.item=dest(c.item);
    delete c.j;
  }
  delete e.checks;
  return s;
}

function collect(s,ids){
  const evidence=s.evidence===undefined?{}:s.evidence;
  if(!evidence||typeof evidence!=='object'||Array.isArray(evidence))throw Error('evidence 应按指标编号填写。');
  const result={};
  for(const [item,rows] of Object.entries(evidence)){
    if(!ids.includes(item))throw Error('证据必须归入已有 Q、T 分项或 V1–V5。请核对 '+item);
    result[item]=(Array.isArray(rows)?rows:[rows]).map(row=>{
      if(!row||!valid(states,row.state)||!filled(row.evidence))throw Error(item+' 需要核查状态和具体证据。');
      return {state:row.state,evidence:row.evidence.trim(),...(row.check!==undefined?{check:row.check}:{})};
    });
  }
  return result;
}
function cell(rows,isVeto=false){
  return (rows||[]).map(x=>(isVeto&&x.state==='issue'?'否决候选':states[x.state])+' · '+x.evidence.replace(/[|\r\n]/g,' ')).join(' / ')||'—';
}

// Trace each evidential route to all its upstream inputs, including shared priors.
function dependencies(rows){
  if(!Array.isArray(rows))throw Error('dependencies 应为证据路径数组。');
  const inputs=new Map(),used=new Set();
  for(const row of rows){
    if(!row||!filled(row.result)||!Array.isArray(row.uses)||!row.uses.length||!row.uses.every(filled))
      throw Error('每条路径需要 result 和非空 uses 列表。');
    const k=row.result.trim(),vs=row.uses.map(x=>x.trim());
    if(inputs.has(k))throw Error('证据路径名重复 '+k);
    inputs.set(k,vs);vs.forEach(v=>used.add(v));
  }
  const memo=new Map(),path=new Set(),cycles=[];
  function visit(x){
    if(path.has(x)){
      const stack=[...path];
      cycles.push([...stack.slice(stack.indexOf(x)),x]);
      return new Set();
    }
    if(memo.has(x))return memo.get(x);
    path.add(x);
    const all=new Set();
    for(const z of inputs.get(x)||[]){all.add(z);for(const child of visit(z))all.add(child)}
    path.delete(x);memo.set(x,all);return all;
  }
  for(const k of inputs.keys())visit(k);
  const routes=[...inputs.keys()].filter(k=>!used.has(k));
  // Recompute reachability for routes affected by back edges.
  if(cycles.length)for(const root of routes){
    const all=new Set(inputs.get(root));
    for(const x of all)for(const z of inputs.get(x)||[])all.add(z);
    memo.set(root,all);
  }
  const shared=[];
  for(let i=0;i<routes.length;i++)for(const b of routes.slice(i+1)){
    const a=routes[i],common=[...memo.get(a)].filter(k=>memo.get(b).has(k));
    if(common.length)shared.push({a,b,common});
  }
  return {routes,shared,cycles};
}

function assess(s,a,graph){
  const e=s.editorial;
  if(!e||typeof e.contribution!=='string'||!e.decision)throw Error('需要完整的 editorial 记录。');
  const d=e.decision;
  graph??=dependencies(e.dependencies);
  if(![d.reason,d.remaining,d.next].every(v=>typeof v==='string')||(d.code!==''&&!valid(decisions,d.code)))
    throw Error('编辑决定须为 R0 至 R4 或留空。');
  const waiting=[...(a.contest?.waiting||[])],issues=[];
  if(!filled(s.paper)||!filled(s.version))waiting.push('补稿件代号与原稿版本');
  for(const [item,rows] of Object.entries(a.evidence)){
    if(/^[A-F]/.test(item)&&rows.some(r=>r.state==='issue'))issues.push(item);
  }
  if(!Array.isArray(e.notes||[]))throw Error('内部流程备注应为数组。');
  for(const note of e.notes||[]){
    if(!note||!valid(states,note.state)||!filled(note.evidence))throw Error('内部流程备注需给出状态和依据。');
    if(note.state==='pending')waiting.push('有内部流程事项待核实');
  }
  if(e.judge!==undefined){
    const j=e.judge;
    if(!j||!filled(j.id)||typeof j.independent!=='boolean'||!['yes','partial','no','unknown'].includes(j.blind)||
       !['clear','conflict','unknown'].includes(j.conflict))throw Error('请核对评委代号、独立性、匿名与利益冲突声明。');
    if(j.conflict!=='clear')waiting.push('评委利益冲突待处理');
    if(!j.independent)waiting.push('未确认独立提交');
    if(j.blind==='unknown')waiting.push('尚未记录盲评范围');
    if(!require('./evidence.js').scope(s))waiting.push('补本版正文、附件、代码与数据核查范围');
    const missing=[...a.result.rows,...(a.dual?.rows||[])].filter(row=>row.points!==null&&!a.evidence[row.id]?.length);
    if(missing.length)waiting.push('已评分项需补原文依据 '+missing.map(r=>r.id).join('、'));
  }
  if(s.partial||s.internal)waiting.push('评阅范围不完整');
  if(a.blocked.length)waiting.push('关键项未解决 '+a.blocked.join('、'));
  if(['partial','review'].includes(a.result.status)||['partial','review'].includes(a.dual?.status))
    waiting.push('评分或复核尚未完成');
  if(!a.result.vetoed){
    if(!d.code||!filled(d.reason))waiting.push('补编辑建议及证据');
    if(!filled(d.remaining))waiting.push('说明能保留的结论或为何不能保留');
    if(d.code&&d.code!=='R0'&&!filled(d.next))waiting.push('补最少修复动作、重评条件或不可修复的依据');
    if(d.code==='R0'&&issues.length)waiting.push('已确认的问题尚未处理，请复核接受建议');
    if(d.code==='R0'&&a.result.status==='revise')waiting.push('质量判定要求修订');
    if(['R0','R1'].includes(d.code)&&a.result.status==='major')waiting.push('质量判定要求大修');
    if(d.code==='R4'&&!filled(d.irreparable))
      waiting.push('请在 decision.irreparable 写明核心主张为何失效及为何无独立支撑');
  }
  // A verified veto takes priority. Incomplete editorial notes stay visible.
  const code=a.result.vetoed?'R4':waiting.length?null:d.code;
  return {code,proposal:d.code||null,label:code?decisions[code]:'待复核',waiting,issues,graph,
    reason:a.result.vetoed?a.result.verdict+'。'+a.result.evidence.impact:d.reason,
    remaining:a.result.vetoed?a.result.evidence.remaining:d.remaining,
    next:a.result.vetoed?'本版否决。重评须先核实否决依据是否已消除。':d.next,
    diagnostic:!code||['R2','R3','R4'].includes(code)||a.result.status!=='graded'};
}
function render(s,a){
  const e=s.editorial,r=a.editorial;
  const lines=['','## 修订建议','',
    '编辑判定　'+(r.code?r.code+' ':'')+r.label+(r.diagnostic?'　已有分数只供诊断':'')];
  if(e.judge){
    const j=e.judge;
    lines.push('','评委代号　'+j.id+'　独立提交　'+(j.independent?'已确认':'未确认')+
      '　匿名范围　'+({yes:'全盲',partial:'部分',no:'未匿名',unknown:'未知'})[j.blind]+
      '　利益冲突　'+({clear:'已确认无冲突',conflict:'存在冲突',unknown:'待确认'})[j.conflict]);
  }
  if(!r.code&&r.proposal)lines.push('','待核建议　'+r.proposal+' '+decisions[r.proposal]);
  if(a.result.vetoed&&r.proposal&&r.proposal!=='R4')lines.push('','原拟 '+r.proposal+' 已失效，以核实后的否决依据为准。');
  if(r.waiting.length)lines.push('','待办　'+r.waiting.join('、'));
  lines.push('','判据　'+(r.reason||'待补'),'','可保留的结论　'+(r.remaining||'待核实'),'','修复或重评条件　'+(r.next||'无'),'');
  if(!a.result.vetoed&&filled(e.decision.irreparable))lines.push('不可修复的依据　'+e.decision.irreparable,'');
  for(const row of e.notes||[])lines.push('仅内部 · '+states[row.state]+'　'+row.evidence,'');
  return lines;
}
function renderGraph(s,a){
  const lines=[],e=s.editorial,r=a.editorial;
  if(e.dependencies.length){
    lines.push('','### 证据依赖关系','');
    for(const x of e.dependencies)lines.push('- '+x.result+' ← '+x.uses.join('、'));
    for(const cycle of r.graph.cycles)lines.push('- 依赖闭环　'+cycle.join(' ← ')+'。核对 D1 / D3 及 V2，区分名称重复、迭代模型和验证循环。');
    for(const x of r.graph.shared)lines.push('- '+x.a+' 与 '+x.b+' 共用 '+x.common.join('、'));
    lines.push('','重合项只用于核查共同偏差，未发现重合也不能证明相互独立。');
  }
  return lines;
}
module.exports={states,decisions,priorities,create,priority,privateNote,upgrade,collect,cell,dependencies,assess,render,renderGraph};
