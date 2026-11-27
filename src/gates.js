// gates.js — pure gate checker: profile x program -> verdict (G1–G8).
// A program is NEVER eligible on uncertain fee evidence (G2/G7).
// Boundary: fee == budget passes; min rep == profile rep passes.
function wibIso(date = new Date()) {
  return new Date(date.getTime() + 7 * 60 * 60 * 1000).toISOString().replace('Z', '+07:00');
}
export function checkGates(program, hunter) {
  const reasons = [];
  const gates = { fee: 'pass', kyc: 'pass', reputation: 'pass', poc: 'pass' };

  // Invite-only / restricted bounty (Cantina): blocked before fee rules.
  if (program._restricted === true) {
    gates.fee = 'fail';
    reasons.push('invite-only (restricted bounty)');
  } else if (program.fee_usd != null && program.fee_usd > hunter.feeBudgetUsd) {
    // G1
    gates.fee = 'fail';
    reasons.push(`fee $${program.fee_usd} > budget $${hunter.feeBudgetUsd}`);
  } else if (program.fee_unknown === true || program.fee_usd == null) {
    // G2 — fee not visible in any deterministic source
    gates.fee = 'unknown';
    reasons.push('fee not visible on listing');
  }

  // G3
  if (program.kyc_required === true && hunter.kycOk === false) {
    gates.kyc = 'fail';
    reasons.push('KYC required');
  } else if (program.kyc_required == null) {
    gates.kyc = 'unknown';
    reasons.push('KYC requirement not visible');
  }

  // G4
  if (program.min_reputation != null && program.min_reputation > hunter.minRep) {
    gates.reputation = 'fail';
    reasons.push(`min rep ${program.min_reputation} > your ${hunter.minRep}`);
  } else if (program.min_reputation == null) {
    gates.reputation = 'unknown';
    reasons.push('min reputation not visible');
  }

  // G5
  if (program.poc_required === true && hunter.pocCapable === false) {
    gates.poc = 'fail';
    reasons.push('PoC required');
  } else if (program.poc_required == null) {
    gates.poc = 'unknown';
    reasons.push('PoC requirement not visible');
  }

  let verdict;
  if (Object.values(gates).includes('fail')) verdict = 'blocked'; // G8
  else if (Object.values(gates).includes('unknown')) verdict = 'unknown'; // G7
  else verdict = 'eligible'; // G6

  return {
    slug: program.slug,
    verdict,
    reasons,
    gates,
    checked_at: wibIso(),
  };
}
