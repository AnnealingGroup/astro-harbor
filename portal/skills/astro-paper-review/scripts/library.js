'use strict';
// Local-first reference library with transparent on-demand HTTPS fetch and SHA-256 verification.
// Never evaluate article contents or follow links in them.
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {gunzipSync}=require('node:zlib'),{createHash}=require('node:crypto'),{execFileSync}=require('node:child_process');
const DEFAULT_LOCAL=path.join(__dirname,'../assets/library');
const SYSTEM_LIBRARY='/var/lib/gaia-review/library';
const DEFAULT_LIBRARY_URL=(process.env.ASTRO_REVIEW_LIBRARY_URL||'https://astro.deltae.tech/library').replace(/\/+$/,'');
const OFFLINE=/^(1|true|yes)$/i.test(process.env.ASTRO_REVIEW_LIBRARY_OFFLINE||'');
const SAFE_FILE=/^S\d{3}(?:-alt)?\.(?:pdf|txt|html\.gz|pages\.json\.gz)$/;
const norm=t=>t.normalize('NFKC').toLowerCase().replace(/[\u00ad\u200b]/g,'').replace(/-\s*\n\s*/g,'').replace(/\s+/g,' ').trim();
const hash=buf=>createHash('sha256').update(buf).digest('hex');
function resolveBase(){
  if(process.env.ASTRO_REVIEW_LIBRARY_DIR)return path.resolve(process.env.ASTRO_REVIEW_LIBRARY_DIR);
  if(fs.existsSync(path.join(DEFAULT_LOCAL,'index.json')))return DEFAULT_LOCAL;
  if(fs.existsSync(path.join(SYSTEM_LIBRARY,'index.json')))return SYSTEM_LIBRARY;
  return DEFAULT_LOCAL;
}
let manifest;
let manifestBase;
const memo=new Map();
function downloadSync(url,dest){
  if(!/^https:\/\//i.test(url))throw Error('仅允许通过 HTTPS 下载参考资料库：'+url);
  const dir=path.dirname(dest);
  fs.mkdirSync(dir,{recursive:true});
  const tmp=dest+'.tmp.'+process.pid+'.'+Date.now();
  const script=`
    const fs=require('node:fs');
    const [url,out]=process.argv.slice(1);
    (async()=>{
      const ac=new AbortController();
      const t=setTimeout(()=>ac.abort(),60000);
      try{
        const res=await fetch(url,{redirect:'follow',signal:ac.signal});
        if(!res.ok)throw new Error('HTTP '+res.status+' for '+url);
        const buf=Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(out,buf);
      }finally{clearTimeout(t);}
    })().catch(e=>{console.error(e&&e.message?e.message:String(e));process.exit(1);});
  `;
  try{
    execFileSync(process.execPath,['-e',script,url,tmp],{stdio:['ignore','ignore','pipe'],timeout:65000});
    return tmp;
  }catch(e){
    try{fs.rmSync(tmp,{force:true})}catch{}
    return null;
  }
}
function loadManifest(db,autoFetch){
  const base=resolveBase();
  if(manifest!==undefined&&manifestBase===base&&(manifest&&manifest.catalog===db.version||!autoFetch))return {base,manifest};
  manifestBase=base;
  try{
    const parsed=JSON.parse(fs.readFileSync(path.join(base,'index.json'),'utf8'));
    if(parsed&&parsed.catalog===db.version){manifest=parsed;return {base,manifest};}
  }catch{}
  manifest=null;
  if(!autoFetch||OFFLINE)return {base,manifest};
  const target=path.join(base,'index.json');
  const tmp=downloadSync(DEFAULT_LIBRARY_URL+'/index.json',target);
  if(!tmp)return {base,manifest};
  try{
    const parsed=JSON.parse(fs.readFileSync(tmp,'utf8'));
    if(parsed&&parsed.catalog===db.version&&parsed.routes&&parsed.documents){
      fs.renameSync(tmp,target);
      manifest=parsed;
    }else{
      fs.rmSync(tmp,{force:true});
    }
  }catch{
    try{fs.rmSync(tmp,{force:true})}catch{}
  }
  return {base,manifest};
}
function ensureFile(base,name,expectedSha,autoFetch){
  if(!SAFE_FILE.test(name))return false;
  const target=path.join(base,name);
  try{
    if(hash(fs.readFileSync(target))===expectedSha)return true;
  }catch{}
  if(!autoFetch||OFFLINE)return false;
  const tmp=downloadSync(DEFAULT_LIBRARY_URL+'/'+encodeURIComponent(name),target);
  if(!tmp)return false;
  try{
    const ok=hash(fs.readFileSync(tmp))===expectedSha;
    if(!ok){fs.rmSync(tmp,{force:true});return false;}
    fs.renameSync(tmp,target);
    return true;
  }catch{
    try{fs.rmSync(tmp,{force:true})}catch{}
    return false;
  }
}
function lookup(db,id,alternate=false,issue,autoFetch=false){
  const {base,manifest:cat}=loadManifest(db,autoFetch);
  if(!cat||cat.catalog!==db.version)return null;
  const src=db.sources[id];
  if(!src)return null;
  for(const role of alternate?['alternate']:['primary','alternate']){
    const ref=role==='primary'?src:src.alternate;
    const key=ref&&cat.routes?.[ref.url],doc=cat.documents?.[key];
    if(!doc||!/^S\d{3}(-alt)?$/.test(key))continue;
    const pdf=doc.format==='pdf',page=Number(ref.url.match(/#page=(\d+)/)?.[1]||0);
    const expected=ref.url.split('#')[0].replace('arxiv.org/abs/','arxiv.org/pdf/');
    if(doc.url!==expected)continue;
    if(doc.original!==key+(pdf?'.pdf':'.html.gz')||doc.text!==key+(pdf?'.pages.json.gz':'.txt'))continue;
    const cacheKey=base+'::'+key;
    if(!memo.get(cacheKey)){
      const ok=ensureFile(base,doc.text,doc.textDigest,autoFetch)&&ensureFile(base,doc.original,doc.digest,autoFetch);
      memo.set(cacheKey,ok);
    }
    if(!memo.get(cacheKey)||page&&(page>doc.pages||!pdf))continue;
    const loc=cat.locations?.[issue?.id];
    const at=loc&&role==='primary'&&loc.document===key&&loc.term===issue.localTerm?loc.position:null;
    return {role,title:ref.title,format:doc.format,downloaded:doc.downloaded,
      file:'assets/library/'+(pdf?doc.original:doc.text),index:'assets/library/'+doc.text,
      absFile:path.join(base,pdf?doc.original:doc.text),absIndex:path.join(base,doc.text),
      ...(pdf?{pages:doc.pages,page:at||page||null}:{lines:doc.lines,line:at})};
  }
  return null;
}
function link(local){
  const url=pathToFileURL(local.absFile||path.join(__dirname,'..',local.file));
  if(local.page)url.hash='page='+local.page;
  return url.href;
}
function read(db,code,opts={}){
  code=code.toUpperCase();
  const issue=db.issues.find(r=>r.id===code),id=issue?.source||code;
  if(!Object.hasOwn(db.sources,id))throw Error('未知来源或检查项 '+code);
  const doc=lookup(db,id,opts.alt,issue,!OFFLINE);
  if(!doc)throw Error(id+' 缺少可验证的本地资料，且未能从 '+DEFAULT_LIBRARY_URL+' 自动拉取。可检查网络，或运行 maintenance/restore_library.py 补齐。');
  const bytes=fs.readFileSync(doc.absIndex||path.join(__dirname,'..',doc.index));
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
