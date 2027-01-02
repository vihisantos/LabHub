import { createReadStream, lstatSync, readdirSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';

const roots = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['.vercel-bypass-secret.json', 'public', 'dist'];

const forbiddenFiles = new Set([
  '.vercel-bypass-secret.json',
  '.env',
  '.dev.vars',
]);

function isForbiddenConfigFile(fileName) {
  return forbiddenFiles.has(fileName) ||
    fileName.startsWith('.env.') ||
    fileName.startsWith('.dev.vars.');
}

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

const needles = [...forbiddenNames, ...secretEntries.map(([, value]) => value)];
const overlapLength = Math.max(0, ...needles.map((needle) => needle.length - 1));
const failures = [];

async function inspectFile(path) {
  const fileName = basename(path);
  if (isForbiddenConfigFile(fileName)) {
    failures.push(`${path}: forbidden secret/config file`);
    return;
  }

  if (path.toLowerCase().endsWith('.map')) {
    failures.push(`${path}: source map in public artifact`);
    return;
  }

  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) {
    failures.push(`${path}: symbolic link in public artifact cannot be verified`);
    return;
  }
  if (!stat.isFile()) return;

  // Stream every file, regardless of size, keeping only enough overlap to
  // detect a secret/name split across adjacent chunks.
  let tail = '';
  try {
    for await (const chunk of createReadStream(path)) {
      const text = tail + chunk.toString('utf8');
      for (const needle of needles) {
        if (text.includes(needle)) {
          const isValue = secretEntries.some(([, value]) => value === needle);
          failures.push(isValue
            ? `${path}: secret value present (redacted)`
            : `${path}: forbidden secret name ${needle}`);
        }
      }
      tail = overlapLength ? text.slice(-overlapLength) : '';
      if (failures.some((failure) => failure.startsWith(`${path}:`))) return;
    }
  } catch {
    failures.push(`${path}: could not be read and verified`);
  }
}

async function walk(path) {
  if (!existsSync(path)) return;
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) {
    failures.push(`${path}: symbolic link in public artifact cannot be verified`);
    return;
  }
  if (stat.isDirectory()) {
    for (const entry of readdirSync(path)) await walk(join(path, entry));
    return;
  }
  await inspectFile(path);
}

for (const root of roots) await walk(root);

if (failures.length) {
  console.error([...new Set(failures)].join('\\n'));
  process.exit(1);
}

console.log(`public artifact guardrail passed: ${roots.join(', ')}`);
