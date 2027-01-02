'use strict';
// Descriptive only. Keep individual ballots, pairs and manuscript versions as different units.
const protocol=require('./protocol.js');
const ids=require('./taste.js').ids;
const str=x=>typeof x==='string'&&!!x.trim();
const key=(...xs)=>JSON.stringify(xs);
const avg=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
const round=x=>x===null?null:Math.round(x*10000)/10000;
function stats(values){
  const a=values.filter(Number.isFinite).sort((x,y)=>x-y);
  if(!a.length)return {n:0};
  const q=p=>{
    const i=p*(a.length-1),lo=Math.floor(i);
    return a[lo]+(i-lo)*(a[Math.ceil(i)]-a[lo]);
  };
  const mean=avg(a);
  return {n:a.length,min:a[0],p10:round(q(.1)),p25:round(q(.25)),median:round(q(.5)),p75:round(q(.75)),
    p90:round(q(.9)),max:a.at(-1),mean:round(mean),sd:round(Math.sqrt(avg(a.map(x=>(x-mean)**2)))),
    iqr:round(q(.75)-q(.25)),distinct:new Set(a).size};
}
function roster(manifest){
  const out=new Map();
  if(!manifest)return out;
  if(!['site','sample'].includes(manifest.scope)||!str(manifest.source)||!str(manifest.asOf)||
    !Number.isSafeInteger(manifest.expectedEntries)||manifest.expectedEntries<1||!Array.isArray(manifest.entries))
    throw Error('校准清单需注明范围、来源、日期、应有稿件版本数与 entries。');
  for(const r of manifest.entries){
    if(!r||![r.paper,r.version,r.rules].every(str)||!protocol.roles.includes(r.role)||!protocol.tracks.includes(r.track)||
       r.role==='competitor'&&!str(r.team))throw Error('对照清单需逐稿标明匿名队号、版本、赛道、资格与冻结规则。');
    const k=key(r.paper,r.version,r.track,r.rules);
    if(out.has(k))throw Error('校准清单稿件版本重复。');
    out.set(k,r);
  }
  return out;
}
function describe(g){
  const {track,rules,works,all,teams}=g;
  const pairs=works.flatMap(w=>w.pairs),votes=works.flatMap(w=>w.votes);
  const dist={},within={};
  for(const k of ['Q','T','S']){
    dist[k]={ballots:stats(votes.map(b=>b[k])),
      versions:stats(works.map(w=>avg(w.votes.map(b=>b[k]).filter(Number.isFinite))))};
    within[k]=stats(pairs.map(p=>p[k.toLowerCase()+'Gap']));
  }
  const dimensions=Object.fromEntries(ids.map((id,i)=>[id,{
    ballots:stats(votes.map(b=>Number(b.taste[i]))),pairGap:stats(pairs.map(p=>p.tasteGaps[i].gap))}]));
  const two=works.filter(w=>w.pairs.length),high=all.filter(b=>b.Q>=80);
  const pairedT=two.map(w=>avg(w.votes.map(b=>b.T).filter(Number.isFinite)));
  const range=stats(pairedT),perPaperGap=stats(two.map(w=>avg(w.pairs.map(p=>p.tGap).filter(Number.isFinite))));
  const scores=votes.filter(b=>Number.isFinite(b.S));
  const slopes=votes.filter(b=>Number.isFinite(b.Q)&&b.Q>0&&Number.isFinite(b.T)&&b.cap===null);
  return {track,rules,teams:teams.size,versions:works.length,pairedVersions:two.length,
    submittedVotes:all.length,comparableVotes:votes.length,unreleased:all.filter(b=>b.S===null).length,
    distribution:dist,pairs:pairs.length,pairGap:within,dimensions,
    tSpread:{pairedVersionMeans:range,meanGapPerVersion:perPaperGap,
      medianGapOverIqr:range.iqr>0&&perPaperGap.n?round(perPaperGap.median/range.iqr):null,
      gapOver15:pairs.filter(p=>p.tGap>15).length},
    validity:{rawQ80Plus:high.length,needsMajorOrReject:high.filter(b=>['R2','R3','R4'].includes(b.R)).length,
      pending:high.filter(b=>b.pending).length,weakCore:high.filter(b=>b.levels.slice(2,11).some(x=>Number(x)<3)).length},
    marginalQToT:stats(slopes.map(b=>(100+b.T)/b.Q)),
    diagnosticOnly:[60,70,80,90].map(cut=>({cut,comparable:scores.length,
      qAtLeast:scores.filter(b=>b.Q>=cut).length,sAtLeast:scores.filter(b=>b.S>=cut).length}))};
}
function calibrate(ballots,manifest,validate,compare,schema){
  if(!Array.isArray(ballots)||!ballots.length)throw Error('校准需提供原始匿名票。');
  const rosterMap=roster(manifest),groups=new Map(),pool=new Map(),found=new Set();
  let filtered=0,legacy=0,mismatch=0;
  for(const b of ballots){
    validate(b);
    const old=b.schema!==schema;
    const track=old?'legacy':b.track,rules=old?b.schema:b.rules;
    const k=key(b.paper,b.version,track,rules),r=rosterMap.get(k);
    if(old)legacy++;
    if(manifest&&(!r||!old&&r.role!==b.role))mismatch++;
    if(manifest&&!r||r&&r.role!=='competitor'||!old&&b.role!=='competitor'){filtered++;continue}
    if(r)found.add(k);
    if(!groups.has(k))groups.set(k,{track,rules,team:r?.team,ballots:[]});
    groups.get(k).ballots.push(b);
  }
  const reports=[],coreDisagreements={};
  for(const g of groups.values()){
    const rep=compare(g.ballots);reports.push(rep);
    for(const p of rep.pairs)for(const c of p.core)coreDisagreements[c.item]=(coreDisagreements[c.item]||0)+1;
    const k=key(g.track,g.rules);
    if(!pool.has(k))pool.set(k,{track:g.track,rules:g.rules,works:[],all:[],teams:new Set()});
    const dest=pool.get(k);
    dest.all.push(...g.ballots);
    if(g.team)dest.teams.add(g.team);
    const votes=g.ballots.filter(b=>rep.eligibleJudges.includes(b.judge)&&b.blind==='yes'&&!b.pending&&
      Number.isFinite(b.Q)&&Number.isFinite(b.T));
    const accepted=new Set(votes.map(b=>b.judge));
    dest.works.push({votes,pairs:rep.pairs.filter(p=>p.judges.every(id=>accepted.has(id)))});
  }
  const strata=[...pool.values()].map(describe);
  const expected=[...rosterMap.values()].filter(r=>r.role==='competitor').length;
  const warnings=[];
  if(manifest?.scope!=='site')warnings.push('缺全站抽取范围，只能作样本诊断');
  if(mismatch)warnings.push('存在清单外的票或票据与清单资格不符，需核实范围');
  if(reports.some(r=>r.sourceRisks.length||r.excluded.length))warnings.push('存在同源风险或不合格票，先核实来源、回避和独立性');
  if(manifest&&(manifest.expectedEntries!==rosterMap.size||found.size!==expected))warnings.push('应有清单或参赛稿件版本未覆盖齐全');
  if([...rosterMap.values()].some(r=>r.role==='unknown'))warnings.push('清单中存在未核实资格');
  if(legacy)warnings.push('旧票缺赛道、来源或独立性审查，不得用于改线');
  if(!strata.length||strata.some(g=>g.teams<2))warnings.push('部分分组缺跨队对照');
  if(strata.some(g=>g.versions!==g.pairedVersions))warnings.push('部分稿件缺可比独立双票');
  return {mode:'赛前校准',papers:reports.length,scope:manifest?.scope??'unverified',source:manifest?.source??null,
    asOf:manifest?.asOf??null,expectedCompetitorVersions:manifest?expected:null,matched:found.size,filtered,legacy,mismatch,
    coverageChecksPassed:!warnings.length,warnings,coreDisagreements,strata,reports,
    note:'仅作描述统计，不自动改权重、分数、等级或名次。清单真实性及全站完整性须由组织方核实。'};
}
module.exports={calibrate,stats};
