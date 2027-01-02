'use strict';

// T scores are points, not Q's integer levels. Keep the scientific verdict independent.
const maxima=[25,20,20,20,15];
const ids=maxima.map((_,i)=>'T'+(i+1));
const question='请指出最强的可比研究及其主要限制。若移除本文最复杂的新增分析，哪项物理判断、可排除的解释、约束精度或观测能力会改变？请给出同口径的前后数值、误差和图表位置，或说明独立验证的价值。';

function parse(value){
  const list=typeof value==='string'?value.split(',').map(x=>x.trim()):value;
  if(!Array.isArray(list)||list.length!==5)throw Error('T1 至 T5 依次输入 5 个原始分数，未知填 U。');
  return Array.from(list,(v,i)=>{
    if(v==='U'||v==='u')return 'U';
    if(!['number','string'].includes(typeof v)||!/^(0|[1-9]\d?)$/.test(String(v))||Number(v)>maxima[i])
      throw Error(ids[i]+' 应为 0–'+maxima[i]+' 的整数或 U。');
    return Number(v);
  });
}

function startReview(s,add){
  if(s.significance)throw Error('已有科学价值复核记录。');
  if(!s.taste)s.taste=Array(5).fill('U');
  const c=add();
  c.item='T4';c.question=question;
  s.significance={id:c.id,baseline:'',checks:[null,null,null]};
  return c;
}

function checkReview(s,complete){
  if(s.significance===undefined)return {state:'none'};
  const r=s.significance;
  if(!r||typeof r.baseline!=='string'||!Array.isArray(r.checks)||r.checks.length!==3||
    !Array.from(r.checks).every(x=>x===null||typeof x==='boolean'))throw Error('科学价值复核须逐项记录三个 true / false / null。');
  const c=s.comments.find(x=>x.id===r.id);
  if(!c||c.item!=='T4'||!c.material)throw Error('科学价值复核必须关联一条关键 T4 意见。');
  const pending={state:'pending',id:r.id};
  if(!complete.has(c.id)||!r.baseline.trim())return pending;
  if(r.checks.includes(false))return {state:'cleared',id:r.id};
  if(!r.checks.every(x=>x===true)||!['resolved','revised'].includes(c.state)||
    !s.paper.trim()||!s.version.trim()||s.internal||s.partial)return pending;
  return {state:'confirmed',id:r.id};
}

function combine(q,values,{partial=false,internal=false,pending=false,review={state:'none'}}={}){
  if(['desk_reject','screen_pending'].includes(q.status))return {Q:null,T:null,S:null,rawS:null,cap:null,rows:[],status:q.status,verdict:q.verdict};
  const pts=parse(values);
  const rows=pts.map((v,i)=>({id:ids[i],max:maxima[i],points:v==='U'?null:v}));
  const known=rows.filter(r=>r.points!==null);
  const covered=known.reduce((s,r)=>s+r.max,0);
  const points=covered?known.reduce((s,r)=>s+r.points,0):null;
  const T=covered===100&&!partial?points:null;
  const result={Q:q.total,T,S:null,rawS:null,cap:null,qualityVerdict:q.verdict,
    review,rows,covered,points,status:'partial',verdict:'材料不足，暂不计算综合推荐分'};
  if(q.status==='veto')return {...result,status:'veto',verdict:q.verdict+'，不予推荐'};
  if(pending||review.state==='pending'||q.status==='review')
    return {...result,status:'review',verdict:'待复核，暂不计算综合推荐分'};
  if(q.total===null||T===null)return result;
  // Use integer tenths for exact half-up rounding, including half-way cases.
  result.rawS=Math.round(Math.round(q.total*10)*(100+T)/200)/10;
  // Local slopes of the uncapped, unrounded formula. Not an empirical calibration.
  result.sensitivity={perQ:(100+T)/200,perT:q.total/200};
  result.cap=review.state==='confirmed'?59:null;
  result.S=Math.min(result.rawS,result.cap??100);
  result.status=q.status==='graded'?(internal?'internal':result.cap!==null?'limited':'scored'):q.status;
  result.verdict=q.status!=='graded'?q.verdict+'，综合分仅供诊断':internal?'文内暂评，非正式推荐分':
    result.cap!==null?'已复核科学增量有限，综合推荐分上限为 59 分':'双评分完成';
  return result;
}

module.exports={ids,maxima,parse,startReview,checkReview,combine};
