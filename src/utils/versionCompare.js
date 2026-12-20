/**
 * Compare dotted numeric versions (e.g. "1.0", "1.1.2", "0.1.0-beta").
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 */
function parseParts(v) {
  const clean = String(v || '').trim().split('-')[0];
  if (!clean) return [0];
  return clean.split('.').map((p) => {
    const n = parseInt(p, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
}

function compareVersions(a, b) {
  const pa = parseParts(a);
  const pb = parseParts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
}

module.exports = { compareVersions };
