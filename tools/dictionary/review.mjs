import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { engine } from './corpus.mjs';

const labels = ['pass','preference','attack'];
export function evaluate(examples, rules) {
  const result = {unreviewed:0, uncertain:0, evaluated:0, matrix:{}, mismatches:[]};
  for (const [index,item] of examples.entries()) {
    if (item.label===null) { result.unreviewed++; continue; }
    if (item.label==='?') { result.uncertain++; continue; }
    const platform=item.group?.split(' ')[0];
    if (!labels.includes(item.label) || !['youtube','twitch'].includes(platform) ||
        typeof item.text!=='string') throw Error('Invalid label or example at index '+index);
    const predicted=rules.classify(item.text,platform);
    const key=platform+' '+item.label+' → '+predicted;
    result.matrix[key]=(result.matrix[key]??0)+1;
    result.evaluated++;
    if (item.label!==predicted) result.mismatches.push(index);
  }
  return result;
}

if (import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error('Provide a local review.json path');
  const rules=await engine();
  let examples;
  try { examples=JSON.parse(readFileSync(process.argv[2],'utf8')); }
  catch { throw Error('Cannot read review JSON'); }
  const result=evaluate(examples,rules);
  console.log(JSON.stringify({rules:rules.hash,...result},null,2));
  if (!result.evaluated || result.mismatches.length) process.exitCode=1;
}
