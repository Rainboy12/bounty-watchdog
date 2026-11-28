// config.js — hunter profile + provider config from env.
// Fails fast (exit 2) on a bad profile. No secrets are ever logged.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function loadDotEnv() {
  const envPath = join(ROOT, '.env');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (!(key in process.env)) process.env[key] = value;
  }
}

function parseBool(raw, name) {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  fail(`HUNTER profile error: ${name} must be "true" or "false", got ${JSON.stringify(raw)}`);
}

function parseIntStrict(raw, name) {
  const n = Number(raw);
  if (!Number.isInteger(n)) fail(`HUNTER profile error: ${name} must be an integer, got ${JSON.stringify(raw)}`);
  return n;
}

function fail(message) {
  console.error(message);
  process.exit(2);
}

export function loadConfig(env = process.env) {
  loadDotEnv();

  const minRep = parseIntStrict(env.HUNTER_MIN_REP ?? '94', 'HUNTER_MIN_REP');
  if (minRep < 0) fail('HUNTER profile error: HUNTER_MIN_REP must be >= 0');
  const feeBudget = parseIntStrict(env.HUNTER_FEE_BUDGET_USD ?? '0', 'HUNTER_FEE_BUDGET_USD');
  if (feeBudget < 0) fail('HUNTER profile error: HUNTER_FEE_BUDGET_USD must be >= 0');
  const pollInterval = parseIntStrict(env.POLL_INTERVAL_MIN ?? '30', 'POLL_INTERVAL_MIN');
  if (pollInterval < 1) fail('HUNTER profile error: POLL_INTERVAL_MIN must be >= 1');
  const monitorPort = parseIntStrict(env.MONITOR_PORT ?? '8787', 'MONITOR_PORT');
  if (monitorPort < 1 || monitorPort > 65535) fail('HUNTER profile error: MONITOR_PORT must be 1-65535');
  // Step delay between source polls (ms). Default 0: sweeps run at full
  // speed. The demo sets it so the kill switch can land mid-poll, and
  // tests use it to halt a run deterministically. It changes pacing only,
  // never verdicts.
  const stepDelayMs = parseIntStrict(env.SWEEP_STEP_DELAY_MS ?? '0', 'SWEEP_STEP_DELAY_MS');
  if (stepDelayMs < 0) fail('HUNTER profile error: SWEEP_STEP_DELAY_MS must be >= 0');

  const apiKey = (env.KEENABLE_API_KEY ?? '').trim();
  if (apiKey && !apiKey.startsWith('keen_')) {
    fail('HUNTER profile error: KEENABLE_API_KEY must start with "keen_"');
  }

  return {
    hunter: {
      minRep,
      kycOk: parseBool(env.HUNTER_KYC_OK ?? 'true', 'HUNTER_KYC_OK'),
      feeBudgetUsd: feeBudget,
      pocCapable: parseBool(env.HUNTER_POC_CAPABLE ?? 'true', 'HUNTER_POC_CAPABLE'),
    },
    pollIntervalMin: pollInterval,
    monitorPort,
    stepDelayMs,
    keenableApiKey: apiKey || null,
    root: ROOT,
    // DATA_DIR override: the demo and the tests point the agent at a
    // scratch directory so a run never touches the live seen-list.
    dataDir: env.DATA_DIR ? resolve(env.DATA_DIR) : join(ROOT, 'data'),
  };
}
