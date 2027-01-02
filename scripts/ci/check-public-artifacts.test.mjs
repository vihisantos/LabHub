import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function run(files, extraEnv = {}, rootIsFile = false) {
  const dir = mkdtempSync(join(tmpdir(), 'labhub-public-guard-'));
  for (const [name, content] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, content);
  }
  const target = rootIsFile
    ? join(dir, Object.keys(files)[0])
    : dir;
  try {
    execFileSync(
      'node',
      ['scripts/ci/check-public-artifacts.mjs', target],
      { encoding: 'utf8', env: { ...process.env, ...extraEnv } },
    );
    return { status: 0, output: '' };
  } catch (error) {
    return {
      status: error.status,
      output: String(error.stdout ?? '') + String(error.stderr ?? ''),
    };
  }
}

test('clean artifact passes', () => {
  assert.equal(run({ 'index.html': 'ok' }).status, 0);
});

test('bypass file fails inside artifact directory', () => {
  assert.equal(run({ '.vercel-bypass-secret.json': '{}' }).status, 1);
});

test('root bypass file fails when checked directly', () => {
  assert.equal(
    run({ '.vercel-bypass-secret.json': '{}' }, {}, true).status,
    1,
  );
});

test('known secret name fails', () => {
  assert.equal(run({ 'app.js': 'VITE_WIPE_TOKEN' }).status, 1);
});

test('secret names are discovered from build environment', () => {
  assert.equal(
    run({ 'app.js': 'RESEND_API_KEY' }, { RESEND_API_KEY: 'resend-test-secret-123456' }).status,
    1,
  );
});

test('secret values are detected without printing them', () => {
  const secret = 'qstash-test-secret-value-987654';
  const result = run(
    { 'app.js': `const credential = "${secret}";` },
    { QSTASH_TOKEN: secret },
  );
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.output, new RegExp(secret));
});

test('source map fails', () => {
  assert.equal(run({ 'app.js.map': '{}' }).status, 1);
});

test('.env variant files fail', () => {
  assert.equal(run({ '.env.production': 'PUBLIC_URL=https://example.test' }).status, 1);
  assert.equal(run({ '.env.local': 'PUBLIC_URL=https://example.test' }).status, 1);
});

test('secret value in artifact larger than 20 MiB is detected', () => {
  const secret = 'large-artifact-secret-value-123456';
  const largeContent = 'x'.repeat(20 * 1024 * 1024 + 128) + secret;
  const result = run(
    { 'large.js': largeContent },
    { QSTASH_TOKEN: secret },
  );
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.output, new RegExp(secret));
});

test('secret split across stream chunks is detected', () => {
  const secret = 'chunk-boundary-secret-987654';
  const result = run(
    { 'chunked.js': 'x'.repeat(64 * 1024 - 10) + secret },
    { QSTASH_TOKEN: secret },
  );
  assert.equal(result.status, 1);
});
