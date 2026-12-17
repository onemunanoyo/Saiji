// Compare visibility, not author intent. In particular a quoted attack can
// legitimately be negative in the source and hidden by the viewer's policy.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { digest, engine, privateDir, save } from './corpus.mjs';

export function summarize(records, split, before, after) {
  const totals = new Map();
  for (const r of records) {
    if (r.lang !== 'ja') continue;
    const label = r.is_harmful ? r.label : r.near_label;
    const kind = r.is_harmful ? 'positive' : r.hard_negative_type;
    if (r.split !== split || !['train','dev'].includes(split) || typeof r.text !== 'string' ||
        typeof r.is_harmful !== 'boolean' || ![label,kind].every(v=>typeof v==='string' && /^[a-z_]+$/.test(v))) {
      throw Error('Invalid Japanese record or unexpected split');
    }
    const a = before.classify(r.text, 'youtube');
    const b = after.classify(r.text, 'youtube');
    for (const key of [r.is_harmful?'positive':'negative', label+'/'+kind]) {
      if (!totals.has(key)) totals.set(key,{n:0, transitions:{}});
      const row = totals.get(key);
      row.n++;
      const change = a+' → '+b;
      row.transitions[change]=(row.transitions[change]??0)+1;
    }
  }
  if (!totals.size) throw Error('No Japanese records');
  return Object.fromEntries(totals);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {values} = parseArgs({options:{
    dir:{type:'string',default:'../dataset/data'}, base:{type:'string',default:'HEAD'},
    split:{type:'string',default:'train'},
  }});
  const {split} = values;
  if (!['train','dev'].includes(split)) throw Error('Use train or dev. Keep test sealed.');
  const raw = readFileSync(join(values.dir,split+'.jsonl'),'utf8');
  const before = await engine(values.base);
  const after = await engine();
  function* records() {
    for (const line of raw.trim().split('\n')) {
      let record;
      try { record=JSON.parse(line); } catch { throw Error('Invalid JSONL'); }
      yield record;
    }
  }
  const report = summarize(records(),split,before,after);
  const dir = privateDir();
  save(dir,'synthetic.json',{split, dataset:digest(raw),before:before.hash,after:after.hash, report});
  console.log(dir, report.positive, report.negative);
}
