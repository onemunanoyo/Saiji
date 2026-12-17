import test from 'node:test';
import assert from 'node:assert/strict';
import { cases, lexicon, score } from '../tools/dictionary/benchmark.mjs';

test('the Japanese lexicon has unique, complete contrast sets', () => {
  const items = cases();
  assert.equal(items.length,lexicon.categories.reduce((total,c)=>total+3*c.patterns.length,0));
  assert.equal(new Set(items.map(x=>x.id)).size,items.length);
  const copy = structuredClone(lexicon);
  copy.categories.reverse();
  assert.deepEqual(cases(copy),items);
  copy.categories[0].patterns[0].examples.objection='関係のない例';
  assert.throws(()=>cases(copy),/Invalid pattern/);
});

test('a reply opposing an attack still exposes it, while the contrast passes', () => {
  const items = cases();
  const predictions = items.map(({id,role})=>({id,hide:role!=='contrast'})).reverse();
  const perfect = score(items,predictions);
  assert.equal(perfect.f1,1);
  assert.equal(perfect.balancedAccuracy,1);
  assert.deepEqual(perfect.errors,[]);
  const all = score(items,items.map(({id})=>({id,hide:true})));
  assert.equal(all.balancedAccuracy,0.5);
  assert.equal(all.fp,items.length/3);
  const direct = score(items,items.map(({id,role})=>({id,hide:role==='use'})));
  assert.equal(direct.recall,0.5);
  assert.ok(direct.errors.every(e=>e.role==='objection'));
});

test('missing, repeated, unknown or non-boolean predictions cannot inflate scores', () => {
  const items = cases();
  const predictions = items.map(({id})=>({id,hide:false}));
  assert.equal(score(items,predictions).precision,null);
  assert.throws(()=>score(items,predictions.slice(1)),/Incomplete/);
  for (const invalid of [predictions[1],{id:'bad',hide:true},{...predictions[0],hide:'false'}])
    assert.throws(()=>score(items,[invalid,...predictions.slice(1)]),/Invalid/);
});

test('all reviewed v0.1 patterns, objections and contrasts retain their display decisions', async()=>{
  const {engine}=await import('../tools/dictionary/corpus.mjs');
  const rules=await engine();
  const items=cases().filter(item=>reviewed.has(item.pattern));
  assert.equal(items.length,72);
  for (const item of items) {
    const actual=rules.classify(item.text,'youtube');
    assert.equal(actual!=='pass',item.role!=='contrast',item.pattern+' '+item.role);
  }
});

// Freeze only the reviewed subset. New exploratory patterns can expose misses.
const reviewed=new Set([
  'ability.degree','ability.question','aptitude.role','aptitude.talent','worth.noun','worth.need',
  'hostility.death','hostility.vanish','withdrawal.retire','withdrawal.stream','ranking.other','ranking.self',
  'blame.fault','blame.loss','silencing.quiet','silencing.voice','pressure.rush','pressure.start',
  'exclusion.leave','exclusion.return','ridicule.praise','ridicule.professional',
  'disqualification.right','disqualification.switch',
]);
