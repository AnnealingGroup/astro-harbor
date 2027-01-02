'use strict';
// Local reviewer. No network or author messages.
const taste=require('./taste.js');
const editor=require('./editorial.js');
const sources=require('./sources.js');
const proof=require('./evidence.js');
const publication=require('./publication.js');
const protocol=require('./protocol.js');
const screening=require('./screening.js');
const itemsQ=['A1','A2','B1','B2','C1','C2','D1','D2','D3','E1','E2','F1','F2'];
const statesQ={open:'待回复',insufficient:'回复不足',conflict:'回复与证据矛盾',resolved:'原文或补充证据已核实',
  revised:'修订稿已核实',dismissed:'风险不适用或原文已说明',closed:'结束追问，按现有材料评'};
const cleanQ=s=>typeof s==='string'?s.trim():'';
function normQ(s){return s.normalize('NFKC').toLowerCase().replace(/[‐‑‒–—−]/g,'-').replace(/\s+/g,' ').trim()}
function queryQ(db,phrase='',family='',release=''){
  const term=normQ(phrase).replace(/\b(g|gaia|ztf|sdss|desi|lamost|galah|hsc)(?=(?:e?dr|pdr|dp)\s*\d)/g,(_,a)=>(a==='g'?'gaia':a)+' ')
    .replace(/\b(e?dr|pdr|dp|q)\s+(?=\d)/g,'$1');
  const words=term.replace(/\bscan[ -]angle\b/g,'扫描').replace(/\bghosts?\b/g,'鬼影').split(' ').filter(Boolean);
  const named=Object.entries(db.surveys).filter(([key,f])=>words.some(w=>normQ(f.survey).split(' / ').includes(w)));
  if(!family&&named.length===1)family=named[0][0];
  const byVersion=w=>/^(?:e?dr|pdr|dp|q)\d+(?:\.\d+)?$/.test(w);
  const version=normQ(release).replace(/\s/g,'')||words.find(byVersion)||'';
  return db.issues.filter(r=>{
    const f=db.surveys[r.survey];
    if(family && family!==r.survey)return false;
    const v=normQ(r.release).replace(/\s/g,'');
    const labels=v.match(/(?:e?dr|pdr|dp|q)\d+(?:\.\d+)?/g)||[];
    if(v==='dr17至dr19')labels.push('dr18');
    if(byVersion(version)&&labels.length&&!labels.includes(version))return false;
    if(!family&&words.length===1&&byVersion(words[0])&&!labels.includes(words[0]))return false;
    const ref=db.sources[r.source];
    const hay=normQ([r.id,f.survey,...f.aliases,f.group,r.release,r.product,r.risk,r.fields,r.question,r.item,ref.title,ref.alternate?.title].join(' '));
    return words.every(w=>w===version||hay.includes(w));
  });
}
function scanQ(db,fulltext){
  const lines=fulltext.split(/\r?\n/);
  const mentions=[];
  for(const [key,fam] of Object.entries(db.surveys)){
    if(key==='GEN')continue;
    const names=[fam.survey,...fam.aliases].map(s=>normQ(s).replace(/[.*+?^$()|[\]\\]/g,'\\$&')).sort((a,b)=>b.length-a.length);
    const pattern=new RegExp('(?:^|[^a-z0-9])('+names.join('|')+')(?=$|[^a-z0-9])','i');
    const evidence=[];
    for(let i=0;i<lines.length;i++){
      const line=normQ(lines[i]);
      if(/^(?:\d+\.?\s*)?(?:references|bibliography|参考文献)\s*[:：]?$/.test(line))break;
      const found=pattern.exec(line)||(key==='WI'&&/\b(WISE)\b/.exec(lines[i]));
      if(found){
        const j=Math.max(0,found.index-60);
        evidence.push({line:i+1,mention:found[1],context:lines[i].slice(j,j+210)});
        if(evidence.length===4)break;
      }
    }
    if(evidence.length)mentions.push({key,survey:fam.survey,evidence,ids:queryQ(db,'',key).map(x=>x.id)});
  }
  return {warning:'仅列可能提及的巡天。须核实实际使用、产品、版本和分析目的。未匹配不代表无问题。',mentions};
}
function newRoundQ(db,paper='',version=''){
  return {schema:'astro-round-1',catalog:db.version,paper,version,revision:'',partial:false,internal:false,hold:false,
    phase:'reviewing',materials:proof.materials(version),evidence:{},initial:itemsQ.map(()=>'U'),changes:{},comments:[],next:1};
}
function addQ(db,s,id){
  const r=db.issues.find(t=>t.id===id);
  if(!r&&id!=='custom')throw Error('未知检查项 '+id);
  if(!Number.isInteger(s.next)||s.next<1)throw Error('无效的问题编号');
  const q={id:'Q'+String(s.next++).padStart(2,'0'),key:id,item:r?r.item:'C1',material:true,
    location:'',claim:'',question:r?r.question:'',response:'',responseAt:'',verifiedAt:'',finding:'',state:'open',
    check:proof.template(proof.version(s))};
  if(s.editorial)Object.assign(q,{priority:'required',audience:'author'});
  s.comments.push(q);
  return q;
}
function assessQ(db,s,calculator,opts={}){
  s=editor.upgrade(s);
  if(!s||s.schema!=='astro-round-1'||!Array.isArray(s.comments)||!s.changes||Array.isArray(s.changes)||typeof s.changes!=='object'
    ||typeof s.partial!=='boolean'||typeof s.internal!=='boolean'||!Number.isSafeInteger(s.next)||s.next<1||
    !['paper','version','revision','catalog'].every(k=>typeof s[k]==='string'))throw Error('需要有效的复审 JSON。');
  if(s.hold!==undefined&&typeof s.hold!=='boolean')throw Error('待核查标记无效');
  const settings={...opts,partial:s.partial,internal:s.internal,review:!!(s.hold||opts.review)};
  const targets=[...new Set((settings.matches||[]).map(m=>[m.target_name,m.target_id,m.tokens,m.cutoff].join(' · ')))];
  if(targets.length>1)throw Error('比对报告的待评文本或截止日期不一致。');
  const intake=screening.evaluate(s,settings,require('./score.js').overlapStatus);
  if(opts.screenOnly)return intake;
  if(intake.state!=='pass')return screening.report(s,intake);
  const original=calculator(s.initial,{partial:s.partial,internal:s.internal});
  const initialTaste=s.taste===undefined?null:taste.parse(s.taste);
  if(!initialTaste&&s.significance!==undefined)throw Error('缺少科学品味初评记录。');
  const finalTaste=initialTaste?.slice();
  const final=[...s.initial], warnings=[],blocked=[],applied=[],seen=new Set(),completed=new Set();
  const isT=id=>!!initialTaste&&taste.ids.includes(id);
  const vetoIds=['V1','V2','V3','V4','V5'];
  const evidence=editor.collect(s,[...itemsQ,...(initialTaste?taste.ids:[]),...vetoIds]);
  const isProcess=item=>!!s.editorial&&item==='process';
  const pendingT=new Set();
  const checks={},authorIds=[],withheld=[],candidates=[];
  function block(id,item){
    if(!blocked.includes(id))blocked.push(id);
    if(isT(item)||isProcess(item))pendingT.add(id);
  }
  for(const [item,rows] of Object.entries(evidence)){
    for(const row of rows)if(row.state==='issue'&&(row.check||s.contest&&item!=='V5'||s.materials&&['B2','C1','C2','D2','D3','F1'].includes(item))){
      const checked=proof.inspect(s,{check:row.check,question:row.evidence});
      if(checked.state!=='ready'){
        row.state=checked.state==='exclude'?'na':'pending';
        warnings.push(item+' '+checked.reason+'。不得以此扣分。');
      }
    }
    for(const row of rows)if(row.state==='issue'&&sources.onlyReference(row.evidence,db)){
      row.state='pending';
      warnings.push(item+' 库资料只能提示风险，须对照具体稿件证据。');
    }
    if(rows.some(r=>r.state==='pending')){
      block(item,item);
      warnings.push(item+' 关键证据待核实，须在原分项内补证或明确范围。');
    }
  }
  for(const c of s.comments){
    if(!c||typeof c.id!=='string'||typeof c.state!=='string'||!/^Q\d+$/.test(c.id)||Number(c.id.slice(1))>=s.next||seen.has(c.id)||(!itemsQ.includes(c.item)&&!isT(c.item)&&!vetoIds.includes(c.item)&&!isProcess(c.item))
      ||!Object.hasOwn(statesQ,c.state)||typeof c.material!=='boolean'
      ||!['location','claim','question','response','responseAt','verifiedAt','finding'].every(k=>typeof c[k]==='string')
      ||!(c.key==='custom'||db.issues.some(r=>r.id===c.key)))throw Error('意见记录、状态或编号无效。');
    editor.priority(c);
    seen.add(c.id);
    const has=k=>!!cleanQ(c[k]);
    const ready=has('location')&&has('claim')&&has('question');
    const libraryOnly=sources.onlyReference(c.verifiedAt,db)||sources.onlyReference(c.finding,db);
    if(libraryOnly)warnings.push(c.id+' 仅列质量库资料不能确认稿件缺陷。请提供稿件、回复或实测证据的位置和结果。');
    const checked=ready&&has('verifiedAt')&&has('finding')&&!libraryOnly;
    const reply=has('response')&&has('responseAt');
    const documented=(['resolved','revised'].includes(c.state)&&checked&&reply&&(c.state!=='revised'||cleanQ(s.revision)))||
      (c.state==='dismissed'&&checked)||(c.state==='closed'&&checked);
    const audit=checks[c.id]=proof.inspect(s,c);
    const complete=documented&&(!s.materials||isProcess(c.item)||c.item==='V5'||audit.state!=='hold');
    if(documented&&!complete)warnings.push(c.id+' 核实记录待补。'+audit.reason);
    const active=['open','insufficient','conflict'].includes(c.state);
    if(!editor.privateNote(c)&&active){
      if(!ready||audit.state!=='ready'){
        const reason=!ready?'缺少位置、主张或问题':audit.reason;
        withheld.push({id:c.id,reason});
        warnings.push(c.id+' 暂不导出。'+reason);
      }else candidates.push(c);
    }
    if(audit.state==='exclude'&&active&&c.id!==s.significance?.id){
      if(editor.privateNote(c))warnings.push(c.id+' '+audit.reason);
      continue;
    }
    if(['insufficient','conflict'].includes(c.state)&&(!reply||!has('finding')))warnings.push(c.id+' 请保留回复位置、内容和未解决的具体原因');
    if(!ready)warnings.push(c.id+' 请补齐稿件位置、受影响主张及问题');
    if(!complete){
      warnings.push(c.id+' '+(['open','insufficient','conflict'].includes(c.state)?statesQ[c.state]:'核实依据、回复定位或修订版本不完整'));
      if(c.material)block(c.id,c.item);
    }else completed.add(c.id);
  }
  if(targets.length)warnings.push('本轮比对对象（请核对文件名、标识、词数和截止日期）　'+targets[0]);
  if(s.hold)warnings.push('请对照初审记录核查查重或其他未决事项');
  if(s.catalog!==db.version)warnings.push('建档与当前数据库版本不同，请复核条目来源');
  for(const [item,change] of Object.entries(s.changes)){
    const ti=isT(item);
    const keys=ti?taste.ids:itemsQ;
    const i=keys.indexOf(item),start=ti?initialTaste:s.initial,dest=ti?finalTaste:final;
    const max=ti?taste.maxima[i]:5;
    if(i<0||!change||!['number','string'].includes(typeof change.level)||
       !/^(?:0|[1-9]\d?|U)$/.test(String(change.level))||Number(change.level)>max)
      throw Error('复审输入错误 '+item);
    if(String(change.level)===String(start[i]))continue;
    const related=s.comments.filter(c=>c.item===item);
    const lowering=Number(change.level)<Number(start[i]);
    if(s.contest?.claim?.change==='narrowed'&&Number(change.level)>Number(start[i])&&
       !['E2','F2'].includes(item)&&change.basis!=='correction'){
      warnings.push(item+' 仅改写主张不能加分。新增检验须重新核验，纠正误评须定位原依据。');
      block(item,item);continue;
    }
    const verified=related.filter(c=>completed.has(c.id)&&checks[c.id].state!=='hold'&&(!lowering||
      (checks[c.id].state==='ready'&&c.state!=='dismissed')));
    if(lowering&&!verified.length)warnings.push(item+' 降分缺少同版联合核验及实质缺陷证据，不采纳未核实或已撤回的意见');
    if(blocked.includes(item)||!cleanQ(change.reason)||!verified.length||related.some(c=>blocked.includes(c.id))){
      warnings.push(item+' 改分暂不生效，请补充核实证据和依据，或处理同项未决问题');
      block(item,item);
      continue;
    }
    dest[i]=change.level;
    applied.push({item,before:start[i],after:change.level,reason:change.reason,ids:verified.map(c=>c.id)});
  }
  const contest=protocol.assess(s,final,finalTaste);
  if(contest){
    if(!s.editorial&&contest.waiting.length){block('contest','process');warnings.push(...contest.waiting)}
  }
  let result=calculator(final,{...settings,review:!!(settings.review||blocked.some(id=>!pendingT.has(id)))});
  // A recorded concern cannot establish a veto. Only the existing score.js paths may do that.
  const flagged=vetoIds.filter(k=>evidence[k]?.some(row=>row.state==='issue'));
  const graph=s.editorial?editor.dependencies(s.editorial.dependencies):null;
  if(graph?.cycles.length&&!flagged.includes('V2')&&!evidence.V2?.some(row=>['ok','na'].includes(row.state))){
    flagged.push('V2');
    if(!result.vetoed)warnings.push('证据链有闭环。请核实 V2，闭环自身不能证明核心验证失效。');
  }
  if(!result.vetoed&&flagged.length){
    for(const k of flagged)block(k,k);
    warnings.push('待核实否决依据 '+flagged.join('、')+'。检查项标记不能代替原始证据或全文比对。');
    result=calculator(final,{...settings,review:true});
  }
  for(const row of result.rows)if(evidence[row.id])row.evidence=evidence[row.id];
  const order=Object.keys(editor.priorities),uniqueQuestions=new Map();
  candidates.sort((x,y)=>order.indexOf(editor.priority(x))-order.indexOf(editor.priority(y)));
  for(const c of candidates){
    const key=JSON.stringify([c.location,c.claim,c.question].map(normQ));
    if(uniqueQuestions.has(key)){
      const reason='同一位置和主张下的问题已列为 '+uniqueQuestions.get(key)+'，请合并';
      withheld.push({id:c.id,reason});warnings.push(c.id+' 暂不导出。'+reason);
    }else{
      uniqueQuestions.set(key,c.id);authorIds.push(c.id);
    }
  }
  const record={screening:intake,original,result,applied,warnings,blocked,final,evidence,checks,authorIds,withheld,contest,
    materials:s.materials??null,failure:publication.failure(s),
    delta:original.total===null||result.total===null?null:Math.round((result.total-original.total)*10)/10};
  if(initialTaste){
    const review=contest?.track==='task'?{state:'none'}:taste.checkReview(s,completed);
    if(review.state==='confirmed'&&checks[review.id]?.state==='exclude')review.state='pending';
    if(review.state==='pending'){
      if(!blocked.includes(review.id))block(review.id,'T4');
      warnings.push('科学价值待复核，请核对稿名与版本、作者回复、全文、文献基线和三项条件。未核实不设上限。');
    }
    record.initialTaste=initialTaste;
    record.contribution=s.editorial?.contribution||'';
    if(contest?.task&&!contest.task.comparable)finalTaste[2]='U';
    record.dual=taste.combine(result,finalTaste,{partial:s.partial,internal:s.internal,pending:pendingT.size>0,review});
    for(const row of record.dual.rows)if(evidence[row.id])row.evidence=evidence[row.id];
  }
  if(contest?.track==='task')for(const row of record.dual?.rows||[])row.label=protocol.taskNames[taste.ids.indexOf(row.id)];
  if(s.editorial!==undefined){
    record.editorial=editor.assess(s,record,graph);
    if(record.dual&&record.dual.S!==null&&record.editorial.diagnostic){
      const pending=!record.editorial.code;
      record.dual.diagnostic=true;
      record.dual.status=pending?'editorial_review':'diagnostic';
      record.dual.verdict=(pending?'编辑待复核':record.editorial.label)+'，现有综合分仅供诊断';
    }
  }
  record.publication=publication.individual(s,record);
  return record;
}
function authorQuestions(s,a){
  if(a.screening?.state!=='pass')throw Error('初筛未通过，不生成正式审稿意见。请查初筛记录。');
  if(['queued','failed'].includes(a.publication.state))throw Error('排队或失败记录不能导出作者意见。');
  if(!a.authorIds.length)throw Error('没有可发的核查问题，请在内部报告核对暂不导出的原因。');
  return a.authorIds.map(id=>s.comments.find(c=>c.id===id));
}
function renderQ(db,s,a,author=false,checks=sources.snapshot(db)){
  if(a.screening&&a.screening.state!=='pass'){
    if(author)throw Error('初筛未通过，不生成正式审稿意见。请查初筛记录。');
    return screening.render(s,a);
  }
  s=editor.upgrade(s);
  const lines=['# '+(author?((a.dual||a.editorial)?'论文核查意见':'数据质量核查意见'):'论文复审核对记录'),'',s.paper+'　'+s.version+(author&&cleanQ(s.revision)?'　当前复审稿 '+s.revision:''),''];
  const notesOnly=!a.dual&&!a.editorial&&!a.original.summary.covered&&!a.result.summary.covered&&
    !a.result.evidence&&!a.result.matches.length&&!Object.keys(a.evidence).some(k=>/^V/.test(k));
  if(!author){
    if(s.editorial?.judge||a.failure||s.phase==='queued')lines.push('## 比赛发布状态','',publication.line(a.publication),'',
      '下列原始分和评审判断仅供内部核对。单票不能决定正式名次。','');
    if(a.failure)lines.push('失败记录　'+JSON.stringify(a.failure),'','耗时不能证明盲测已运行或科学判定失败。','');
    if(a.contest)lines.push(...protocol.render(s,a.contest));
    if(s.materials){
      lines.push('## 联合核验范围','', '材料版本　'+(s.materials.version||'待核'),'');
      proof.sections.forEach((k,i)=>lines.push('- '+['正文','附件','代码','数据'][i]+'　'+(s.materials[k]||'待核')));
      lines.push('');
    }
    if(notesOnly){
      lines.push('## 核查结论','','本轮仅核验意见，未作全文评分。','',
        '可发意见　'+(a.authorIds.join('、')||'无'),'','未决关键项　'+(a.blocked.join('、')||'无'),'');
      for(const [k,rows] of Object.entries(a.evidence))lines.push('- '+k+'　'+editor.cell(rows));
      lines.push('',...a.warnings.map(t=>'- '+t),'');
    }
  }
  if(!author&&!notesOnly){
    const points=x=>x.total===null?(x.summary.covered?'已评 '+x.summary.points+'/'+x.summary.covered:'未评分'):x.total+'/100';
    const pendingV=a.result.evidence||a.result.matches.some(m=>m.status==='review')||
      a.blocked.some(id=>/^V[1-5]$/.test(id)||s.comments.some(c=>c.id===id&&c.item.startsWith('V')));
    lines.push('## 否决核查 V','',a.result.vetoed?a.result.verdict:
      pendingV?'否决待核实':'未确认否决。未检索的范围不能视为已排除。','');
    for(const k of ['V1','V2','V3','V4','V5'])if(a.evidence[k]){
      const confirmed=a.result.vetoed&&a.result.evidence.code===k;
      const note=confirmed?'已核实否决 · '+a.evidence[k].map(row=>row.evidence).join(' / '):editor.cell(a.evidence[k],true);
      lines.push('- '+k+'　'+note);
    }
    if(a.result.evidence){
      const v=a.result.evidence;
      lines.push('',[v.code,v.item,v.source,v.impact,v.remaining].filter(Boolean).join(' · '));
    }
    lines.push('',a.contest?.track==='task'?'## 出题质量 Q':'## 论文质量 Q','','复审版本　'+(s.revision||'原稿及补充材料'),'','初评原始分　'+points(a.original),
      '','复审原始分　'+points(a.result)+'　'+a.result.verdict+(a.delta===null?'':'　变化 '+(a.delta>0?'+':'')+a.delta),'',
      '未决关键项　'+(a.blocked.join('、')||'无'),'','建档库版本　'+s.catalog,'',
      ...[...a.warnings,...a.result.notes].map(t=>'- '+t),'','| 指标 | 初评等级 | 复审等级 | 复审得分 | 核查依据 | 变动依据 |','|---|---|---|---|---|---|');
    itemsQ.forEach((k,i)=>{
      const row=a.result.rows[i],ch=a.applied.find(v=>v.item===k);
      lines.push('| '+[k,s.initial[i],a.final[i],(row.points??'U')+'/'+row.weight,editor.cell(row.evidence),ch?ch.ids.join('、')+' '+ch.reason.replace(/[|\n]/g,' '):'—'].join(' | ')+' |');
    });
    if(a.editorial)lines.push(...editor.renderGraph(s,a));
    if(a.dual){
      const d=a.dual;
      const total=d.T??(d.covered?'已评 '+d.points+'/'+d.covered:'待评');
      lines.push('',a.contest?.track==='task'?'## 出题价值 T 与综合推荐分 S':'## 科学品味 T 与综合推荐分 S','');
      if(a.contribution)lines.push('一句话科学贡献　'+a.contribution,'');
      lines.push('| 指标 | 初评原始分 | 复审原始分 | 满分 | 核查依据 | 变动依据 |','|---|---|---|---|---|---|');
      d.rows.forEach((r,i)=>{
        const ch=a.applied.find(v=>v.item===r.id);
        lines.push('| '+[r.id,a.initialTaste[i],r.points??'U',r.max,editor.cell(r.evidence),ch?ch.ids.join('、')+' '+ch.reason.replace(/[|\n]/g,' '):'—'].join(' | ')+' |');
      });
      lines.push('','Q　'+points(a.result)+'　　T　'+total+'　　S　'+(d.S??'暂不计算')+'　　'+d.verdict,'');
      if(s.significance&&a.contest?.track!=='task'){
        lines.push('科学价值复核　'+s.significance.id+'　'+d.review.state+'　文献基线　'+(s.significance.baseline||'待核实'),'',
          ...s.significance.checks.map((x,i)=>'- '+['完美解决仍不改变重要判断','主要工作集中在非瓶颈','无可验证的新增信息或能力'][i]+'　'+(x===null?'未知':x?'是':'否')),'');
      }
      if(d.cap!==null)lines.push('公式原值 '+d.rawS+'，复核后综合推荐分上限 '+d.cap+'。Q、T 原始分保持不变。','');
    }
    if(a.editorial)lines.push(...editor.render(s,a));
    lines.push('','分数为评审记录，关键问题未核清时不作最终通过结论。建议项和可选项不阻止定评。未载入的既有否决、查重与复核事项仍需对照原评审记录处理。','');
  }else if(author)lines.push('请按编号回复必须解决的问题，建议项可说明取舍，可选项无须回复。若原稿已有说明，请标注位置。若补做了分析，请注明数据版本、方法、前后结果、不确定度和修订位置。若不适用，请说明原因。','');
  const listed=author?authorQuestions(s,a):s.comments;
  for(const c of listed){
    const r=db.issues.find(x=>x.id===c.key);
    const pr=editor.priority(c);
    const archived=['resolved','revised','closed','dismissed'].includes(c.state);
    const title=archived?(a.blocked.includes(c.id)?'完成依据待核':c.state==='dismissed'?'已撤回':statesQ[c.state]):a.checks[c.id].state==='exclude'?'不适用，待归档':
      editor.privateNote(c)?'内部核查':a.authorIds.includes(c.id)?editor.priorities[pr]:'待核实，暂不发送';
    lines.push('## '+c.id+'　'+title+' · '+(r?db.surveys[r.survey].survey+' · '+r.product:((s.significance?.id===c.id)?'科学贡献与主要限制':'补充核查')),'',
      '稿件位置　'+(c.location||'待定位'),'','相关主张　'+(c.claim||'待核对'),'');
    if(r)lines.push('需要排查的可能性　'+r.risk,'','适用范围　'+r.release+'。','',
      sources.citation(db,r.source,checks,author,r),'');
    lines.push((archived?'原核查问题　':'核查问题　')+c.question,'');
    if(!author)lines.push(...proof.details(c.check),'核验结果　'+a.checks[c.id].state+' · '+a.checks[c.id].reason,'');
    if(author&&pr==='optional')lines.push('供后续研究参考，无须为本轮另做研究或回复。','');
    else if(author)lines.push('作者回复　','', '修订或补充证据位置　','');
    else lines.push('关联　'+c.key+' · '+c.item+' · '+(a.authorIds.includes(c.id)?'本轮作者版':'仅内部')+' · '+statesQ[c.state],'',
      '回复位置　'+(c.responseAt||'未提供'),'','作者回复　'+(c.response||'尚无'),'',
      '核实位置　'+(c.verifiedAt||'待核查'),'','复核意见　'+(c.finding||'待核查'),'');
  }
  return lines.join('\n');
}

if(typeof module!=='undefined'&&module.exports){
  module.exports={itemsQ,statesQ,queryQ,scanQ,newRoundQ,addQ,assessQ,renderQ};
  if(require.main===module){
    const fs=require('node:fs'),db=require('../references/quality-db.json'),score=require('./score.js');
    const read=path=>fs.readFileSync(path,'utf8').replace(/^\uFEFF/,'');
    const help='node scripts/quality.js search [关键词] [--survey=GA] [--release=DR3] [--json|--text] [--links=links.json]\n'+
      'node scripts/quality.js read 检查项或来源编号 [--find=字段] [--page=文件页码] [--alt]\n'+
      'node scripts/quality.js scan paper.txt\n'+
      'node scripts/quality.js new --ids=GA-01,custom --paper=稿名 --version=v1 --levels=4444UU4444444 --taste=18,14,12,15,10 [--decision] [--judge=匿名代号] [--track=paper|task] [--significance] --out=round.json\n'+
      'node scripts/quality.js screen round.json [--match=match.json] [--out=intake.json]\n'+
      'node scripts/quality.js migrate v6.json --out=v7.json\n'+
      'node scripts/quality.js report round.json [--author|--public|--ballot] [--json|--text] [--partial] [--internal] [--match=match.json] [--links=links.json] [--out=review.md]';
    try{
      const [cmd,...args]=process.argv.slice(2),p=[],opts={},flags={};
      for(const a of args){
        if(a.startsWith('--match='))(opts.matches||=[]).push(JSON.parse(read(a.slice(8))));
        else if(/^--(author|public|json|text|ballot|partial|internal|review|verified|significance|editorial|decision|alt)$/.test(a))flags[a.slice(2)]=true;
        else if(/^--(survey|release|ids|paper|version|levels|taste|judge|track|out|links|find|page|veto|item|source|impact|remaining)=/.test(a)){
          const i=a.indexOf('=');flags[a.slice(2,i)]=a.slice(i+1);
        }else if(a.startsWith('--'))throw Error('未知选项 '+a);
        else p.push(a);
      }
      let out;
      if(cmd!=='read'&&['alt','find','page'].some(k=>k in flags))throw Error('--alt、--find 和 --page 只用于 read。');
      if('links' in flags&&(!['search','report'].includes(cmd)||flags.ballot))throw Error('--links 仅用于检索和非匿名票报告。');
      if(!['new','migrate'].includes(cmd)&&'track' in flags)throw Error('赛道只用于比赛建档或迁移。');
      if(cmd!=='new'&&['paper','version','ids','levels','taste','significance','editorial','decision','judge'].some(k=>k in flags))
        throw Error('稿名、版本、初评、建档问题与专项标记须在 new 时提供。复审时请更新记录副本。');
      if(cmd!=='report'&&(flags.ballot||flags.author||flags.public))throw Error('作者版、发布状态与匿名评委票仅可从 report 导出。');
      if(flags.text&&flags.json||flags.ballot&&flags.text)throw Error('请选择一种输出格式。匿名票只支持 JSON。');
      if(!['search','report'].includes(cmd)&&(flags.json||flags.text)&&!(cmd==='screen'&&flags.json))throw Error('仅 search 和 report 可选输出格式。');
      if(cmd!=='search'&&('survey' in flags||'release' in flags))throw Error('巡天和发布版筛选只用于 search。');
      if(!cmd||cmd==='--help')out=help;
      else if(cmd==='read'&&p.length===1)out=require('./library.js').read(db,p[0],flags);
      else if(cmd==='search'){
        const q=(flags.survey||'').toUpperCase();
        const key=Object.keys(db.surveys).find(k=>k===q||db.surveys[k].survey.toUpperCase()===q);
        if(q&&!key)throw Error('未知数据集，请用 search 关键词或代码检索');
        const checks=sources.snapshot(db,flags.links);
        const fields=require('./fields.js');
        const release=flags.release||fields.version(p.join(' '))[0];
        const selected=queryQ(db,p.join(' '),key,flags.release).map(r=>({...r,name:db.surveys[r.survey].survey,
          ...(r.survey==='GA'?{gaiaFields:require('./gaia.js').issueFields(r)}:{headerTables:fields.candidates(r,release)}),
          fieldStatus:'仅为检索词，须核对目标服务、版本、产品与权限。',reference:sources.resolve(db,r.source,checks,r)}));
        out=flags.text?selected.map(r=>[r.id,r.name,r.release,r.product,r.risk,r.fields,r.fieldStatus,
          ...(r.gaiaFields||[]).map(f=>f.route+' '+f.table+'.'+f.column),
          ...(r.headerTables||[]).map(t=>t.id+' '+t.release+' '+t.kind+' '+t.hits.join(','))].join(' | ')).join('\n'):selected;
      }else if(cmd==='scan'&&p.length===1)out=scanQ(db,read(p[0]));
      else if(cmd==='new'){
        const s=newRoundQ(db,flags.paper,flags.version);
        if(flags.decision||flags.editorial||flags.judge!==undefined||'track' in flags)s.editorial=editor.create(flags.judge);
        if(s.editorial||flags.levels||flags.taste||flags.significance)s.screening=screening.template(s.version);
        if(flags.judge!==undefined||'track' in flags){
          s.taste=Array(5).fill('U');
          s.contest=protocol.template(flags.track??'paper',s.version);
          if(flags.significance&&s.contest.track==='task')throw Error('出题赛道按实际解题证据评 T，不使用论文专项上限。');
        }
        if(flags.levels)s.initial=flags.levels.toUpperCase().replace(/[\s,]/g,'').split('');
        s.hold=!!flags.review;s.internal=!!flags.internal;s.partial=!!flags.partial;
        for(const id of (flags.ids||'').split(',').filter(Boolean))addQ(db,s,id);
        if(flags.taste!==undefined)s.taste=taste.parse(flags.taste);
        if(flags.significance)taste.startReview(s,()=>addQ(db,s,'custom'));
        assessQ(db,s,score);out=s;
      }else if(cmd==='migrate'&&p.length===1){
        out=editor.upgrade(JSON.parse(read(p[0])));
        out.materials??=proof.materials(proof.version(out));
        out.phase??='reviewing';
        if(out.editorial||out.contest||out.taste||out.initial?.some(x=>x!=='U')||'track' in flags)
          out.screening??=screening.template(proof.version(out));
        if('track' in flags||out.editorial?.judge){
          if(out.contest&&flags.track!==undefined&&out.contest.track!==flags.track)throw Error('不可将已有评分直接改为另一赛道。');
          out.contest??=protocol.template(flags.track??'paper',proof.version(out));
          out.taste??=Array(5).fill('U');
          if(out.editorial?.judge)out.editorial.judge={kind:'unknown',family:'',authorRelation:'unknown',...out.editorial.judge};
        }
        for(const c of out.comments)c.check??=proof.template(proof.version(out));
        assessQ(db,out,score);
      }else if(['screen','report'].includes(cmd)&&p.length===1){
        const s=JSON.parse(read(p[0]));
        if(flags.partial)s.partial=true;
        if(flags.internal)s.internal=true;
        for(const k of ['review','veto','source','item','impact','remaining','verified'])if(k in flags)opts[k]=flags[k];
        if([flags.author,flags.public,flags.ballot].filter(Boolean).length>1)throw Error('作者版、发布状态与匿名评委票请分开导出');
        const a=assessQ(db,s,score,{...opts,screenOnly:cmd==='screen'});
        if(cmd==='screen')out=a;
        else if(flags.ballot)out=require('./panel.js').ballot(s,a);
        else if(flags.public)out=flags.text?publication.line(a.publication):a.publication;
        else if(a.screening.state!=='pass'){
          if(flags.author)throw Error('初筛未通过，不生成正式审稿意见。请查初筛记录。');
          out=flags.json?a:screening.render(s,a);
        }else if(flags.author&&flags.json)out=authorQuestions(s,a).map(c=>({
          id:c.id,priority:editor.priority(c),location:c.location,claim:c.claim,question:c.question
        }));
        else{
          const checks=sources.snapshot(db,flags.links);
          const keys=new Set(s.comments.map(c=>c.key));
          const refs=db.issues.filter(r=>keys.has(r.id)).map(r=>[r.source,sources.resolve(db,r.source,checks)]);
          out=flags.json?{...a,references:Object.fromEntries(refs)}:renderQ(db,s,a,flags.author,checks);
        }
      }else throw Error(help);
      const str=typeof out==='string'?out:JSON.stringify(out,null,2);
      if(flags.out)fs.writeFileSync(flags.out,str+'\n',{flag:'wx'});else console.log(str);
    }catch(e){console.error(e.message);process.exitCode=1}
  }
}
