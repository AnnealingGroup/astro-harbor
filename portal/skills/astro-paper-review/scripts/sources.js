'use strict';
// Offline only. A link report can select a catalogue URL but cannot supply a new one.
const fs=require('node:fs'),path=require('node:path');
const library=require('./library.js');
function snapshot(db,file){
  const defaultPath=path.join(__dirname,'../references/link-status.json');
  const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
  const valid=s=>s?.catalog===db.version&&s.links&&typeof s.links==='object'&&!Array.isArray(s.links);
  let saved={};
  if(fs.existsSync(defaultPath)){
    const s=read(defaultPath);
    if(valid(s))saved=s.links;
  }
  if(file===undefined)return saved;
  const report=read(file);
  if(!valid(report))throw Error('链接核查结果格式不正确或与当前库版本不符。');
  return {...saved,...report.links};
}

function resolve(db,id,checks,issue){
  const src=db.sources[id];
  const routes=[src,src.alternate].filter(Boolean).map(s=>{
    const row=checks[s.url];
    const current=row && row.expect===s.expect && Number.isFinite(Date.parse(row.checked));
    const ok=current&&row.status==='ok'&&row.http===200&&/^https:\/\//i.test(s.url);
    return {title:s.title,url:ok?s.url:null,status:ok?'ok':current&&row.status!=='ok'?row.status:'unchecked',
      checked:current?row.checked:null};
  });
  const [primary,other]=routes;
  const local=library.lookup(db,id,false,issue);
  if(primary.url)return {...primary,local,route:'primary',...(other?.url?{alternate:other}:{})};
  if(other?.url)return {...other,local,route:'alternate',primaryStatus:primary.status};
  return {...primary,local,route:'unavailable',...(other?{alternateStatus:other.status}:{})};
}

function citation(db,id,checks,author,issue){
  const ref=resolve(db,id,checks,issue);
  const name=ref.route==='alternate'?'备用资料':'参考资料';
  const info=ref.url?name+'　['+ref.title+']('+ref.url+')':ref.local?
    '资料题名　'+ref.local.title+'。在线入口待核。':
    '待核资料　'+ref.title+'。当前未核实可用入口，以下问题仅供核查。';
  if(author)return info;
  const loc=ref.local;
  const first=loc?'本地'+(loc.role==='alternate'?'备用':'')+'资料　['+loc.title+']('+library.link(loc)+')'+
    (loc.page?' · 第 '+loc.page+' 页':loc.line?' · 第 '+loc.line+' 行':'')+' · 下载于 '+loc.downloaded.slice(0,10)+' UTC\n\n':'';
  return first+info+'\n\n来源　'+id+' · '+(ref.checked?ref.checked.slice(0,10)+' UTC':'未检查')+
    ' · '+(ref.url?'上次检查链接可达，适用性须另核':loc?'在线链接待核，请核对本地版本':'来源待核，不能据此扣分或否决')+
    (ref.primaryStatus?' · 主链接 '+ref.primaryStatus:!ref.url?' · '+ref.status:'')+
    (ref.alternateStatus?' · 备用 '+ref.alternateStatus:'');
}

// The library describes instrument risks. A bare reference cannot locate a finding in a paper.
function onlyReference(value,db){
  let text=String(value||'').trim().replace(/^来源[：:\s]*/,'');
  if(!text)return false;
  text=text.replace(/^\[[^\]]*\]\(((?:https?|file):\/\/[^\s]+)\)$/,'$1');
  if(Object.hasOwn(db.sources,text.toUpperCase())||
     db.issues.some(r=>r.id===text.toUpperCase()))return true;
  if(/^(?:assets[\\/]library[\\/]|file:\/\/\S*\/assets\/library\/)S\d{3}(?:-alt)?\.(?:pdf|txt|html\.gz|pages\.json\.gz)(?:#page=\d+)?$/i.test(text))return true;
  return Object.values(db.sources).some(s=>[s,s.alternate].some(r=>r&&
    (text===r.title||text.replace(/#page=\d+$/,'')===r.url.replace(/#page=\d+$/,''))));
}
module.exports={snapshot,resolve,citation,onlyReference};
