// Exact integer-paise arithmetic helpers to prevent JavaScript float drift

export function toPaise(val) {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromPaise(paise) {
  return Math.round(Number(paise ?? 0)) / 100;
}

export function addMoney(...values) {
  return fromPaise(values.reduce((sum, v) => sum + toPaise(v), 0));
}

export function subMoney(a, b) {
  return fromPaise(toPaise(a) - toPaise(b));
}

export function mulRateQty(qty, rate) {
  const q = Number(qty ?? 0);
  const r = Number(rate ?? 0);
  if (!Number.isFinite(q) || !Number.isFinite(r)) return 0;
  return Math.round(q * r * 100) / 100;
}
