import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { corpus, privateDir } from './corpus.mjs';
import { fileURLToPath } from 'node:url';

const {values,positionals}=parseArgs({allowPositionals:true,options:{
  repo:{type:'string',default:'logs/analysis/data.git'},ref:{type:'string',default:'HEAD'},
  python:{type:'string',default:'python3'},
}});
const seeds=positionals.length ? positionals : [
  '死ね','しねよ','消えろ','くたばれ','失せろ','引退し','配信するな','配信すんな',
  'やめちまえ','辞めちまえ','黙れ','向いてない','才能ない','センスない','へたすぎ','下手すぎ',
  '下手くそ','ド下手','下手糞','お前が','お前は','お前のせい','戦犯','の方が上手','のほうがうま',
];
if (seeds.some(s=>!s.trim() || s.length>64)) throw Error('Invalid seed');
const data=corpus(values.repo,values.ref);
const dir=privateDir();
const child=spawn(values.python,[fileURLToPath(new URL('./mine.py',import.meta.url)),dir],{
  stdio:['pipe','inherit','inherit'],
});
const finished=once(child,'exit');
const gate=new RegExp(seeds.map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|'),'u');
async function send(row) {
  if (!child.stdin.write(JSON.stringify(row)+'\n')) await once(child.stdin,'drain');
}
try {
  await send({seeds,sha:data.sha});
  for await (const {index,platform,messages} of data.streams()) {
    for (const text of messages) if (gate.test(text)) await send([index,platform,text]);
  }
} finally { child.stdin.end(); }
const [status]=await finished;
if (status!==0) throw Error('Mining failed');
console.log(dir+'/patterns.json');
