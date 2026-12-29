'use strict';
// Compare separately completed, de-identified reports. Never average away disagreement.
const score=require('./score.js');
const taste=require('./taste.js');
const schema='astro-ballot-1';
const present=v=>typeof v==='string'&&v.trim().length>0;
function ballot(s,a){
  const j=s.editorial?.judge;
  if(!j||!a.editorial||!a.dual||!present(s.paper)||!present(s.version))
    throw Error('评委票需要稿件代号、明确版本、匿名评委代号和双评记录。');
  return {schema,paper:s.paper.trim(),version:(s.revision.trim()||s.version.trim()),judge:j.id.trim(),
    independent:j.independent,blind:j.blind,conflict:j.conflict,partial:s.partial,internal:s.internal,
    levels:a.result.rows.map(r=>r.level??'U'),taste:a.dual.rows.map(r=>r.points??'U'),
    Q:a.result.total,T:a.dual.T,S:a.editorial.diagnostic?null:a.dual.S,cap:a.dual.cap,
    veto:a.result.vetoed?a.result.evidence.code:null,R:a.editorial.code,pending:!!a.editorial.waiting.length};
}
function validate(b){
  if(!b||b.schema!==schema||![b.paper,b.version,b.judge].every(x=>present(x)&&x===x.trim())||
    ![b.independent,b.partial,b.internal,b.pending].every(x=>typeof x==='boolean')||
    !['clear','unknown','conflict'].includes(b.conflict)||!['yes','partial','no','unknown'].includes(b.blind)||
    ![null,'R0','R1','R2','R3','R4'].includes(b.R)||![null,'V1','V2','V3','V4','V5'].includes(b.veto)||
    ![null,59].includes(b.cap)||!Array.isArray(b.taste)||b.veto&&(b.R!=='R4'||b.S!==null))
    throw Error('需要有效的匿名评委票，请用 quality.js report --ballot 生成。');
  const q=score(b.levels,{partial:b.partial});
  const d=taste.combine(q,b.taste,{partial:b.partial,internal:b.internal,review:{state:b.cap===59?'confirmed':'none'}});
  if(b.Q!==q.total||b.T!==d.T||(b.S!==null&&d.S!==b.S)||
     (!b.pending&&!b.veto&&(!b.R||b.internal||b.partial))||
     (b.S!==null)!==(!b.pending&&q.status==='graded'&&['R0','R1'].includes(b.R))||
     (b.R==='R0'&&q.status!=='graded')||(b.R==='R1'&&q.status==='major'))
    throw Error('评委票分数或决定与明细不符，请从原始记录重新导出。');
  return q.rows;
}
function compare(ballots,{boundary=false,cutoff,margin}={}){
  if(!Array.isArray(ballots)||!ballots.length)throw Error('至少提供一份匿名评委票。');
  if(cutoff!==undefined||margin!==undefined){
    if(![cutoff,margin].every(x=>Number.isFinite(x)&&x>=0&&x<=100))
      throw Error('请同时给出获奖线 --cutoff 和复核范围 --margin，均在 0–100 内。');
  }
  const {paper,version}=ballots[0],seen=new Set(),usable=[],excluded=[],actions=new Set(),pairs=[];
  for(const b of ballots){
    const rows=validate(b);
    if(b.paper!==paper||b.version!==version)throw Error('只能比较同一稿件同一版本的评委票。');
    if(seen.has(b.judge))throw Error('评委代号重复 '+b.judge);
    seen.add(b.judge);
    const reasons=[];
    if(b.conflict!=='clear')reasons.push('回避或核实利益冲突');
    if(!b.independent)reasons.push('未确认独立评分');
    if(b.internal||b.partial)reasons.push('非全文独立外查');
    if(reasons.length){
      excluded.push({judge:b.judge,reasons});actions.add('处理不适用票并安排独立补评');continue;
    }
    usable.push({b,rows});
    if(b.blind!=='yes')actions.add('核查匿名范围与身份偏差');
    if(b.pending||!b.R)actions.add('先核清单票待办，不作最终排名');
    if(b.S===null&&!b.pending)actions.add('先处理修订或否决意见，不按诊断分排名');
    if(b.veto)actions.add('核实否决依据并保留原始意见');
    if(cutoff!==undefined&&b.S!==null&&
      Math.abs(Math.round(b.S*1e6)-Math.round(cutoff*1e6))<=Math.round(margin*1e6))boundary=true;
  }
  if(usable.length<2)actions.add('独立有效评委不足两人，补评');
  for(let i=0;i<usable.length;i++)for(let k=i+1;k<usable.length;k++){
    const {b:a,rows}=usable[i],{b,rows:other}=usable[k];
    const diff=key=>a[key]===null||b[key]===null?null:Math.abs(Math.round(a[key]*10)-Math.round(b[key]*10))/10;
    const qGap=diff('Q'),tGap=diff('T'),core=[],flags=[];
    const flag=x=>{flags.push(x);actions.add(x)};
    if(qGap===null||tGap===null)flag('总分覆盖不全，核对可比范围');
    if(qGap>10)flag('Q 差超过 10 分，重新核对科学证据');
    if(tGap>15)flag('T 差超过 15 分，重查科学贡献和文献基线');
    rows.forEach((r,n)=>{
      const y=other[n].level;
      if(/^[BCDE]/.test(r.id)&&r.level!==null&&y!==null&&Math.abs(r.level-y)>=2)
        core.push({item:r.id,first:r.level,second:y});
    });
    if(core.length)flag('核心项相差至少两级，双方须列原文依据');
    if(Boolean(a.veto)!==Boolean(b.veto))flag('否决意见分歧，必须专项裁决');
    else if(a.veto!==b.veto)flag('核对不同的否决依据');
    if(a.R!==b.R)flag('核对修订建议及结论可保留范围');
    if(a.cap!==b.cap)flag('核对科学价值复核条件');
    pairs.push({judges:[a.judge,b.judge],qGap,tGap,core,flags});
  }
  if(boundary)actions.add('获奖线附近，需独立复审并记录裁决');
  return {paper,version,boundary,eligible:usable.map(({b})=>b.judge),excluded,pairs,
    actions:[...actions],status:actions.size?'需复核':'未触发本轮分歧条件，不代表自动获奖或通过'};
}
function calibrate(ballots){
  const groups=new Map();
  for(const b of ballots){
    validate(b);
    const key=JSON.stringify([b.paper,b.version]);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(b);
  }
  const reports=[...groups.values()].map(g=>compare(g));
  const tally={};
  for(const p of reports.flatMap(r=>r.pairs))
    for(const c of p.core)tally[c.item]=(tally[c.item]||0)+1;
  return {mode:'赛前校准',papers:reports.length,coreDisagreements:tally,reports,
    note:'逐项对照锚点和原文，统一口径后重新独立试评。不得按评委均值自动调分。'};
}
module.exports={ballot,compare,calibrate};
if(require.main===module){
  try{
    const fs=require('node:fs'),opts={},files=[];
    let trial=false,out;
    const help='node scripts/panel.js 甲.json 乙.json [--boundary | --cutoff=80 --margin=1] [--calibrate] [--out=panel.json]';
    for(const x of process.argv.slice(2)){
      if(x==='--help'){console.log(help);process.exit(0)}
      else if(x==='--boundary')opts.boundary=true;
      else if(x==='--calibrate')trial=true;
      else if(x.startsWith('--out='))out=x.slice(6);
      else if(/^--(cutoff|margin)=\d+(?:\.\d+)?$/.test(x)){
        const [k,v]=x.slice(2).split('=');opts[k]=Number(v);
      }else if(x.startsWith('--'))throw Error('未知参数 '+x);
      else files.push(x);
    }
    if(!files.length||trial&&Object.keys(opts).length)throw Error(help);
    const inputs=files.map(f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,'')));
    const str=JSON.stringify(trial?calibrate(inputs):compare(inputs,opts),null,2);
    if(out)fs.writeFileSync(out,str+'\n',{flag:'wx'});else console.log(str);
  }catch(e){console.error(e.message);process.exitCode=1}
}
