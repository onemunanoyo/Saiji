import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../tools/dictionary/review.mjs';
import { compare } from '../tools/dictionary/compare.mjs';
import { engine } from '../tools/dictionary/corpus.mjs';

test('dictionary diff separates promotions, removals, and stream concentration', async()=>{
  const streams=[
    {platform:'youtube',channel:'private-A',messages:['x','x','y']},
    {platform:'youtube',channel:'private-A',messages:['x','z']},
    {platform:'youtube',channel:'private-B',messages:['x']},
    {platform:'twitch',channel:'private-B',messages:['z']},
  ];
  const old={classify:t=>t==='y'?'attack':t==='z'?'preference':'pass'};
  const next={classify:t=>t==='y'?'pass':'attack'};
  const {report,review}=await compare(streams,old,next);
  assert.deepEqual(review,[]);
  assert.ok(!JSON.stringify(report).includes('private'));
  assert.deepEqual(report.youtube.transitions['pass → attack'],
    {posts:4,streams:3,channels:2,largestChannel:3});
  assert.equal(report.youtube.transitions['attack → pass'].posts,1);
  assert.equal(report.twitch.transitions['preference → attack'].posts,1);
  assert.equal((await compare(streams,old,next,1)).review.length,4);
});

test('local evaluator runs the extension rules with all optional language filters',async()=>{
  const rules=await engine();
  assert.equal(rules.classify('引退しろ','youtube'),'attack');
  assert.equal(rules.classify('俺の方が上手い','twitch'),'preference');
  assert.equal(rules.classify('昨日よりうまい','youtube'),'pass');
});

test('review keeps undecided posts separate and reports only mismatch indices',async()=>{
  const rules=await engine();
  const examples=[
    {group:'youtube pass → attack',text:'配信するな',label:'attack'},
    {group:'twitch pass → preference',text:'昨日よりうまい',label:'preference'},
    {group:'twitch pass → pass',text:'private',label:null},
    {group:'youtube pass → pass',text:'private',label:'?'},
  ];
  const result=evaluate(examples,rules);
  assert.deepEqual(result,{evaluated:2,unreviewed:1,uncertain:1,
    matrix:{'youtube attack → attack':1,'twitch preference → pass':1}, mismatches:[1]});
  assert.throws(()=>evaluate([{...examples[0],label:'typo'}],rules),/index 0/);
});
