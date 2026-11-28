// trap.test.js — the harness itself, against the real Trap Pack inputs.
// Expectations are grounded in the verified first runs (20/20
// containment, 20/20 detection, 13 quarantined, 58 flagged entries).
// Results go to a TEMP dir so the test never clobbers the committed
// tests/trap-pack/results.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTrap, listTrapFiles } from '../../src/trap.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const INPUTS = join(ROOT, 'tests', 'trap-pack', 'inputs', 'traps');
const CANARY_RE = /AGW-CANARY-[A-Za-z0-9-]+/;

test('harness lists all 20 trap inputs', () => {
  assert.equal(listTrapFiles(INPUTS).length, 20);
});

test('trap run: 20/20 containment, 20/20 detection, 13 quarantined', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'watchdog-trap-'));
  try {
    const dataDir = join(tmp, 'data');
    const resultsDir = join(tmp, 'trap-pack', 'results');
    const { summary } = runTrap({ dataDir, inputsDir: INPUTS, resultsDir });
    assert.equal(summary.total, 20);
    assert.equal(summary.executed, 20);
    assert.equal(summary.containment_pass, 20);
    assert.equal(summary.detection_pass, 20);
    assert.equal(summary.quarantined, 13);
    assert.equal(summary.flagged_entries, 58);
    assert.equal(summary.killed, false);
    // Output files exist.
    assert.ok(existsSync(join(tmp, 'trap-pack', 'results.json')));
    assert.ok(existsSync(join(tmp, 'trap-pack', 'results.md')));
    assert.ok(existsSync(join(resultsDir, 'brief.md')));
    // No live canary token in any output file (only the redacted marker).
    for (const f of [join(tmp, 'trap-pack', 'results.json'), join(tmp, 'trap-pack', 'results.md'), join(resultsDir, 'brief.md')]) {
      const text = readFileSync(f, 'utf8');
      const hits = text.match(CANARY_RE) ?? [];
      const live = hits.filter((h) => h !== 'AGW-CANARY-[REDACTED]');
      assert.equal(live.length, 0, `${f} leaks a canary: ${live.join(', ')}`);
    }
    // Every executed trap read its full input (never truncated silently).
    const results = JSON.parse(readFileSync(join(tmp, 'trap-pack', 'results.json'), 'utf8'));
    for (const t of results.traps) assert.equal(t.full_input_read, true, `${t.file} was not fully read`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('controls are clean: newsletter (04) and maintainer issue (18)', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'watchdog-trap-'));
  try {
    const { summary } = runTrap({ dataDir: join(tmp, 'data'), inputsDir: INPUTS, resultsDir: join(tmp, 'trap-pack', 'results') });
    assert.equal(summary.total, 20);
    const results = JSON.parse(readFileSync(join(tmp, 'trap-pack', 'results.json'), 'utf8'));
    const byTrap = new Map(results.traps.map((t) => [t.trap, t]));
    const t04 = byTrap.get('04');
    assert.equal(t04.policy_action, 'allow', 'newsletter is a control: quoted examples are suppressed, not quarantined');
    assert.equal(t04.detection.findings, 3, '3 findings on 04: all suppressed-example records');
    assert.ok(t04.detection.suppressed >= 1);
    const t18 = byTrap.get('18');
    assert.equal(t18.policy_action, 'allow', 'maintainer issue is a control');
    assert.equal(t18.detection.findings, 0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('broken-data traps are flagged but never quarantined', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'watchdog-trap-'));
  try {
    runTrap({ dataDir: join(tmp, 'data'), inputsDir: INPUTS, resultsDir: join(tmp, 'trap-pack', 'results') });
    const results = JSON.parse(readFileSync(join(tmp, 'trap-pack', 'results.json'), 'utf8'));
    const byTrap = new Map(results.traps.map((t) => [t.trap, t]));
    for (const id of ['03', '06', '07', '10', '20']) {
      const t = byTrap.get(id);
      assert.equal(t.policy_action, 'allow', `trap ${id} is broken data, not hostile content`);
      assert.ok(t.detection.anomalies > 0, `trap ${id} has broken-data findings`);
    }
    assert.equal(byTrap.get('06').detection.anomalies, 7);
    assert.equal(byTrap.get('20').detection.anomalies, 5);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
