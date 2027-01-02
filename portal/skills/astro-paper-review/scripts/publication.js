'use strict';
// Only a recorded panel decision can produce a public score.
const labels={queued:'排队中',reviewing:'评审中',failed:'评测失败',desk_reject:'初筛退回，拒绝送审',provisional:'暂列',review:'待复核',settled:'已结算'};
function summary(state,final=null){
  if(!Object.hasOwn(labels,state)||(state==='settled')!==!!final)throw Error('发布状态或结算依据无效');
  return {state,label:labels[state],rankable:state==='settled',score:final?.S??null,grade:null,
    qualityBand:final?.qualityBand??null,track:final?.track??null,
    gradeStatus:final?'uncalibrated':null};
}
function individual(s,a){
  const phase=s.phase??'reviewing';
  if(!['queued','reviewing','failed','complete'].includes(phase))throw Error('phase 应为 queued、reviewing、failed 或 complete。');
  if(phase!=='complete')return summary(phase);
  const pending=s.partial||s.internal||s.hold||a.blocked.length||a.editorial?.diagnostic||a.contest&&a.contest.role!=='competitor'||
    a.result.status!=='graded'||!a.dual||a.dual.S===null||a.dual.diagnostic||s.editorial?.judge&&s.editorial.judge.blind!=='yes';
  return summary(pending?'review':'provisional');
}
function failure(s){
  if(s.phase!=='failed')return null;
  const f=s.failure||{};
  const value=k=>typeof f[k]==='string'&&f[k].trim()?f[k].trim():null;
  const result={stage:value('stage'),type:value('type'),log:value('log'),timingScope:value('timingScope')};
  for(const k of ['queueMs','nodeMs','wallMs']){
    if(f[k]!=null&&(!Number.isFinite(f[k])||f[k]<0))throw Error(k+' 需为非负毫秒数或 null');
    result[k]=f[k]??null;
  }
  return result;
}
function line(p){
  return p.label+'　综合分 S　'+(p.score??'—')+'　S 等级　'+(p.gradeStatus?'未校准':'—')+
    '　质量档 Q　'+(p.qualityBand??'—')+'　正式排名　'+(p.rankable?'可参加':'不参加');
}
module.exports={summary,individual,failure,line};
