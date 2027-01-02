import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function makeRoot() {
  return mkdtempSync(join(tmpdir(), 'public-artifact-guard-'));
}
function run(root, env = {}) {
  try {
    execFileSync(process.execPath, ['scripts/ci/check-public-artifacts.mjs', root], {
      encoding: 'utf8',
      env: { ...process.env, ...env },
    });
    return 0;
  } catch (error) {
    return error.status ?? 1;
  }
}

test('clean artifact passes', () => {
  const root = makeRoot();
  try {
    writeFileSync(join(root, 'index.html'), 'ok');
    assert.equal(run(root), 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('bypass file fails', () => {
  const root = makeRoot();
  try {
    writeFileSync(join(root, '.vercel-bypass-secret.json'), '{}');
    assert.equal(run(root), 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('secret variable names in harmless bundles pass', () => {
  const root = makeRoot();
  try {
    writeFileSync(join(root, 'app.js'), 'const label = "VITE_WIPE_TOKEN"; const cron = "CRON_SECRET";');
    assert.equal(run(root), 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('source map fails', () => {
  const root = makeRoot();
  try {
    writeFileSync(join(root, 'app.js.map'), '{}');
    assert.equal(run(root), 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('actual secret value is detected after 20 MiB', () => {
  const root = makeRoot();
  const secret = 'test-secret-value-after-twenty-megabytes-123456';
  try {
    writeFileSync(join(root, 'large.js'), 'x'.repeat(20 * 1024 * 1024 + 1) + secret);
    assert.equal(run(root, { QSTASH_TOKEN: secret }), 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('actual secret value split across read chunks is detected', () => {
  const root = makeRoot();
  const secret = 'test-secret-value-crossing-a-chunk-boundary';
  try {
    writeFileSync(join(root, 'chunked.js'), 'x'.repeat(64 * 1024 - 5) + secret);
    assert.equal(run(root, { QSTASH_TOKEN: secret }), 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('uninspectable symbolic link fails closed', () => {
  const root = makeRoot();
  try {
    symlinkSync(join(root, 'missing-target'), join(root, 'unreadable.js'));
    assert.equal(run(root), 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('secret values are detected without printing them', () => {
  const root = makeRoot();
  const secret = 'test-secret-value-123456789';
  try {
    writeFileSync(join(root, 'bundle.js'), `const key = "${secret}";`);
    let output = '';
    try {
      execFileSync(process.execPath, ['scripts/ci/check-public-artifacts.mjs', root], {
        encoding: 'utf8',
        env: { ...process.env, QSTASH_TOKEN: secret },
      });
    } catch (error) {
      output = `${error.stdout ?? ''}${error.stderr ?? ''}`;
      assert.equal(error.status, 1);
    }
    assert.equal(output.includes(secret), false);
    assert.match(output, /secret value present \(redacted\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
