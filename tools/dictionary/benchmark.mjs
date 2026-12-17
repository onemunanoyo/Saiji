import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { digest, engine, privateDir, save } from './corpus.mjs';

export const lexicon = JSON.parse(readFileSync(new URL('../../lexicon/ja/patterns.json', import.meta.url), 'utf8'));
const roles = ['use', 'contrast', 'objection'];

export function cases(data = lexicon) {
  const result = [];
  const ids = new Set();
  for (const category of data.categories) {
    if (ids.has(category.id) || !category.name || !category.definition || !category.distinction ||
        !category.patterns.length) throw Error('Invalid category ' + category.id);
    ids.add(category.id);
    for (const pattern of category.patterns) {
      const {id, examples, slots, target, form} = pattern;
      if (!id.startsWith(category.id + '.') || ids.has(id) || !slots.length ||
          slots.some(s => !s.trim()) || !target || !form ||
          !examples.objection.includes(examples.use)) throw Error('Invalid pattern ' + id);
      ids.add(id);
      for (const role of roles) {
        const text = examples[role];
        if (!text?.trim() || ids.has(text)) throw Error('Missing or duplicate example in ' + id);
        ids.add(text);
        result.push({id:digest(data.version+'\n'+text), text, pattern:id, category:category.id, role});
      }
    }
  }
  return result.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function score(items, predictions) {
  const expected = new Set(items.map(item => item.id));
  const answers = new Map();
  for (const {id, hide} of predictions) {
    if (!expected.has(id) || answers.has(id) || typeof hide !== 'boolean') throw Error('Invalid prediction ID or hide value');
    answers.set(id,hide);
  }
  if (answers.size !== items.length) throw Error('Incomplete predictions');
  const breakdown = {};
  const errors = [];
  let tp=0, fp=0, fn=0, tn=0;
  for (const {id,category,pattern,role} of items) {
    const hide = answers.get(id);
    const counts = breakdown[category] ??= {patterns:0, useMiss:0, objectionMiss:0, contrastHidden:0};
    if (role === 'use') counts.patterns++;
    if (role === 'contrast') {
      if (!hide) { tn++; continue; }
      fp++;
      counts.contrastHidden++;
    } else {
      if (hide) { tp++; continue; }
      fn++;
      counts[role+'Miss']++;
    }
    errors.push({pattern,role});
  }
  const balancedAccuracy = (tp/(tp+fn) + tn/(tn+fp))/2;
  return {tp,fp,fn,tn, balancedAccuracy, precision:tp+fp ? tp/(tp+fp) : null, recall:tp/(tp+fn),
    f1:2*tp/(2*tp+fp+fn), breakdown, errors};
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const items = cases();
  const rules = await engine();
  const decisions = items.map(({text}) => rules.classify(text,'youtube'));
  const sets = {
    standard:items.map(({id},i) => ({id,hide:decisions[i]==='attack'})),
    expanded:items.map(({id},i) => ({id,hide:decisions[i]!=='pass'})),
  };
  const file = process.argv[2];
  if (file) sets.external = JSON.parse(readFileSync(file,'utf8'));
  const scores = {};
  for (const [name,predictions] of Object.entries(sets)) {
    const result = score(items,predictions);
    scores[name] = result;
    const {tp,fp,fn,tn,f1,balancedAccuracy} = result;
    console.log(name, {tp,fp,fn,tn,f1,balancedAccuracy});
  }
  const dir = privateDir();
  save(dir,'inputs.json',items.map(({id,text}) => ({id,text})));
  save(dir,'results.json',{version:lexicon.version, lexiconHash:digest(JSON.stringify(lexicon)),
    rules:rules.hash, scores});
  console.log(dir);
}
