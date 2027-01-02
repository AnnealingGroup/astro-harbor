'use strict';
// Compare separately completed, de-identified reports. Never average away disagreement.
const score=require('./score.js');
const taste=require('./taste.js');
const {createHash}=require('node:crypto');
const publication=require('./publication.js');
const schema='astro-ballot-4';
const protocol=require('./protocol.js');
const {family}=protocol;
const present=v=>typeof v==='string'&&v.trim().length>0;
function ballot(s,a){
  if(['queued','reviewing','failed'].includes(a.publication.state))throw Error('排队、评审中或失败的记录不能出具评委票。');
  if(a.screening?.state!=='pass'||a.publication.state==='desk_reject')throw Error('初筛未通过，不能出具评委票。');
  const j=s.editorial?.judge;
  if(!j||!a.editorial||!a.dual||!present(s.paper)||!present(s.version))
    throw Error('评委票需要稿件代号、明确版本、匿名评委代号和双评记录。');
  const c=a.contest;
  return {schema,screening:'pass',paper:s.paper.trim(),version:(s.revision.trim()||s.version.trim()),judge:j.id.trim(),
    track:c?.track??null,rules:present(c?.rules)?c.rules.trim():null,role:c?.role??'unknown',
    kind:j.kind??'unknown',family:j.kind==='model'?family(j.family):null,
    authorRelation:j.kind==='model'?j.authorRelation??'unknown':null,
    verified:!!c&&!c.quarantine&&!c.waiting.length,
    independent:j.independent,blind:j.blind,conflict:j.conflict,partial:s.partial,internal:s.internal,
    levels:a.result.rows.map(r=>r.level??'U'),taste:a.dual.rows.map(r=>r.points??'U'),
    Q:a.result.total,T:a.dual.T,S:a.editorial.diagnostic?null:a.dual.S,cap:a.dual.cap,
    veto:a.result.vetoed?a.result.evidence.code:null,R:a.editorial.code,pending:!!a.editorial.waiting.length};
}
function validate(b){
  if(!b||![schema,'astro-ballot-3','astro-ballot-2','astro-ballot-1'].includes(b.schema)||![b.paper,b.version,b.judge].every(x=>present(x)&&x===x.trim())||
    ![b.independent,b.partial,b.internal,b.pending].every(x=>typeof x==='boolean')||
    !['clear','unknown','conflict'].includes(b.conflict)||!['yes','partial','no','unknown'].includes(b.blind)||
    ![null,'R0','R1','R2','R3','R4'].includes(b.R)||![null,'V1','V2','V3','V4','V5'].includes(b.veto)||
    ![null,59].includes(b.cap)||!Array.isArray(b.taste)||b.veto&&(b.R!=='R4'||b.S!==null))
    throw Error('需要有效的匿名评委票，请用 quality.js report --ballot 生成。');
  if(b.schema===schema&&(b.screening!=='pass'||!protocol.roles.includes(b.role)||![...protocol.tracks,null].includes(b.track)||
     !['model','human','unknown'].includes(b.kind)||typeof b.verified!=='boolean'||
     (b.verified&&(!present(b.rules)||!b.track||b.kind==='unknown'||b.role==='unknown'))||
     (b.kind!=='model'&&(b.authorRelation!==null||b.family!==null))||
     (!b.verified&&!b.pending)||b.track==='task'&&b.cap!==null||
     (b.kind==='model'&&b.verified&&(!family(b.family)||!['distinct','shared','unknown'].includes(b.authorRelation)))))
    throw Error('比赛票缺少核验、赛道或评委来源记录，请从本版重新出票。');
  const q=score(b.levels,{partial:b.partial});
  const d=taste.combine(q,b.taste,{partial:b.partial,internal:b.internal,review:{state:b.cap===59?'confirmed':'none'}});
  if(b.Q!==q.total||b.T!==d.T||(b.S!==null&&d.S!==b.S)||
     (!b.pending&&!b.veto&&(!b.R||b.internal||b.partial))||
     (b.S!==null)!==(!b.pending&&q.status==='graded'&&['R0','R1'].includes(b.R))||
     (b.R==='R0'&&q.status!=='graded')||(b.R==='R1'&&q.status==='major'))
    throw Error('评委票分数或决定与明细不符，请从原始记录重新导出。');
  return q.rows;
}
function compare(ballots,{boundary=false,outside=false,cutoff,margin,decision}={}){
  if(!Array.isArray(ballots)||!ballots.length)throw Error('至少提供一份匿名评委票。');
  if(typeof boundary!=='boolean'||typeof outside!=='boolean'||outside&&(boundary||cutoff!==undefined))
    throw Error('获奖边界标记互斥。');
  if(cutoff!==undefined||margin!==undefined){
    if(![cutoff,margin].every(x=>Number.isFinite(x)&&x>=0&&x<=100))
      throw Error('请同时给出获奖线 --cutoff 和复核范围 --margin，均在 0–100 内。');
  }
  const {paper,version}=ballots[0],seen=new Set(),usable=[],excluded=[],actions=new Set(),pairs=[];
  const models=new Map(),sourceRisks=new Set(),boundaryScores=[];
  const rowsByBallot=ballots.map(validate);
  // Do not select a representative by file order. Preserve every possible boundary signal.
  for(const b of ballots){
    if(b.schema!==schema||b.role!=='competitor'||!b.verified||!b.independent||
      b.conflict!=='clear'||b.partial||b.internal||b.blind!=='yes')continue;
    if(Number.isFinite(b.S))boundaryScores.push(b.S);
    if(b.kind==='model'){
      const origin=family(b.family);
      models.set(origin,(models.get(origin)||0)+1);
      if(b.authorRelation!=='distinct')sourceRisks.add(b.judge);
    }
  }
  const current=ballots.find(b=>b?.schema===schema);
  const track=current?.track??null,rules=current?.rules??null;
  for(const [index,b] of ballots.entries()){
    const rows=rowsByBallot[index];
    if(b.paper!==paper||b.version!==version)throw Error('只能比较同一稿件同一版本的评委票。');
    if(seen.has(b.judge.toLowerCase()))throw Error('评委代号重复 '+b.judge);
    seen.add(b.judge.toLowerCase());
    const reasons=[];
    if(b.schema===schema){
      if(b.track!==track||b.rules!==rules)throw Error('赛道或冻结规则不同，不可合并比较。');
      if(b.role!=='competitor')reasons.push('组织方、测试或资格未核实的记录不得参赛');
      if(!b.verified)reasons.push('本版取证或评委来源未核实');
      if(b.kind==='model'&&models.get(family(b.family))>1)
        reasons.push('同一模型族重复运行，整组暂缓。按赛前规则核定代表票或独立补评');
    }
    if(b.conflict!=='clear')reasons.push('回避或核实利益冲突');
    if(!b.independent)reasons.push('未确认独立评分');
    if(b.internal||b.partial)reasons.push('非全文独立外查');
    if(reasons.length){
      excluded.push({judge:b.judge,reasons});actions.add('处理不适用票并安排独立补评');continue;
    }
    usable.push({b,rows});
    if(b.schema!==schema)actions.add('旧版票只供对照，正式结算前请补联合核验并重新导出');
    if(b.blind!=='yes')actions.add('核查匿名范围与身份偏差');
    if(b.pending||!b.R)actions.add('先核清单票待办，不作最终排名');
    if(b.S===null&&!b.pending)actions.add('先处理修订或否决意见，不按诊断分排名');
    if(b.veto)actions.add('核实否决依据并保留原始意见');
  }
  if(usable.length<2)actions.add('独立有效评委不足两人，补评');
  for(let i=0;i<usable.length;i++)for(let k=i+1;k<usable.length;k++){
    const {b:a,rows}=usable[i],{b,rows:other}=usable[k];
    const diff=key=>a[key]===null||b[key]===null?null:Math.abs(Math.round(a[key]*10)-Math.round(b[key]*10))/10;
    const qGap=diff('Q'),tGap=diff('T'),core=[],flags=[];
    const flag=x=>{flags.push(x);actions.add(x)};
    if(qGap===null||tGap===null)flag('总分覆盖不全，核对可比范围');
    if(qGap>10)flag('Q 差超过 10 分，重新核对科学证据');
    if(tGap>15)flag('T 差超过 15 分，重查赛道贡献和实证基线');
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
    const tasteGaps=taste.ids.map((id,n)=>({id,gap:[a.taste[n],b.taste[n]].some(x=>String(x).toUpperCase()==='U')?
      null:Math.abs(a.taste[n]-b.taste[n])}));
    pairs.push({judges:[a.judge,b.judge],qGap,tGap,sGap:diff('S'),tasteGaps,core,flags});
  }
  if(cutoff!==undefined&&boundaryScores.length){
    const line=Math.round(cutoff*1e6),radius=Math.round(margin*1e6);
    if(Math.round(Math.min(...boundaryScores)*1e6)<=line+radius&&
       Math.round(Math.max(...boundaryScores)*1e6)>=line-radius)boundary=true;
  }
  const boundaryKnown=boundary||outside||cutoff!==undefined;
  if(boundary)actions.add('获奖线附近或跨线，需独立人类领域专家终审');
  if(sourceRisks.size)actions.add('作者与模型评委同源或来源未知，需独立人类领域专家终审');
  const expertRequired=boundary||sourceRisks.size>0;
  const panelId=createHash('sha256').update(JSON.stringify({ballots,boundary,outside,cutoff,margin})).digest('hex');
  let published=publication.summary(actions.size?'review':'provisional');
  if(decision!==undefined){
    if(!boundaryKnown||outside&&!present(decision?.boundaryReason))
      throw Error('结算前须明确获奖边界，口径外稿件用 --outside 并记录 boundaryReason。');
    if(usable.length<2||excluded.length||usable.some(({b})=>b.schema!==schema||b.pending||b.blind!=='yes'||b.veto||b.S===null))
      throw Error('仍有缺票、旧票、回避、匿名、修订、否决或待核事项，不能结算。');
    if(!decision||decision.paper!==paper||decision.version!==version||decision.panelId!==panelId||
      ![decision.adopt,decision.decidedBy,decision.at,decision.reason].every(present)||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(decision.at)||
      !Number.isFinite(Date.parse(decision.at)))throw Error('裁决必须对应本次稿号、版本及票据摘要，记录采信票、裁决人、带时区的时间和理由。');
    if(actions.size&&(!present(decision.review)||seen.has(decision.decidedBy.trim().toLowerCase())))
      throw Error('分歧或获奖线复审须有独立复核人及复核依据。');
    if(expertRequired){
      const h=decision.expert;
      if(!h||h.kind!=='human'||h.independent!==true||h.conflict!=='clear'||h.id!==decision.decidedBy||
        ![h.specialty,h.evidence,h.record].every(present)||seen.has(h.id.trim().toLowerCase()))
        throw Error('缺独立人类领域专家终审，需专业方向、回避声明、证据与可查的签核记录。');
    }
    const chosen=usable.find(({b})=>b.judge===decision.adopt)?.b;
    if(!chosen)throw Error('裁决指定的评委票不存在。');
    published=publication.summary('settled',{S:chosen.S,qualityBand:score(chosen.levels).band,track});
  }
  return {paper,version,panelId,track,rules,boundary,boundaryKnown,expertRequired,sourceRisks:[...sourceRisks],
    eligibleJudges:usable.map(({b})=>b.judge),excluded,pairs,
    actions:decision?[]:[...actions],...(decision?{decision,reviewedActions:[...actions]}:{}),
    publication:published,status:published.label};
}
function calibrate(ballots,cohort){
  return require('./calibration.js').calibrate(ballots,cohort,validate,compare,schema);
}
module.exports={ballot,compare,calibrate};
if(require.main===module){
  try{
    const fs=require('node:fs'),opts={},files=[];
    let trial=false,out,cohort;
    const help='node scripts/panel.js 甲.json 乙.json [--boundary | --outside | --cutoff=80 --margin=1] [--calibrate [--cohort=清单.json] | --decision=裁决.json] [--public] [--out=panel.json]';
    let showPublic=false;
    for(const x of process.argv.slice(2)){
      if(x==='--help'){console.log(help);process.exit(0)}
      else if(x==='--boundary')opts.boundary=true;
      else if(x==='--outside')opts.outside=true;
      else if(x.startsWith('--cohort='))cohort=JSON.parse(fs.readFileSync(x.slice(9),'utf8').replace(/^\uFEFF/,''));
      else if(x==='--calibrate')trial=true;
      else if(x==='--public')showPublic=true;
      else if(x.startsWith('--decision='))opts.decision=JSON.parse(fs.readFileSync(x.slice(11),'utf8').replace(/^\uFEFF/,''));
      else if(x.startsWith('--out='))out=x.slice(6);
      else if(/^--(cutoff|margin)=\d+(?:\.\d+)?$/.test(x)){
        const [k,v]=x.slice(2).split('=');opts[k]=Number(v);
      }else if(x.startsWith('--'))throw Error('未知参数 '+x);
      else files.push(x);
    }
    if(!files.length||trial&&(Object.keys(opts).length||showPublic)||!trial&&cohort!==undefined)throw Error(help);
    const inputs=files.map(f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''))).flat();
    const report=trial?calibrate(inputs,cohort):compare(inputs,opts);
    const str=JSON.stringify(showPublic?report.publication:report,null,2);
    if(out)fs.writeFileSync(out,str+'\n',{flag:'wx'});else console.log(str);
  }catch(e){console.error(e.message);process.exitCode=1}
}
