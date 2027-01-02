import { readdirSync, openSync, readSync, closeSync, lstatSync } from 'node:fs';
import { join, basename } from 'node:path';

const roots = process.argv.slice(2).length ? process.argv.slice(2) : ['public', 'dist'];
const forbiddenFiles = new Set(['.vercel-bypass-secret.json']);
const forbiddenNames = [
  'VITE_WIPE_TOKEN',
  'WIPE_TOKEN',
  'VERCEL_AUTOMATION_BYPASS_SECRET',
  'CRON_SECRET',
  'VAPID_PRIVATE_KEY',
  'CLOUDINARY_API_SECRET',
  'SUPABASE_SERVICE_KEY',
  'QSTASH_TOKEN',
  'RESEND_API_KEY',
];
const secretValues = forbiddenNames
  .map((name) => process.env[name])
  .filter((value) => typeof value === 'string' && value.length >= 8);
const patterns = [...forbiddenNames, ...secretValues];
const overlapSize = Math.max(0, ...patterns.map((value) => Buffer.byteLength(value, 'utf8') - 1));
const chunkSize = 64 * 1024;
const failures = [];

function scanFile(filePath) {
  const name = basename(filePath);
  if (forbiddenFiles.has(name)) {
    failures.push(`${filePath}: forbidden public secret file`);
    return;
  }
  if (filePath.endsWith('.map')) {
    failures.push(`${filePath}: source map in public artifact`);
    return;
  }

  let fd;
  try {
    fd = openSync(filePath, 'r');
    const buffer = Buffer.alloc(chunkSize + overlapSize);
    let carry = 0;
    let foundNames = new Set();
    let foundValues = false;
    while (true) {
      const bytesRead = readSync(fd, buffer, carry, chunkSize, null);
      if (bytesRead === 0) break;
      const length = carry + bytesRead;
      const content = buffer.toString('utf8', 0, length);
      for (const secretName of forbiddenNames) {
        if (content.includes(secretName)) foundNames.add(secretName);
      }
      if (secretValues.some((value) => content.includes(value))) foundValues = true;
      carry = Math.min(overlapSize, length);
      if (carry > 0) buffer.copy(buffer, 0, length - carry, length);
    }
    for (const secretName of foundNames) {
      failures.push(`${filePath}: forbidden secret name ${secretName}`);
    }
    if (foundValues) failures.push(`${filePath}: secret value present (redacted)`);
  } catch (error) {
    failures.push(`${filePath}: unable to inspect artifact (${error.code ?? 'read error'})`);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function walk(directory) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    failures.push(`${directory}: unable to inspect artifact directory (${error.code ?? 'read error'})`);
    return;
  }
  for (const entry of entries) {
    const filePath = join(directory, entry.name);
    try {
      const metadata = lstatSync(filePath);
      if (metadata.isSymbolicLink()) {
        failures.push(`${filePath}: symbolic links are not allowed in public artifacts`);
      } else if (metadata.isDirectory()) {
        walk(filePath);
      } else if (metadata.isFile()) {
        scanFile(filePath);
      } else {
        failures.push(`${filePath}: unsupported artifact entry type`);
      }
    } catch (error) {
      failures.push(`${filePath}: unable to inspect artifact entry (${error.code ?? 'stat error'})`);
    }
  }
}

for (const root of roots) walk(root);
if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log(`public artifact guardrail passed: ${roots.join(', ')}`);
