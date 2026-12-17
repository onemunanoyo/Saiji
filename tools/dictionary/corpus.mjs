// Read one stream at a time. No checkout, network, credentials or model required.
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { transform } from 'esbuild';

export const digest = value => createHash('sha256').update(value).digest('hex');
const git = (...args) => execFileSync('git',args,{encoding:'utf8',maxBuffer:64*1024*1024});
export function privateDir() {
  mkdirSync('logs',{recursive:true});
  return mkdtempSync('logs/dictionary-');
}
export function save(dir,name,value) {
  writeFileSync(dir+'/'+name, JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
}

// Compile only the trusted project rule module, never code from the corpus.
export async function engine(ref) {
  const path = 'src/shared/rules.ts';
  const source = ref ? git('show', git('rev-parse','--verify','--end-of-options',ref+'^{commit}').trim()+':'+path)
    : readFileSync(path,'utf8');
  const {code} = await transform(source,{loader:'ts',format:'esm'});
  const mod = await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  const options = mod.preferences({criticism:true,ranking:true,orders:true});
  return {hash:digest(source), classify:(text,platform) =>
    mod.decide(text,[],platform,'live',options) ?? 'pass'};
}

export function corpus(dir,ref='HEAD') {
  const repo = '--git-dir='+dir;
  const sha = git(repo,'rev-parse','--verify','--end-of-options',ref+'^{commit}').trim();
  const rows = git(repo,'show',sha+':streams.jsonl').trim().split('\n').map(JSON.parse);
  async function* streams() {
    const p = spawn('git',[repo,'cat-file','--batch']);
    const output = p.stdout[Symbol.asyncIterator]();
    try {
      for (const [index,r] of rows.entries()) {
        if (!['youtube','twitch'].includes(r.platform) || typeof r.streamer !== 'string' ||
            typeof r.file !== 'string' || /[\r\n\0]/.test(r.file)) throw Error('Invalid metadata at '+index);
        p.stdin.write(sha+':'+r.file+'\n');
        const chunks=[];
        let length=0, size, offset;
        do {
          const {value,done}=await output.next();
          if (done) throw Error('Unexpected end at '+index);
          chunks.push(value);
          length+=value.length;
          if (!size) {
            const header=Buffer.concat(chunks);
            offset=header.indexOf(10)+1;
            if (!offset) continue;
            const match=/^[a-f0-9]+ blob (\d+)$/.exec(header.toString('ascii',0,offset-1));
            if (!match) throw Error('Missing stream '+index);
            size=offset+Number(match[1])+1;
          }
        } while (!size || length<size);
        if (length!==size) throw Error('Unexpected blob size at '+index);
        let messages;
        try { messages=JSON.parse(Buffer.concat(chunks).toString('utf8',offset,size-1)).comments; }
        catch { throw Error('Invalid stream JSON at '+index); }
        if (!Array.isArray(messages) || messages.length!==r.comment_count ||
            messages.some(t=>typeof t!=='string')) throw Error('Invalid comments at '+index);
        yield {index, platform:r.platform, channel:r.streamer, messages};
      }
    } finally {
      p.stdin.end();
      p.kill();
    }
  }
  return {sha,streams};
}
