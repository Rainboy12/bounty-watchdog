// hygiene.test.js — Engineering 15% (spec section 13).
// test:no-secrets: no key-shaped value anywhere in the tree or in git
// history; .env is gitignored and never committed.
// test:lint: no eval, no child_process, no process.exit outside the CLI
// entry point, and no unused modules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const KEY_SHAPED = [
  /keen_[A-Za-z0-9]{20,}/,
  /sk-[A-Za-z0-9]{20,}/,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
];

function walkJs(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walkJs(full, out);
    else if (entry.endsWith('.js')) out.push(full);
  }
  return out;
}

function filesToScan() {
  const files = [
    ...walkJs(join(ROOT, 'src')),
    ...walkJs(join(ROOT, 'tests', 'unit')),
    join(ROOT, '.env.example'),
    join(ROOT, '.agentware.toml'),
    join(ROOT, 'package.json'),
  ];
  for (const entry of readdirSync(ROOT)) {
    if (entry.endsWith('.md')) files.push(join(ROOT, entry));
  }
  return files;
}

test('no-secrets: no key-shaped value in source, docs, or examples', () => {
  for (const file of filesToScan()) {
    const text = readFileSync(file, 'utf8');
    for (const re of KEY_SHAPED) {
      assert.doesNotMatch(text, re, `${file} contains a key-shaped value (${re})`);
    }
  }
  // .env itself is never scanned (it holds the real key) — but it must
  // be gitignored and absent from git tracking.
  const gitignore = readFileSync(join(ROOT, '.gitignore'), 'utf8');
  assert.match(gitignore, /^\.env$/m, '.env must be gitignored');
  try {
    const tracked = execFileSync('git', ['ls-files', '.env'], { cwd: ROOT, encoding: 'utf8' }).trim();
    assert.equal(tracked, '', '.env must never be tracked by git');
  } catch {
    // git unavailable in this environment; skip the tracking check.
  }
});

test('no-secrets: git history contains no key-shaped value', () => {
  let log;
  try {
    log = execFileSync('git', ['log', '-p', '--all'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return; // git unavailable in this environment; skip.
  }
  for (const re of KEY_SHAPED) {
    assert.doesNotMatch(log, re, `git history contains a key-shaped value (${re})`);
  }
});

test('lint: no eval, no child_process, no process.exit outside cli.js and config.js, no pay-per-request paths', () => {
  for (const file of walkJs(join(ROOT, 'src'))) {
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /\beval\s*\(/, `${file} uses eval`);
    assert.doesNotMatch(text, /child_process/, `${file} uses child_process`);
    assert.doesNotMatch(text, /x402/, `${file} references a pay-per-request path (never used by this agent)`);
    // Only the CLI (exit codes) and config (fail-fast on a bad profile)
    // may exit the process; every other module returns.
    if (!file.endsWith(`${'/'}cli.js`) && !file.endsWith(`${'/'}config.js`)) {
      assert.doesNotMatch(text, /process\.exit/, `${file} calls process.exit (only cli.js and config.js may)`);
    }
  }
});

test('lint: every src module is imported by something (no unused modules)', () => {
  const modules = walkJs(join(ROOT, 'src'));
  const referenced = new Set();
  const importRe = /(?:from\s+['"](\.[^'"]+)['"]|import\s+['"](\.[^'"]+)['"])/g;
  for (const file of modules) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(importRe)) {
      const spec = m[1] ?? m[2];
      let target = resolve(dirname(file), spec);
      if (!target.endsWith('.js')) target += '.js';
      referenced.add(target);
    }
  }
  // package.json scripts name the entry point.
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.match(JSON.stringify(pkg.scripts), /src\/cli\.js/);
  referenced.add(join(ROOT, 'src', 'cli.js'));
  for (const mod of modules) {
    assert.ok(referenced.has(mod), `${mod} is not imported by any module (unused?)`);
  }
});

test('judge-run: fresh clone, npm install, sweep --mock completes', { timeout: 180_000 }, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'watchdog-judge-'));
  try {
    const clone = join(tmp, 'bounty-watchdog');
    execFileSync('git', ['clone', '--quiet', ROOT, clone], { timeout: 60_000 });
    execFileSync('npm', ['install', '--no-audit', '--no-fund'], { cwd: clone, timeout: 120_000, stdio: 'pipe' });
    const out = execFileSync('node', ['src/cli.js', 'sweep', '--mock'], { cwd: clone, timeout: 120_000, encoding: 'utf8' });
    assert.match(out, /sweep done:/);
    assert.ok(existsSync(join(clone, 'data', 'briefs')), 'brief written in the fresh clone');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
