import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { corpus, engine, privateDir, save } from './corpus.mjs';

export async function compare(streams,before,after,limit=0) {
  const report={}, review=[];
  const channels=new Map();
  const samples=new Map();
  let seed=211;
  function sample(key,text) {
    if (!limit) return;
    if (!samples.has(key)) samples.set(key,{seen:0,items:[]});
    const group=samples.get(key);
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    const slot=group.seen<limit ? group.seen : Math.floor(seed/2**32*(group.seen+1));
    group.seen++;
    if (slot<limit) group.items[slot]=text;
  }
  for await (const {platform,channel,messages} of streams) {
    const stats=report[platform]??={streams:0,comments:0,transitions:{}};
    stats.streams++;
    stats.comments+=messages.length;
    const touched=new Set();
    for (const text of messages) {
      const old=before.classify(text,platform);
      const next=after.classify(text,platform);
      const change=old+' → '+next;
      const key=platform+' '+change;
      const entry=stats.transitions[change]??={posts:0,streams:0,channels:0,largestChannel:0};
      entry.posts++;
      if (!touched.has(key)) { entry.streams++; touched.add(key); }
      if (!channels.has(key)) channels.set(key,new Map());
      const counts=channels.get(key);
      const count=(counts.get(channel)??0)+1;
      counts.set(channel,count);
      entry.channels=counts.size;
      entry.largestChannel=Math.max(entry.largestChannel,count);
      sample(key,text);
    }
  }
  for (const [group,{items}] of samples) for (const text of items) review.push({group,text,label:null});
  return {report,review};
}

if (import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {values}=parseArgs({options:{
    repo:{type:'string',default:'logs/analysis/data.git'}, ref:{type:'string',default:'HEAD'},
    base:{type:'string',default:'HEAD'}, sample:{type:'string',default:'0'},
  }});
  const limit=Number(values.sample);
  if (!Number.isInteger(limit) || limit<0 || limit>10000) throw Error('sample must be 0–10000');
  const data=corpus(values.repo,values.ref);
  const before=await engine(values.base), after=await engine();
  const {report,review}=await compare(data.streams(),before,after,limit);
  const dir=privateDir();
  save(dir,'report.json',{dataset:data.sha,before:before.hash,after:after.hash,report});
  if (limit) save(dir,'review.json',review);
  console.log(dir, JSON.stringify(report,null,2));
}
