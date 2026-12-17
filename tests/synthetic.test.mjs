import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../tools/dictionary/synthetic.mjs';

test('synthetic evaluation separates quotations and does not log examples',()=>{
  const row={lang:'ja',split:'train',label:'insult_harassment',text:'private',is_harmful:true};
  const quote={...row,is_harmful:false,near_label:row.label,hard_negative_type:'quoted_report'};
  const a={classify:()=> 'pass'}, b={classify:()=> 'attack'};
  const stats=summarize([row,quote,{...row,lang:'ko'}],'train',a,b);
  assert.equal(stats.positive.n,1);
  assert.equal(stats.negative.n,1);
  assert.equal(stats['insult_harassment/quoted_report'].transitions['pass → attack'],1);
  assert.ok(!JSON.stringify(stats).includes('private'));
  assert.throws(()=>summarize([row],'dev',a,b));
  assert.throws(()=>summarize([{...row,split:'test'}],'test',a,b));
});
