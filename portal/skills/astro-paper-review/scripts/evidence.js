'use strict';
// These checks validate recorded evidence, not the truth of an interpretation.
const filled=x=>typeof x==='string'&&x.trim().length>0;
const gaia=require('./gaia.js');
const headers=require('./fields.js');
const gaiaIssues=new Map(require('../references/quality-db.json').issues.filter(x=>x.survey==='GA').map(x=>[x.id,x.release]));
const sections=['paper','supplement','code','data'];
const version=s=>s.revision.trim()||s.version.trim();
function materials(current){
  return {version:current,paper:'',supplement:'',code:'',data:''};
}
function template(current){
  return {version:current,locationChecked:false,anchor:'',coverage:'unknown',gap:'',fields:[],overlap:null};
}
function scope(s){
  return filled(version(s))&&s.materials?.version===version(s)&&sections.every(k=>filled(s.materials[k]));
}
function fieldError(f,gaiaContext){
  if(!f||![f.column,f.release,f.evidence].every(filled))return '补字段名、版本和核查出处';
  if(f.header!==undefined||f.route==='header')return headers.check(f);
  if(f.route==='derived')return filled(f.formula)?null:'派生量须列输入、计算方法和单位';
  if(f.found!==true)return '字段未在指定产品核实';
  if(f.route==='local')return null;
  if(headers.known(f))return headers.check(f);
  const issue=gaia.check(f,gaiaContext);
  if(issue)return issue;
  if(f.route==='datalink')return null;
  if(!['metadata','query'].includes(f.route)||!filled(f.table)||!f.table.includes('.')||!filled(f.endpoint))
    return '核对访问入口、库表和列名';
  if(f.route==='query'&&!filled(f.test))return '声称可直接查询须有该入口的实际查询记录';
  return null;
}
function validCounts(o){
  return o&&[o.sample,o.flagged,o.release,o.key,o.flagKey].every(filled)&&
    [o.sampleUnique,o.flaggedUnique,o.sampleRows,o.flaggedRows].every(n=>Number.isSafeInteger(n)&&n>0)&&
    o.sampleUnique<=o.sampleRows&&o.flaggedUnique<=o.flaggedRows&&
    Number.isSafeInteger(o.intersection)&&o.intersection>=0&&o.intersection<=Math.min(o.sampleUnique,o.flaggedUnique);
}
function inspect(s,c){
  const x=c.check;
  const hold=reason=>({state:'hold',reason});
  const skip=reason=>({state:'exclude',reason});
  if(!scope(s)||x?.version!==version(s))return hold('请核对本版正文、附件、代码和数据并填写 materials 与 check');
  if(x.locationChecked!==true||!filled(x.anchor))return hold('请对照原件核实定位和原文、图注或数据锚点');
  if(validCounts(x.overlap)&&x.overlap.intersection===0)
    return skip('异常清单命中 0/'+x.overlap.sampleUnique+'，撤回本项剔除或扣分依据');
  if(x.coverage==='inapplicable')return skip('已核实此项不适用，撤回要求并复核原扣分');
  if(x.coverage==='provided')return skip('现有材料已回答，撤回重复要求并复核原扣分');
  if(x.overlap!==null){
    if(!validCounts(x.overlap))return hold('样本交集未核实或分母异常');
    if(!filled(x.overlap.impact))return hold('请记录交集对目标结果的影响或仍须验证的原因');
  }
  if(!['missing','partial','conflict'].includes(x.coverage)||!filled(x.gap))
    return hold('先确认已有证据，只列未解决的具体差异及影响');
  if(!Array.isArray(x.fields))return hold('请记录逐字段核查，无具体字段时用空数组');
  const text=[c.question,x.gap].filter(filled).join(' ').replace(/\s+/g,' ');
  const context=gaiaIssues.has(c.key)||/\bgaia(?:e?dr[34])?\b|盖亚/i.test(text+' '+(c.claim||''))||
    x.fields.some(f=>!f?.header&&(/^gaiadr[34]\./i.test(f?.table)||f?.route==='datalink'||/gea\.esac\.esa\.int/i.test(f?.endpoint)));
  const releases=part=>new Set(Array.from(part.matchAll(/(?:gaia|盖亚|\b)\s*[-_]?\s*(e?dr)\s*([34])\b/gi),m=>m[1].toUpperCase()+m[2]));
  const namedReleases=releases(text);
  for(const f of x.fields){
    const why=fieldError(f,context);
    if(why)return hold(why);
    if(f.header)continue;
    const expected=gaia.release(gaiaIssues.get(c.key));
    if(expected&&gaia.release(f.release)!==expected)return hold('该 Gaia 检查项与字段的发布版本不同，需分开核对。');
    if(context&&namedReleases.size===1&&f.route!=='local'&&!namedReleases.has(gaia.release(f.release)))
      return hold('问题指定的 Gaia 发布版与字段证据不符。');
  }
  // Catch obvious omissions. The reviewer must also check requests phrased in natural language.
  if(!x.overlap&&/(?:删[去除掉]?|剔除|排除|移除|remove|exclude|drop).{0,18}(?:[0-9][0-9,，]*\s*(?:个|颗|条|源|sources?)|清单|名单|异常源|异常列表|黑名单)/i.test(text))
    return hold('要求排除一批对象前请先核对实际样本交集');
  const plain=text.replace(/\b[\w.-]+\.(?:py|ipynb|csv|fits|json|md|txt|parquet)\b/gi,'').toLowerCase();
  const conflict=headers.review(c.key,plain,x.fields,text,c.claim);
  if(conflict)return hold(conflict);
  const names=plain.match(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g)||[];
  if(context){
    for(const [,prefix,table,column] of plain.matchAll(/\b(?:(gaiadr[34])\.)?([a-z][a-z0-9_]*)\.([a-z][a-z0-9_]*)\b/g)){
      if(/^gaiadr[34]$/.test(table)){
        if(!x.fields.some(f=>filled(f.table)&&f.table.toLowerCase()===table+'.'+column))return hold('请核对问题所指的完整 Gaia 表名。');
      }else if((prefix||['DR3','DR4'].some(r=>gaia.tableOf(r,table)))&&!x.fields.some(f=>
        f.column.toLowerCase()===column&&filled(f.table)&&(prefix?f.table.toLowerCase()===prefix+'.'+table:f.table.toLowerCase().split('.').at(-1)===table)))
        return hold('问题中的 Gaia 表名和字段与证据不匹配。');
    }
  }
  if((context||/ADQL|TAP\b/i.test(text))&&
    names.some(name=>!x.fields.some(f=>f.column.toLowerCase()===name||filled(f.table)&&f.table.toLowerCase().split('.').includes(name)||
      f.route==='datalink'&&f.retrievalType.toLowerCase()===name)))
    return hold('请逐一核对问题中的 Gaia 字段和表名');
  for(const clause of (c.question||'').toLowerCase().split(/[。！？；;\n]/)){
    const terms=clause.match(/\b[a-z][a-z0-9_]*\b/g)||[];
    const named=x.fields.filter(f=>terms.includes(f.column.toLowerCase()));
    const versions=releases(clause);
    if(context&&versions.size===1&&named.some(f=>!f.header&&f.route!=='local'&&!versions.has(gaia.release(f.release))))
      return hold('请分开核对不同发布版的字段证据。');
    const request=clause.replace(/(?:不(?:可|能|应|允许)|无法|不支持|无需|禁止)[^，,]{0,12}?(?:直接查[询]?|直接检索|直接取|(?:通过|用|在)?\s*(?:adql|tap)\s*[里中上]?\s*(?:查[询]?|获取|读取|取))/g,'');
    const tap=/\bselect\b.+\bfrom\b|(?:adql|tap)\s*[里中上]?\s*(?:直接)?(?:查|获取|读取|检索|取)|直接(?:通过|用)\s*(?:tap|adql)/.test(request);
    const direct=/直接(?:查|检索|取|读取|获取|下载|提取)|query directly/.test(request);
    const dataLink=/\bdatalink\b/.test(request);
    if(!tap&&!direct)continue;
    const route=tap?'query':dataLink?'datalink':/本地|随稿/.test(request)?'local':'query';
    const relevant=named.length?named:x.fields;
    if(!relevant.length||relevant.some(f=>f.route!==route))
      return hold('请区分实测 TAP、表头定义、DataLink、本地列和派生量，核对意见指定的获取方式。');
    if((context||relevant.some(f=>f.header))&&!named.length)return hold('请在查询意见中注明实际核验的列名。');
    const from=request.match(/\bfrom\s+([\w.]+)/i)?.[1];
    if(from&&named.some(f=>f.header&&f.table.toLowerCase()!==from))
      return hold('查询指定的库表与列的实际查询记录不同。');
    if(context&&route==='query'){
      const sources=new Set(terms.filter(k=>['DR3','DR4'].some(r=>gaia.tableOf(r,k))));
      if(sources.size>1||sources.size&&named.some(f=>!sources.has(f.table.toLowerCase().split('.').at(-1))))
        return hold('直接查询须逐表核对。该句所指表不能提供全部指定字段。');
    }
  }
  return {state:'ready',reason:x.gap};
}
function details(x){
  if(!x)return [];
  const lines=['核验版本　'+(x.version||'待核')+'　定位已复核　'+(x.locationChecked===true?'是':'否'),
    '原文或数据锚点　'+(x.anchor||'待核')+'　覆盖　'+(x.coverage||'未知'),'剩余缺口　'+(x.gap||'无')];
  if(Array.isArray(x.fields))for(const f of x.fields)if(f)lines.push('字段核查　'+
    [f.survey,f.release,f.route,f.kind,f.endpoint,f.table,f.column,f.retrievalType,f.evidence,f.test,f.formula,f.found===false?'未检出':''].filter(Boolean).join(' · '));
  const o=x.overlap;
  if(validCounts(o))lines.push('异常源交集　'+o.intersection+'/'+o.sampleUnique+'（异常清单去重后 '+o.flaggedUnique+'）　'+
    [o.sample,o.flagged,o.release,o.key,o.flagKey,o.impact].filter(Boolean).join(' · '));
  return lines;
}
module.exports={materials,template,scope,inspect,details,sections,version};
