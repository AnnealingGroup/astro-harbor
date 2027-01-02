'use strict';
// Editorial intake happens before either scale is parsed. A level is never evidence.
const present=x=>typeof x==='string'&&!!x.trim();
const core=/^[BC][12]$|^D[123]$|^E[12]$/;
const template=version=>({version,state:'unknown',basis:'',item:'',impact:'',next:''});
const pending=reason=>({state:'screen_pending',label:'初筛待核',reason});
const reject=(reason,details)=>({state:'desk_reject',label:'拒绝送审，本版退回',reason,...details});
function veto(options,overlapStatus){
  const matches=(options.matches||[]).map(overlapStatus);
  const duplicate=matches.find(m=>m.status==='veto');
  const code=duplicate?'V5':options.veto;
  if(!code)return matches.some(m=>m.status==='review')?pending('先核对正文重合、版本关系和排除范围'):null;
  if(!/^V[1-5]$/.test(code))throw Error('否决类别应为 V1 至 V5。');
  if(options.partial)return pending('片段不能据此拒绝全文送审。');
  if(duplicate)return reject('已核实核心正文高度重复',{code,source:'arXiv:'+duplicate.arxiv,
    impact:duplicate.detail,remaining:duplicate.exclusions,next:'核实版本、文本归属与排除范围后再作初筛。'});
  if(!options.verified||options.review||![options.source,options.impact,options.remaining].every(present)||
     code!=='V5'&&!core.test(options.item)||require('./sources.js').onlyReference(options.source,require('../references/quality-db.json')))
    return pending('核实否决依据、原文位置、对核心推断的影响和其余独立支持。');
  return reject('已核实本版否决条件',{code,item:options.item,source:options.source,
    impact:options.impact,remaining:options.remaining,next:'消除已核实的否决依据后，以新版本重新初筛。'});
}
function evaluate(s,settings,overlapStatus){
  const proof=require('./evidence.js'),c=s.contest,g=s.screening;
  const v=proof.version(s);
  if(['queued','failed'].includes(s.phase))return pending('排队或执行失败，未作科学判断。');
  const stop=veto(settings,overlapStatus);
  const required=!!(g||c||s.editorial||s.taste||settings.screenOnly||
    s.initial?.some?.(level=>String(level).toUpperCase()!=='U')||Object.keys(s.changes||{}).length);
  const blockers=[],unresolved=[];
  if(c){
    for(const [key,label] of [['selection','选择过程或事后选窗'],['coverage','区间覆盖或误差校准']]){
      const r=c[key];
      if(r?.state==='fail'){
        if(!['B2','D2','D3'].includes(r.item)||!present(r.evidence))unresolved.push(label+' 缺直接责任项或依据');
        else blockers.push({item:r.item,issueIndex:r.issueIndex,reason:label+' 的实质缺陷',basis:r.evidence,impact:r.impact,
          next:r.next||(key==='selection'?'重建完整选择过程，校正搜索范围或用独立样本验证，再提交核心结果。':
            '复核区间构造及误差传播，提供覆盖检验或等价依据及重算结果。')});
      }else if(!['pass','na'].includes(r?.state)||!present(r.evidence))unresolved.push('先核实'+label+'或注明不适用依据');
    }
  }
  if(g?.state==='reject'){
    if(!core.test(g.item)||![g.basis,g.impact,g.next].every(present))
      unresolved.push('补核心项编号、核查依据、阻断送审的影响和重审条件');
    else blockers.push({item:g.item,issueIndex:g.issueIndex,reason:'核心证据或方法存在阻断送审的缺陷',basis:g.basis,impact:g.impact,next:g.next});
  }
  if(required||stop){
    if(s.phase!==undefined&&!['reviewing','complete'].includes(s.phase))throw Error('初筛阶段无效。');
    if((g&&g.version!==v)||(c&&c.version!==v))return pending('初筛记录与本版不符，须按当前稿重新核验。');
    if(c&&(!['clear','isolated'].includes(c.integrity?.state)||!present(c.integrity.evidence)))
      return pending('稿件或附件的指令隔离尚未核清。');
    if(!proof.scope(s))return pending('先核对同版正文、附件、代码及数据的可查范围。');
  }
  if(stop?.state==='screen_pending')unresolved.push(stop.reason);
  if(blockers.length||stop?.state==='desk_reject'){
    if(s.partial||s.internal||settings.review)return pending('材料不全或决定性事实待核，暂不作退回决定。');
    if(stop?.state==='desk_reject'){
      if(stop.code==='V5')return stop;
      blockers.unshift({item:stop.item,issueIndex:g?.item===stop.item?g.issueIndex:undefined,reason:stop.reason,basis:stop.source,impact:stop.impact,next:stop.next,code:stop.code,remaining:stop.remaining});
    }
    const sources=require('./sources.js'),db=require('../references/quality-db.json');
    for(const b of blockers){
      const all=[s.evidence?.[b.item]].flat();
      const selected=b.issueIndex===undefined?all:Number.isSafeInteger(b.issueIndex)?[all[b.issueIndex]]:[];
      const rows=selected.filter(r=>r?.state==='issue'&&present(r.evidence));
      if(rows.length>1){
        unresolved.push(b.item+' 有多条问题，请用 issueIndex 定位阻断送审的那一项');continue;
      }
      if(sources.onlyReference(b.basis,db)||!rows.length){
        unresolved.push(b.item+' 缺针对本稿的 issue 和联合核验记录');continue;
      }
      for(const row of rows){
        if(sources.onlyReference(row.evidence,db))continue;
        const checked=proof.inspect(s,{check:row.check,question:[row.evidence,b.basis,b.impact].filter(present).join(' ')});
        if(checked.state!=='ready'){unresolved.push(b.item+' '+checked.reason);continue}
        return reject(b.reason,{item:b.item,code:b.code,source:row.check.anchor,evidence:row.evidence,basis:b.basis,
          impact:b.impact||row.check.gap,remaining:b.remaining,next:b.next});
      }
      unresolved.push(b.item+' 尚无足以拒绝送审的有效证据');
    }
  }
  for(const code of ['V1','V2','V3','V4','V5']){
    if([s.evidence?.[code]].flat().some(x=>x?.state==='issue'||x?.state==='pending'))
      unresolved.push(code+' 候选尚未核实，不能以候选记录直接拒审');
  }
  if(g?.state==='unknown'&&present(g.basis)){
    return {...pending(unresolved.length?[...new Set(unresolved)].join('。'):'核心事实尚待验证，暂不能决定是否送审。'),
      basis:g.basis,next:present(g.next)?g.next:'核实上述疑点及其对核心主张的影响。'};
  }
  if(required&&(!g||g.state!=='pass'||!present(g.basis)))unresolved.push('记录本版初筛结论和原文核验依据');
  if(unresolved.length)return pending([...new Set(unresolved)].join('。'));
  return {state:'pass',label:'未发现阻断送审的已核实硬伤',version:v,basis:g?.basis||null};
}
function stopResult(screen){
  return {status:screen.state,verdict:screen.label,total:null,band:null,rows:[],vetoed:!!screen.code,
    evidence:screen.code?screen:null,screening:screen};
}
function report(s,screen){
  const pub=require('./publication.js');
  const state=['queued','failed'].includes(s.phase)?s.phase:screen.state==='desk_reject'?'desk_reject':
    s.phase==='complete'?'review':'reviewing';
  return {screening:screen,original:null,result:stopResult(screen),dual:{Q:null,T:null,S:null,rawS:null,cap:null,rows:[]},
    editorial:{code:null,label:screen.label},final:null,delta:null,applied:[],authorIds:[],withheld:[],
    warnings:[screen.reason],blocked:[screen.item||'screening'],failure:pub.failure(s),publication:pub.summary(state)};
}
function render(s,a){
  const x=a.screening;
  const lines=['# '+x.label,'',s.paper+'　'+(s.revision||s.version),'','本次止于编辑初筛，未进入评分或评委投票。',''];
  for(const [label,k] of [['判定依据','reason'],['直接责任项','item'],['否决类别','code'],['原文或数据定位','source'],
    ['复核证据','evidence'],[x.state==='screen_pending'?'待核依据':'初筛依据','basis'],['对核心推断的影响','impact'],
    ['其他独立证据','remaining'],[x.state==='screen_pending'?'下一步核验':'重新送审条件','next']])
    if(present(x[k]))lines.push('- '+label+'　'+x[k]);
  if(a.failure)lines.push('','失败记录　'+JSON.stringify(a.failure));
  return lines.join('\n');
}
module.exports={template,veto,evaluate,stopResult,report,render};
