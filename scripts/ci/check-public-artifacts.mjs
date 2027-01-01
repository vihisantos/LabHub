import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
const roots = process.argv.slice(2).length ? process.argv.slice(2) : ['public','dist'];
const forbiddenFiles = new Set(['.vercel-bypass-secret.json']);
const forbiddenNames = ['VITE_WIPE_TOKEN','WIPE_TOKEN','VERCEL_AUTOMATION_BYPASS_SECRET','CRON_SECRET','VAPID_PRIVATE_KEY','CLOUDINARY_API_SECRET','SUPABASE_SERVICE_KEY','QSTASH_TOKEN'];
const secretValues = forbiddenNames.map(n=>process.env[n]).filter(v=>v && v.length>=8);
let failures=[];
function walk(dir){ if(!existsSync(dir)) return; for(const e of readdirSync(dir)){ const p=join(dir,e); const s=statSync(p); if(s.isDirectory()) walk(p); else {
 if(forbiddenFiles.has(basename(p))) failures.push(`${p}: forbidden public secret file`);
 if(p.endsWith('.map')) failures.push(`${p}: source map in public artifact`);
 if(s.size>20*1024*1024) continue;
 let text; try{text=readFileSync(p,'utf8')}catch{continue}
 for(const n of forbiddenNames) if(text.includes(n)) failures.push(`${p}: forbidden secret name ${n}`);
 for(const v of secretValues) if(text.includes(v)) failures.push(`${p}: secret value present (redacted)`);
}}}
roots.forEach(walk);
if(failures.length){ console.error(failures.join('\n')); process.exit(1); }
console.log(`public artifact guardrail passed: ${roots.join(', ')}`);
