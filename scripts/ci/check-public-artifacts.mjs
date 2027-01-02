import { lstatSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';

const roots = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['.vercel-bypass-secret.json', 'public', 'dist'];

const forbiddenFiles = new Set([
  '.vercel-bypass-secret.json',
  '.env',
  '.dev.vars',
]);

// Keep a small explicit denylist for critical names, then discover the rest
// from secret-like environment variable names supplied to the build.
const forbiddenNames = new Set([
  'VITE_WIPE_TOKEN',
  'WIPE_TOKEN',
  'VERCEL_AUTOMATION_BYPASS_SECRET',
  'CRON_SECRET',
  'VAPID_PRIVATE_KEY',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
  'SUPABASE_SERVICE_KEY',
  'QSTASH_TOKEN',
  'RESEND_API_KEY',
]);

const secretNamePattern =
  /(?:^|_)(?:SECRET|TOKEN|API_KEY|PRIVATE_KEY|PASSWORD|CREDENTIALS?|SERVICE_KEY|SERVICE_ROLE_KEY)(?:_|$)/i;

const secretEntries = Object.entries(process.env).filter(
  ([name, value]) => secretNamePattern.test(name) && value && value.length >= 8,
);
for (const [name] of secretEntries) forbiddenNames.add(name);

const secretValues = secretEntries.map(([, value]) => value);
let failures = [];

function inspectFile(path) {
  const fileName = basename(path);
  if (forbiddenFiles.has(fileName)) {
    failures.push(`${path}: forbidden secret/config file`);
    return;
  }

  if (path.endsWith('.map')) {
    failures.push(`${path}: source map in public artifact`);
    return;
  }

  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) {
    failures.push(`${path}: symbolic link in public artifact cannot be verified`);
    return;
  }
  if (!stat.isFile() || stat.size > 20 * 1024 * 1024) return;

  let content;
  try {
    content = readFileSync(path, 'utf8');
  } catch {
    return;
  }

  for (const name of forbiddenNames) {
    if (content.includes(name)) failures.push(`${path}: forbidden secret name ${name}`);
  }
  for (const value of secretValues) {
    if (content.includes(value)) failures.push(`${path}: secret value present (redacted)`);
  }
}

function walk(path) {
  if (!existsSync(path)) return;
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) {
    failures.push(`${path}: symbolic link in public artifact cannot be verified`);
    return;
  }
  if (stat.isDirectory()) {
    for (const entry of readdirSync(path)) walk(join(path, entry));
    return;
  }
  inspectFile(path);
}

for (const root of roots) walk(root);

if (failures.length) {
  console.error(failures.join('\\n'));
  process.exit(1);
}

console.log(`public artifact guardrail passed: ${roots.join(', ')}`);
