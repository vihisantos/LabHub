import test from 'node:test'; import assert from 'node:assert'; import {execFileSync} from 'node:child_process'; import {mkdtempSync,writeFileSync,mkdirSync} from 'node:fs'; import {tmpdir} from 'node:os'; import {join} from 'node:path';
function run(files){ const d=mkdtempSync(join(tmpdir(),'guard-')); for(const [n,c] of Object.entries(files)){ mkdirSync(join(d,n,'..'),{recursive:true}); writeFileSync(join(d,n),c);} try{execFileSync('node',['scripts/ci/check-public-artifacts.mjs',d],{encoding:'utf8'});return 0}catch(e){return e.status} }
test('clean artifact passes',()=>assert.equal(run({'index.html':'ok'}),0));
test('bypass file fails',()=>assert.equal(run({'.vercel-bypass-secret.json':'{}'}),1));
test('secret name fails',()=>assert.equal(run({'app.js':'VITE_WIPE_TOKEN'}),1));
test('source map fails',()=>assert.equal(run({'app.js.map':'{}'}),1));
