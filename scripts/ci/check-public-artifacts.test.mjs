import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function run(files, extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'labhub-public-guard-'));
  for (const [name, content] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, content);
  }
  try {
    execFileSync(
      'node',
      ['scripts/ci/check-public-artifacts.mjs', dir],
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

test('bypass file fails', () => {
  assert.equal(run({ '.vercel-bypass-secret.json': '{}' }).status, 1);
});

test('root bypass file path is checked directly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'labhub-root-guard-'));
  const file = join(dir, '.vercel-bypass-secret.json');
  writeFileSync(file, '{}');
  const result = execFileSync(
    'node',
    ['scripts/ci/check-public-artifacts.mjs', file],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  assert.match(result, /public artifact guardrail passed/);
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
