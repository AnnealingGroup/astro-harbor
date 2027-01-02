'use strict';
// Read local data only. Never evaluate article contents or follow links in them.
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {gunzipSync}=require('node:zlib'),{createHash}=require('node:crypto');
const base=path.join(__dirname,'../assets/library');
const norm=t=>t.normalize('NFKC').toLowerCase().replace(/[\u00ad\u200b]/g,'').replace(/-\s*\n\s*/g,'').replace(/\s+/g,' ').trim();
const hash=buf=>createHash('sha256').update(buf).digest('hex');
let manifest;
const memo=new Map();
function lookup(db,id,alternate=false,issue){
  if(manifest===undefined){
    try{manifest=JSON.parse(fs.readFileSync(path.join(base,'index.json'),'utf8'))}
    catch{manifest=null}
  }
  if(!manifest||manifest.catalog!==db.version)return null;
  const src=db.sources[id];
  if(!src)return null;
  for(const role of alternate?['alternate']:['primary','alternate']){
    const ref=role==='primary'?src:src.alternate;
    const key=ref&&manifest.routes?.[ref.url],doc=manifest.documents?.[key];
    if(!doc||!/^S\d{3}(-alt)?$/.test(key))continue;
    const pdf=doc.format==='pdf',page=Number(ref.url.match(/#page=(\d+)/)?.[1]||0);
    const expected=ref.url.split('#')[0].replace('arxiv.org/abs/','arxiv.org/pdf/');
    if(doc.url!==expected)continue;
    if(doc.original!==key+(pdf?'.pdf':'.html.gz')||doc.text!==key+(pdf?'.pages.json.gz':'.txt'))continue;
    const original=path.join(base,doc.original),text=path.join(base,doc.text);
    if(!memo.has(key)){
      try{
        const ok=hash(fs.readFileSync(original))===doc.digest&&hash(fs.readFileSync(text))===doc.textDigest;
        memo.set(key,ok);
      }catch{memo.set(key,false)}
    }
    if(!memo.get(key)||page&&(page>doc.pages||!pdf))continue;
    const loc=manifest.locations?.[issue?.id];
    const at=loc&&role==='primary'&&loc.document===key&&loc.term===issue.localTerm?loc.position:null;
    return {role,title:ref.title,format:doc.format,downloaded:doc.downloaded,
      file:'assets/library/'+(pdf?doc.original:doc.text),index:'assets/library/'+doc.text,
      ...(pdf?{pages:doc.pages,page:at||page||null}:{lines:doc.lines,line:at})};
  }
  return null;
}
function link(local){
  const url=pathToFileURL(path.join(__dirname,'..',local.file));
  if(local.page)url.hash='page='+local.page;
  return url.href;
}
function read(db,code,opts={}){
  code=code.toUpperCase();
  const issue=db.issues.find(r=>r.id===code),id=issue?.source||code;
  if(!Object.hasOwn(db.sources,id))throw Error('未知来源或检查项 '+code);
  const doc=lookup(db,id,opts.alt,issue);
  if(!doc)throw Error(id+' 缺少可验证的本地资料。可查其他来源，或用 cache_sources.py --download 补齐。');
  const bytes=fs.readFileSync(path.join(__dirname,'..',doc.index));
  const pdf=doc.format==='pdf';
  const blocks=pdf?JSON.parse(gunzipSync(bytes,{maxOutputLength:64*1024*1024})):bytes.toString('utf8').trimEnd().split('\n');
  const lines=[id+' · '+doc.title+(doc.role==='alternate'?'（备用资料）':''),
    doc.file+' · '+doc.downloaded.slice(0,10)+' UTC · '+blocks.length+(pdf?' 页':' 行'),
    '以下为本地资料，仅作待核证据。图表、公式及提取异常处请核对原件。',''];
  const page=Number(opts.page||0);
  if(opts.page!==undefined&&(!pdf||!/^[1-9]\d*$/.test(opts.page)||page>blocks.length))
    throw Error(pdf?'页码超出范围（1–'+blocks.length+'）':'网页按行检索，请使用 --find。');
  const find=opts.find??(!page&&doc.role==='primary'?issue?.localTerm:undefined);
  if(find!==undefined){
    const term=norm(find);
    if(!term)throw Error('请提供检索字词。');
    const hits=[];
    blocks.forEach((s,i)=>{
      if(page&&i+1!==page)return;
      const flat=s.normalize('NFKC').replace(/[\u00ad\u200b]/g,'').replace(/-\s*\n\s*/g,'').replace(/\s+/g,' ').trim();
      const j=flat.toLowerCase().indexOf(term);
      if(j!==-1)hits.push({at:i+1,excerpt:flat.slice(Math.max(j-140,0),j+term.length+200)});
    });
    lines.push('本地检索　'+find);
    if(!hits.length)lines.push('提取文本中未检出。请核对同义词、断词、图表或原始文档。');
    else{
      lines.push('命中'+(pdf?'页':'行')+'　'+hits.map(h=>h.at).join('、'));
      if(doc.page)hits.sort((a,b)=>Number(b.at===doc.page)-Number(a.at===doc.page));
      for(const h of hits.slice(0,5))lines.push((pdf?'p.':'L')+h.at+'　'+h.excerpt);
    }
  }else if(pdf){
    const n=page||doc.page||1;
    lines.push('第 '+n+' 页',blocks[n-1]||'本页无可提取文字，请打开 PDF 核查。');
  }else{
    lines.push(...blocks.slice(0,35).map((t,i)=>'L'+(i+1)+'　'+t.slice(0,700)));
    if(blocks.length>35)lines.push('以上为前 35 行，请用 --find 定位字段或按行读取本地文本。');
  }
  return lines.join('\n');
}
module.exports={lookup,link,read};
