'use strict';
// Offline, read-only access to the downloaded headers. A product key is not a SQL identifier.
const {tables,sources}=require('../assets/headers/fields.json');
const quality=require('../references/quality-db.json');
const norm=s=>typeof s==='string'?s.trim().toLowerCase():'';
const bySurvey=new Map(),aliases=new Map(),knownTables=new Set(),endpoints=new Set();
const issues=new Map(quality.issues.map(r=>[r.id,r]));
const version=s=>norm(s).match(/\b(?:e?dr|dp|pdr|q)\s*\d+(?:\.\d+)?\b/g)?.map(v=>v.replace(/\s/g,''))||[];
const codes={allwise:'WI',neowise:'WI',wise:'WI',catwise:'WI',unwise:'WI',ps1:'PS',tic:'TE',
  'nasa exoplanet archive':'EXO','legacy surveys':'LS'};
for(const [id,t] of Object.entries(tables)){
  if(!bySurvey.has(t.survey))bySurvey.set(t.survey,[]);
  bySurvey.get(t.survey).push(id);
  knownTables.add(norm(t.table));
  endpoints.add(norm(t.endpoint).replace(/\/$/,''));
  const ref=quality.surveys[t.survey];
  for(const name of [t.survey,...(ref?[ref.survey,...ref.aliases]:[])])aliases.set(norm(name),t.survey);
}
for(const [name,code] of Object.entries(codes))aliases.set(name,code);
function codeOf(name){
  const key=norm(name);
  return bySurvey.has(key.toUpperCase())?key.toUpperCase():aliases.get(key);
}
function matches(t,rel){
  if(!rel)return true;
  const want=norm(rel),have=norm(t.release);
  return want===have||version(have).includes(want.replace(/\s/g,''))||have.startsWith(want+' ');
}
function summary(id){
  const {survey,table,release,kind,fields,probe}=tables[id];
  return {id,survey,release,table,kind,count:Object.keys(fields).length,probed:!!probe};
}
function list(survey='',release='',find=''){
  const ids=survey?bySurvey.get(codeOf(survey))||[]:Object.keys(tables);
  const term=norm(find),results=[];
  for(const id of ids){
    const t=tables[id];
    if(!matches(t,release))continue;
    const hits=term?Object.keys(t.fields).filter(k=>norm(k)===term):[];
    if(term&&!hits.length)continue;
    results.push({...summary(id),...(term?{columns:hits}:{})});
  }
  return results;
}
function lookup(key,column){
  const id=norm(key);
  if(!Object.hasOwn(tables,id))return {id,column,found:false,status:'product_not_listed'};
  const t=tables[id],source=sources[t.source];
  const base={...summary(id),endpoint:t.endpoint,source};
  if(t.notes)base.notes=t.notes;
  if(t.sample)base.sample=t.sample;
  if(t.title)base.title=t.title;
  if(t.docs)base.docs=sources[t.docs];
  if(column===undefined)return {...base,columns:Object.keys(t.fields)};
  if(!Object.hasOwn(t.fields,column)){
    return {...base,column,found:false,status:'column_not_listed',alternatives:list(t.survey,'',column)};
  }
  const {survey,table,release,kind,endpoint,probe}=t;
  const tested=kind==='tap'&&probe?.rows===1&&probe.query==='SELECT TOP 1 * FROM '+table&&
    sources[probe.source]&&probe.columns.includes(column);
  const route=tested?'query':kind==='tap'?'metadata':'header';
  const proof={header:id,survey,table,release,kind,column,found:true,endpoint,route,
    evidence:id+' · '+source.checked+' · '+source.sha256};
  if(tested)proof.test=probe.query+' · '+sources[probe.source].checked+' · '+sources[probe.source].sha256;
  return {...base,column,found:true,status:route,definition:t.fields[column],proof,
    ...(tested?{probe:{query:probe.query,rows:probe.rows,source:sources[probe.source]}}:{})};
}
function applies(r,t){
  if(!r)return true;
  if(r.survey!==t.survey)return false;
  const versions=version(r.release);
  if(norm(r.release).replace(/\s/g,'')==='dr17至dr19')versions.push('dr18');
  if(versions.length&&!versions.some(v=>matches(t,v)))return false;
  const minor=norm(r.release).match(/\bv\d+\.\d+\b/);
  if(minor&&!norm(t.release).includes(minor[0]))return false;
  if(r.id==='2M-01')return t.table==='fp_psc';
  if(r.id==='2M-02')return /xsc$/i.test(t.table);
  if(r.id==='WI-02')return t.release==='NEOWISE-R';
  if(r.id==='ZT-05')return t.table==='forced_photometry';
  if(r.id==='ZT-04'||r.id==='ZT-06')return t.table==='lightcurve';
  if(['ZT-01','ZT-02','ZT-07'].includes(r.id))return t.table.startsWith('ztf.ztf_current_meta_');
  if(r.id==='LA-01'||r.id==='LA-02')return /lrs/i.test(t.table);
  if(r.id==='LA-04')return /mrs/i.test(t.table);
  if(r.id==='TE-01'||r.id==='TE-02')return ['fits','keyword'].includes(t.kind);
  return true;
}
function candidates(r,release=''){
  const words=new Set(norm(r.fields).match(/\b[a-z][\w]*\b/g)||[]);
  return list(r.survey,release).filter(t=>applies(r,t)).map(x=>{
    const hits=Object.keys(tables[x.id].fields).filter(k=>k.length>=3&&norm(k)!=='gaia'&&words.has(norm(k)));
    return {...x,hits};
  }).filter(x=>x.hits.length).sort((a,b)=>b.hits.length-a.hits.length);
}
function known(f){
  return !!f&&(f.header!==undefined||f.route==='header'||knownTables.has(norm(f.table))||
    endpoints.has(norm(f.endpoint).replace(/\/(?:sync|async)\/?$|\/$/,''))&&!/^gaia(?:edr|dr|fpr)/i.test(f.table));
}
function check(f){
  if(!f?.header||!Object.hasOwn(tables,f.header))return '该产品需使用 fields.js 从离线表头生成字段记录。';
  const expected=lookup(f.header,f.column).proof;
  if(!expected||Object.keys(expected).some(k=>f[k]!==expected[k])||f.test!==expected.test||f.probe||f.retrievalType)
    return '字段、发布版、表名、产品、入口或查询记录与下载的表头不一致。';
  return null;
}
// Flag explicit field requests even when the reviewer forgot to attach a proof.
// Do not attempt to infer scientific applicability from a column's name.
const fieldNames=new Map();
const catalogNames=new Set(Object.values(tables).flatMap(t=>Object.keys(t.fields).map(norm)));
const ordinaryWords=new Set('in of on for and as from by is was at with to or the a an for this that name used'.split(' '));
function namesFor(survey){
  if(!fieldNames.has(survey)){
    const names=new Set();
    for(const id of bySurvey.get(survey)||[])for(const k of Object.keys(tables[id].fields)){
      if(k.length>=4)names.add(norm(k));
    }
    fieldNames.set(survey,names);
  }
  return fieldNames.get(survey);
}
function mentions(words){
  return new Set(words.filter(w=>w.length>=3&&aliases.has(w)&&!['catflags','forcediffimflux'].includes(w)).map(w=>aliases.get(w)));
}
function productError(plain,headers,claim){
  for(const f of headers){
    const t=tables[f.header],k=norm(f.column);
    const context=plain+' '+claim;
    for(const [label,value] of Object.entries(t.sample||{})){
      if(label==='INSTRUME')continue;
      const match=context.match(new RegExp('\\b'+label+'\\s*(\\d+)\\b','i'));
      if(match&&Number(match[1])!==value)return '指定的观测批次与 FITS 样例不同，需核对实际文件。';
    }
    if(f.kind==='keyword'){
      const parts=plain.replace(/\b(?:sector|quarter|campaign)\s*\d+\b/g,'').split(/[。，,；;\n]|和|以及|、/);
      if(parts.some(s=>s.includes(k)&&/(?:数据列|逐行|光变列|逐历元|每个历元|各历元|每一行)/.test(s)))
        return '该项是 FITS 头关键字，不能当作逐行的表列。';
    }
    if(f.survey==='ZT'){
      const light=/目录光变|目录测光|nph_light_curves/.test(context);
      const forced=/强制测光|forced[\s-]photometry/.test(context);
      if(light&&!forced&&f.table!=='lightcurve'||forced&&!light&&f.table==='lightcurve')
        return 'ZTF 目录光变、强制测光、告警与曝光元数据须逐产品核对。';
    }
    if(f.survey==='2M'){
      const psc=/\b(?:fp_)?psc\b|点源目录/.test(context),xsc=/\b(?:fp_)?xsc\b|扩展源目录/.test(context);
      if(psc!==xsc&&(psc?f.table!=='fp_psc':!/xsc$/i.test(f.table)))
        return '需核对 2MASS 点源与扩展源表的区别。';
    }
  }
  return null;
}
function review(key,plain,fields,original=plain,claim=''){
  const r=issues.get(key),headers=fields.filter(f=>f.header);
  if(headers.length&&r&&r.survey!=='GEN'&&!fields.some(f=>f.header?applies(r,f):
      ['local','derived'].includes(f.route)||r.survey==='GA'&&(f.route==='datalink'||/^gaiadr/i.test(f.table))))
    return '检查项的巡天、发布版或产品与表头证据不符，请按实际产品分开核对。';
  const product=productError(plain,headers,norm(claim));
  if(product)return product;
  const words=plain.replace(/\b(?:sector|quarter|campaign)\s*\d+\b/g,'').match(/\b[a-z0-9][a-z0-9_-]*\b/g)||[];
  const scopes=new Set(headers.map(f=>f.survey));
  if(r&&bySurvey.has(r.survey))scopes.add(r.survey);
  const mentioned=mentions(words);
  if(!mentioned.size)for(const name of mentions(norm(claim).match(/\b[a-z0-9][a-z0-9_-]*\b/g)||[]))mentioned.add(name);
  if(/\bdesi\s+legacy\b/.test(plain)){mentioned.delete('DI');mentioned.add('LS')}
  for(const survey of mentioned)scopes.add(survey);
  if(mentioned.size===1&&headers.length&&!headers.some(f=>mentioned.has(f.survey)))
    return '意见指向的巡天与表头记录不符，请复核原始产品和镜像。';
  if(!mentioned.size&&/\bgaia\s*(?:e?dr\s*\d+)?\b|盖亚/.test(plain)&&headers.length===fields.length&&
    headers.length&&!headers.some(f=>f.table.startsWith('external.')))
    return 'Gaia 的列需要对应的数据模型证据。其他服务的同名列请注明产品和入口。';
  if(!scopes.size&&!words.some(w=>knownTables.has(w)))return null;
  const covered=word=>fields.some(f=>norm(f.column)===word||norm(f.table).split('.').includes(word)||
    norm(f.header).split('.').includes(word)||norm(f.retrievalType)===word);
  for(const [,name] of plain.matchAll(/\b([a-z][\w]*(?:\.[a-z][\w]*)+)\b/g)){
    const parts=name.split('.'),column=parts.pop(),table=parts.join('.');
    if(knownTables.has(table)&&!fields.some(f=>norm(f.table)===table&&norm(f.column)===column))
      return '意见所指的表和字段与下载的表头证据不匹配。';
  }
  const versions=[...new Set(version(plain))];
  for(const f of headers){
    if(scopes.size===1&&!/gaia|盖亚/.test(plain)&&versions.length===1&&!matches(f,versions[0]))
      return '意见指定的发布版与字段表头不符。';
  }
  for(const [,token,quoted] of plain.matchAll(/(?:字段|列名|\b(?:column|field)(?: named)?\b)\s*[\x60"“']?([a-z][\w]*)\b|\x60([a-z][\w]*)\x60/gi)){
    const word=token||quoted;
    if((quoted||!ordinaryWords.has(word))&&!covered(word)&&!aliases.has(word))return '请核对意见中明确指定的字段 '+word+'。';
  }
  const styled=new Set((original.match(/\b[a-zA-Z0-9_]*[A-Z][a-zA-Z0-9_]*\b/g)||[]).map(norm));
  for(const w of words){
    if(covered(w))continue;
    if(['field','column'].includes(w)&&!styled.has(w))continue;
    const candidate=[...scopes].some(s=>namesFor(s).has(w))||
      (w.length>=5&&catalogNames.has(w)&&!aliases.has(w)&&!knownTables.has(w)&&
        (styled.has(w)||w==='zwarning'||/字段|列名/.test(plain)));
    if((w.includes('_')||candidate)&&(!aliases.has(w)||candidate)&&
      (w.includes('_')||/字段|列名|核对|查询|读取|采用|检查|使用|补充|提供|校验|筛选|剔除|检验|指定|添加|缺少|缺失|column\b|field\b|\x60/.test(plain)))
      return '请逐一核对字段及表名，尚缺 '+w+' 的证据。';
  }
  return null;
}
module.exports={lookup,list,known,check,candidates,review,version,codeOf};
if(require.main===module){
  const help='node scripts/fields.js --list [--survey=ZT] [--release=DR24] [--find=catflags]\n'+
    'node scripts/fields.js ztf.dr24.lightcurve [catflags] [--proof]';
  try{
    const args=[],flags={};
    for(const a of process.argv.slice(2)){
      const m=/^--(survey|release|find)=(.+)$/.exec(a);
      if(m)flags[m[1]]=m[2];
      else if(['--list','--proof','--help'].includes(a))flags[a.slice(2)]=true;
      else if(a.startsWith('--'))throw Error(help);
      else args.push(a);
    }
    if(flags.help){console.log(help);return}
    let result;
    if(!args.length&&(flags.list||flags.find||flags.survey)&&!flags.proof){
      if(flags.survey&&!codeOf(flags.survey))throw Error('未收录的巡天代码。'+help);
      result=list(flags.survey,flags.release,flags.find);
    }else{
      if(args.length<1||args.length>2||flags.list||flags.survey||flags.release||flags.find||flags.proof&&args.length!==2)
        throw Error(help);
      const x=lookup(...args);
      if(flags.proof&&!x.proof)throw Error('没有匹配的表头记录。先核对产品、大小写及发布版，不能据此扣分。');
      result=flags.proof?x.proof:x;
    }
    console.log(JSON.stringify(result,null,2));
  }catch(e){console.error(e.message);process.exitCode=1}
}
