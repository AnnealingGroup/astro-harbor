'use strict';

// Match evidence is local and must come from the reviewed paper's curated text.
function overlapStatus(m) {
  const validDate = v => typeof v==='string' && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10)===v;
  const int = x => Number.isSafeInteger(x) && x>=0;
  if (!m || m.schema!=='astro-overlap-1' || !/^(?:\d{4}\.\d{4,5}|astro-ph\/\d{7})v[1-9]\d*$/.test(m.arxiv)
      || !validDate(m.cutoff) || !validDate(m.source_date) || !int(m.tokens) || !m.tokens ||
      !int(m.source_tokens) || !m.source_tokens || !int(m.matched) || m.matched>m.tokens ||
      !Array.isArray(m.positions) || !int(m.strong_paragraphs) ||
      !['distinct','same_work','checked'].every(k=>typeof m[k]==='boolean') ||
      typeof m.target_id!=='string' || typeof m.exclusions!=='string' || typeof m.target_name!=='string')
    throw new Error('请使用 arxiv_check.py 生成的有效比对报告。');
  let covered=0, strong=0, tokens=0;
  const seen=new Set();
  for (const p of m.positions) {
    if (!p || !['matched','tokens','longest_run','target_paragraph','source_paragraph','target_start','source_start'].every(k=>int(p[k])&&p[k]>0)
        || p.longest_run<8 || p.longest_run>p.matched || p.matched>p.tokens ||
        p.target_start+p.longest_run-1>p.tokens || p.source_start+p.longest_run-1>m.source_tokens ||
        seen.has(p.target_paragraph)) throw new Error('段落匹配明细无效。');
    seen.add(p.target_paragraph);covered+=p.matched;tokens+=p.tokens;
    if(p.longest_run>=40)strong++;
  }
  if(covered!==m.matched || strong!==m.strong_paragraphs || tokens>m.tokens)throw new Error('正文计数与段落明细不符。');
  const base=id=>id.replace(/v\d+$/,'');
  const label='arXiv:'+m.arxiv+' · '+covered+'/'+m.tokens+'（'+(100*covered/m.tokens).toFixed(2)+'%），长段 '+strong;
  const result=(status,why)=>({status,detail:label+' · '+why,arxiv:m.arxiv,source_date:m.source_date,
    cutoff:m.cutoff,exclusions:m.exclusions,target_name:m.target_name,matched:covered,tokens:m.tokens,strong});
  if(m.same_work || base(m.arxiv)===base(m.target_id)) return result('excluded','同一工作，排除');
  if(m.source_date>m.cutoff) return result('excluded','该版本时间较晚，应另查更早版本');
  if(covered*100<35*m.tokens) return result('below','该候选未达文本复核线');
  if(!m.checked||!m.distinct||!m.exclusions.trim()||m.source_date===m.cutoff)
    return result('review','核实时间、独立稿件关系和排除范围');
  if(m.tokens>=400 && m.source_tokens>=280 && strong>=2 && covered*10>=7*m.tokens)
    return result('veto','核心正文高度重复');
  return result('review','达到复核线，未满足全部直接否决条件');
}

// Levels and evidence are supplied by the reviewer. Never infer a veto from points.
function score(values, options = {}) {
  const ids = ["A1","A2","B1","B2","C1","C2","D1","D2","D3","E1","E2","F1","F2"];
  const weights = [4,6,7,8,7,8,10,10,10,12,8,6,4];
  if (!Array.isArray(values) || values.length !== ids.length)
    throw new Error('按 A1 A2 B1 B2 C1 C2 D1 D2 D3 E1 E2 F1 F2 传入 13 个等级。缺项用 U。');
  const rows = ids.map((id, i) => {
    const v = values[i];
    if (!['number','string'].includes(typeof v) || !/^(?:[0-5]|U)$/i.test(String(v)))
      throw new Error(id + ' 只接受 0–5 整数或 U。');
    const level = /^U$/i.test(String(v)) ? null : Number(v);
    return {id, weight: weights[i], level, points: level === null ? null : weights[i] * level / 5};
  });
  function summarize(part) {
    const max = part.reduce((s,r) => s + r.weight, 0);
    const known = part.filter(r => r.level !== null);
    const covered = known.reduce((s,r) => s + r.weight, 0);
    const points = covered ? known.reduce((s,r) => s + r.weight * r.level, 0) / 5 : null;
    return {max, points, covered, missing: max - covered};
  }
  const groups = Object.fromEntries([...('ABCDEF')].map(g => [g,summarize(rows.filter(r=>r.id[0]===g))]));
  const summary = summarize(rows);
  const full = !summary.missing && !options.partial;
  const total = full ? summary.points : null;
  const low = (letters, limit) => rows.filter(r => letters.includes(r.id[0]) && r.level !== null && r.level < limit).map(r=>r.id);
  const weak = low('BCDE',3), reporting = low('AF',2);
  const unknown = rows.filter(r=>r.level===null).map(r=>r.id);
  const notes = [];
  if (options.partial) notes.push('仅有片段，不作全文技术评分');
  if (unknown.length) notes.push('待查 ' + unknown.join('、'));
  if (weak.length) notes.push('核心项低于 3 级 ' + weak.join('、'));
  if (reporting.length) notes.push('文献或报告项低于 2 级 ' + reporting.join('、'));
  if (options.internal) notes.push('前人工作仅据文内比较');
  if (options.review) notes.push('可能影响判定的疑点尚未核清');
  const matches=(options.matches||[]).map(overlapStatus);
  for(const m of matches)notes.push(m.detail);
  const duplicate=options.partial ? null : matches.find(m=>m.status==='veto');
  const overlapPending=matches.some(m=>m.status==='review');
  const code = duplicate ? 'V5' : options.veto || '';
  if (code && !/^V[1-5]$/.test(code)) throw new Error('否决类别应为 V1 至 V5。');
  const clean = key => typeof options[key] === 'string' ? options[key].trim() : '';
  const evidence = {code, item:clean('item'), source:clean('source'), impact:clean('impact'),
                    remaining:clean('remaining'), verified:options.verified === true};
  if(duplicate) Object.assign(evidence,{item:'',verified:true,
    source:'https://arxiv.org/abs/'+duplicate.arxiv+' · '+duplicate.source_date+'，截止 '+duplicate.cutoff,
    impact:duplicate.detail,remaining:duplicate.exclusions});
  const issues = [];
  if (code) {
    if (!evidence.source || !evidence.impact || !evidence.remaining)
      issues.push('需列出证据位置、决定性影响和其余证据');
    if (!evidence.verified) issues.push('否决条件尚未核实');
    if (code !== 'V5' && !low('BCDE',2).includes(evidence.item))
      issues.push('请核对直接关联的核心项及其严重程度，不要为否决倒推分数');
    if (!full && !duplicate) issues.push('仅可核查具体主张，不能据此否决全文');
  }
  notes.push(...issues);
  const vetoed = Boolean(duplicate || (code && full && !issues.length && !options.review));
  let status, verdict, band = null;
  if (duplicate) [status,verdict] = ['veto','一票否决 · V5 核心正文高度重复'];
  else if (!full) [status,verdict] = ['partial','材料不足，暂不总评'];
  else if (vetoed) [status,verdict] = ['veto','一票否决 · '+code+' 本版不通过'];
  else if (options.review || issues.length || overlapPending) [status,verdict] = ['review','待复核'];
  else if (weak.length) [status,verdict] = ['major','需大修'];
  else if (total < 60 || reporting.length) [status,verdict] = ['revise','需修订'];
  else {
    band = total >= 90 ? '优秀' : total >= 80 ? '很好' : total >= 70 ? '良好' : '基本达标';
    status = 'graded';
    verdict = band;
  }
  if (options.internal) verdict += '（文内暂评）';
  return {version:3,matches,status,verdict,band,total,summary,groups,notes,vetoed,evidence:code?evidence:null,rows};
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = score;
  module.exports.overlapStatus = overlapStatus;
  if (require.main === module) {
    const args = process.argv.slice(2);
    const usage = 'node score.js A1 A2 B1 B2 C1 C2 D1 D2 D3 E1 E2 F1 F2 [--taste=T1,T2,T3,T4,T5] [--partial] [--internal] [--review] [--match=比对报告.json]\n'+
      '否决检查附加 --veto=V1 --item=C1 --source=位置 --impact=失效原因 --remaining=其他证据 --verified';
    if (args.includes('--help')) console.log(usage);
    else {
      try {
        const opts = {}, values = [];
        let taste;
        for (const arg of args) {
          if (arg.startsWith('--taste=')) taste=arg.slice(8);
          else if (arg.startsWith('--match=')) {
            const content=require('node:fs').readFileSync(arg.slice(8),'utf8').replace(/^\uFEFF/,'');
            (opts.matches ||= []).push(JSON.parse(content));
          } else if (/^--(partial|internal|review|verified)$/.test(arg)) opts[arg.slice(2)] = true;
          else if (/^--(veto|item|source|impact|remaining)=/.test(arg)) {
            const pos = arg.indexOf('=');
            opts[arg.slice(2,pos)] = arg.slice(pos+1);
          } else if (arg.startsWith('--')) throw new Error('无法识别的选项 '+arg);
          else values.push(arg);
        }
        if (!opts.veto && ['item','source','impact','remaining','verified','veto'].some(k=>k in opts))
          throw new Error('否决记录缺少有效的 --veto=V1 至 V5 类别。');
        const result=score(values,opts);
        if(taste!==undefined)result.dual=require('./taste.js').combine(result,taste,opts);
        console.log(JSON.stringify(result,null,2));
      } catch (e) { console.error(e.message+'\n'+usage);process.exitCode=1; }
    }
  }
}
