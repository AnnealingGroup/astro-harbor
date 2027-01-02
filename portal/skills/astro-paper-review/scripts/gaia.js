'use strict';
// ESA public archive snapshot. Lookup never sends a target ID or a manuscript anywhere.
const db=require('../assets/gaia/fields.json');
const own=(o,k)=>Object.hasOwn(o,k);
const norm=s=>typeof s==='string'?s.trim().toLowerCase():'';
const endpoint=db.metadata.endpoint;
function release(value){
  const match=/^(?:gaia[\s_-]*)?dr\s*([34])$/i.exec(norm(value));
  return match?'DR'+match[1]:null;
}
function tableOf(rel,table){
  const r=db.releases[rel],parts=norm(table).split('.');
  if(!r||parts.length>2||parts.length===2&&parts[0]!==r.schema)return null;
  const key=parts.at(-1);
  if(!own(r.tables,key))return null;
  const t=r.tables[key];
  return t.route==='datalink'&&parts.length===2?null:t;
}
function suggestions(rel,field){
  return Object.entries(db.releases[rel].tables).filter(([,t])=>own(t.fields,field))
    .map(([,t])=>({route:t.route,table:t.table}));
}
// A receipt attests a one-row header check only. A manually supplied narrative isn't a receipt.
function validProbe(p,t,column){
  return !!p&&t.route==='tap'&&p.endpoint===endpoint&&p.mode==='async'&&
    p.table===t.table&&p.query==='SELECT TOP 1 * FROM '+t.table&&p.rows===1&&
    typeof p.checked==='string'&&/^\d{4}-\d\d-\d\dT.*(?:Z|\+00:00)$/.test(p.checked)&&
    Number.isFinite(Date.parse(p.checked))&&Date.parse(p.checked)<=Date.now()+300000&&
    /^[a-f0-9]{64}$/.test(p.sha256)&&Array.isArray(p.columns)&&p.columns.includes(column)&&
    p.columns.length===Object.keys(t.fields).length&&new Set(p.columns).size===p.columns.length&&
    p.columns.every(k=>typeof k==='string'&&own(t.fields,k));
}
function lookup(version,table,column,probe){
  const rel=release(version),name=norm(column);
  if(!rel||!/^[a-z][a-z_0-9]*$/.test(name))throw Error('请给出 DR3 或 DR4 和单一字段名。');
  const t=tableOf(rel,table);
  const common={release:rel,column:name,snapshot:db.snapshot};
  if(!t||!own(t.fields,name)){
    const other=rel==='DR4'?'DR3':'DR4';
    const derived=own(db.derived,name)&&t?.table===db.releases[rel].schema+'.gaia_source'?db.derived[name]:null;
    const result={...common,table,found:false,status:derived?'derived':'not_listed',
      reason:derived?'该名称在本工具中表示本地推导值，不可作为原表列查询。':
      !t?'未在该版找到此表或访问方式有误。':'该字段未列于所选表。未命中只限本次快照。',
      alternatives:suggestions(rel,name),otherRelease:{release:other,matches:suggestions(other,name)}};
    if(derived){
      result.definition=derived;
      result.proof={release:rel,column:name,route:'derived',formula:derived.formula+' ('+derived.unit+')',
        evidence:t.table+' · '+derived.inputs.join(', ')+' · '+derived.description};
    }
    return result;
  }
  const definition=t.fields[name];
  const p=probe??db.examples[t.table];
  if(probe!==undefined&&!validProbe(probe,t,name))throw Error('查询回执与指定服务、表、列集合、时间或查询不符。');
  const verified=validProbe(p,t,name);
  const status=t.route==='datalink'?'datalink':verified?'query':'metadata';
  const proof={release:rel,table:t.table,column:name,route:status,found:true,evidence:t.source};
  const result={...common,found:true,status,table:t.table,definition,proof};
  if(t.route==='datalink'){
    proof.retrievalType=t.retrievalType;
    result.checked=t.checked;
    result.guidance='通过 DataLink 获取，核实产品、源覆盖和序列化格式。不能将产品名用作 TAP 表名。';
  }else{
    proof.endpoint=endpoint;
    result.checked=verified?p.checked:db.metadata.checked;
    result.adql='SELECT TOP 1 '+name+' FROM '+t.table;
    if(verified){
      proof.test=p.query+' · '+p.checked;
      if(probe)proof.probe=probe;
      result.verifiedQuery=p.query;
      result.guidance='实测查询返回一行且表头包含此列。未证明特定源有值、该列非空或服务此刻可用。';
    }else result.guidance='ESA 的两份表结构一致。单列 ADQL 为候选语句，尚未实测。';
  }
  return result;
}
function check(f,inGaiaContext=false){
  if(!f||['local','derived'].includes(f.route))return null;
  const isGaia=inGaiaContext||/^gaia(?:edr|dr|fpr)/i.test(f.table)||f.route==='datalink'||
    /(?:^|\.)esac\.esa\.int\b/i.test(f.endpoint)||/gaia/i.test(f.release);
  if(!isGaia)return null;
  const rel=release(f.release);
  if(!rel)return '本库覆盖 Gaia DR3 和 DR4，其他版本需另核实际入口。';
  const t=tableOf(rel,f.table),k=norm(f.column);
  if(!t||!own(t.fields,k))return 'Gaia '+rel+' 该表列未在本版快照匹配。请排查跨版、表名、产品与派生量。';
  if(t.route==='datalink'){
    if(f.route!=='datalink'||f.retrievalType!==t.retrievalType)
      return '该产品须核对 DataLink 获取方式 '+t.retrievalType+'，不能作为 TAP 表查询。';
    return null;
  }
  if(norm(f.endpoint).replace(/\/(?:sync|async)\/?$|\/$/,'')!==endpoint||norm(f.table)!==t.table)
    return '该核查仅适用于 ESA 公共 TAP 和带正确发布版前缀的完整表名。';
  if(f.route==='metadata')return null;
  const probe=f.probe??db.examples[t.table];
  if(f.route!=='query'||!validProbe(probe,t,k)||f.test!==probe.query+' · '+probe.checked)
    return '仅有表结构或文字声明。请核对该表实际查询回执，或去掉直接查询要求。';
  return null;
}
function entries(rel,term){
  const tables=db.releases[rel].tables,out=[];
  for(const t of Object.values(tables)){
    if(term===undefined)out.push({table:t.table,route:t.route,fields:Object.keys(t.fields).length,retrievalType:t.retrievalType,source:t.source});
    else for(const [column,x] of Object.entries(t.fields)){
      if([column,t.table,x.description,x.ucd].some(s=>norm(s).includes(norm(term))))
        out.push({table:t.table,column,route:t.route,type:x.type,unit:x.unit,description:x.description});
    }
  }
  return out;
}
// Representative columns for the existing survey-risk checklist. Check their scope per paper.
const hints={
  'GA-01':['vari_spurious_signals','spearman_corr_ipd_g_fov','scan_angle_model_ampl_sig_g_fov'],
  'GA-02':['spurious_signal','phot_g_corr_ipd','phot_g_scanangle_sig24'],
  'GA-03':['spurious_signal','astro_circ_freq','astro_circ_scanangle_freq_offset','astro_circ_scanangle_freq_fap'],
  'GA-06':['xp_summary','bp_n_contaminated_transits','bp_n_blended_transits','rp_n_contaminated_transits','rp_n_blended_transits'],
  'GA-07':['xp_continuous_mean_spectrum','bp_coefficient_correlations','rp_coefficient_correlations'],
  'GA-08':['astrophysical_parameters','mh_gspphot','teff_gspphot','logg_gspphot'],
  'GA-09':['nss_two_body_orbit','nss_solution_type','period'],
  'GA-10':['all_source_rvs','rv_invalid_reason','radial_velocity_single_is_valid'],
  'GA-11':['rvs_epoch_parameters_single','rv_invalid_reason','emission_lines'],
  'GA-12':['gaia_source','bp_rp','phot_g_mean_mag'],
  'GA-13':['gaia_source','radial_velocity','radial_velocity_error']
};
function issueFields(issue){
  if(!own(hints,issue.id)||!release(issue.release))return [];
  const [table,...columns]=hints[issue.id];
  return columns.map(k=>lookup(issue.release,table,k).proof).filter(Boolean);
}
module.exports={lookup,release,check,tableOf,validProbe,entries,issueFields};
if(require.main===module){
  const fs=require('node:fs');
  const usage='node scripts/gaia.js DR4 表或产品 字段 [--proof] [--probe=回执.json] [--text]\n'+
    'node scripts/gaia.js DR3 --list | --find=关键词 [--text]';
  try{
    const args=process.argv.slice(2);
    if(args.includes('--help')){console.log(usage);process.exit(0)}
    const opts={},pos=[];
    for(const s of args){
      if(['--proof','--text','--list'].includes(s))opts[s.slice(2)]=true;
      else if(s.startsWith('--find='))opts.find=s.slice(7);
      else if(s.startsWith('--probe='))opts.probe=JSON.parse(fs.readFileSync(s.slice(8),'utf8').replace(/^\uFEFF/,''));
      else if(s.startsWith('--'))throw Error(usage);
      else pos.push(s);
    }
    const r=release(pos[0]);
    if(!r||opts.list&&opts.find!==undefined||opts.find!==undefined&&!norm(opts.find))throw Error(usage);
    let out;
    if(opts.list||opts.find!==undefined){
      if(pos.length!==1||opts.proof||opts.probe!==undefined)throw Error(usage);
      out=entries(r,opts.find);
      if(opts.text)out=out.map(x=>Object.values(x).map(y=>y??'—').join(' | ')).join('\n');
    }else{
      if(pos.length!==3||opts.proof&&opts.text)throw Error(usage);
      out=lookup(...pos,opts.probe);
      if(opts.proof){
        if(!out.proof)throw Error(out.reason+' 未生成字段核验记录。');
        out=out.proof;
      }else if(opts.text){
        const x=out,def=x.definition||{};
        out=[r+' · '+x.table+'.'+x.column+' · '+x.status,x.guidance||x.reason,def.description,
          def.type&&[def.type,def.arraysize,def.unit,def.ucd].filter(Boolean).join(' · '),def.formula,
          x.proof?.retrievalType,x.verifiedQuery||x.adql,x.checked,x.proof?.evidence,
          x.alternatives?.length?'本版同名字段　'+x.alternatives.map(y=>y.route+' '+y.table).join('、'):null,
          x.otherRelease?.matches.length?x.otherRelease.release+' 同名字段　'+x.otherRelease.matches.map(y=>y.table).join('、'):null].filter(Boolean).join('\n');
      }
    }
    console.log(typeof out==='string'?out:JSON.stringify(out,null,2));
  }catch(e){console.error(e.message);process.exitCode=1}
}
