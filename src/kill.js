// kill.js — one-action kill switch (spec section 8).
// The trigger writes data/.kill; the sweep/watch loop checks for it
// before each poll, between detail fetches, and before each triage write.
// On seeing it the run stops new work, writes a kill_switch trace event,
// marks any partial brief INCOMPLETE, removes .kill, exits 0.
import { writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export function killFilePath(dataDir) {
  return join(dataDir, '.kill');
}

export function triggerKill(dataDir) {
  writeFileSync(killFilePath(dataDir), JSON.stringify({ triggered_at: new Date().toISOString() }), 'utf8');
}

export function killRequested(dataDir) {
  return existsSync(killFilePath(dataDir));
}

export function clearKill(dataDir) {
  if (existsSync(killFilePath(dataDir))) rmSync(killFilePath(dataDir));
}
