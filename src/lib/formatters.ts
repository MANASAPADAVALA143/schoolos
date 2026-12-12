const inrDecimalFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Converts an INR decimal value or numeric string into integer paise (NUMERIC(14,2) safe)
 * to avoid IEEE-754 floating-point drift in browser financial calculations.
 */
export function toPaise(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 0;
    return Math.round(value * 100);
  }
  const cleaned = String(value).replace(/[₹,\s]/g, '').trim();
  if (!cleaned) return 0;
  const match = cleaned.match(/^(-?)(\d+)(?:\.(\d+))?$/);
  if (!match) {
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? Math.round(parsed * 100) : 0;
  }
  const sign = match[1] === '-' ? -1 : 1;
  const whole = parseInt(match[2], 10);
  const fracRaw = (match[3] ?? '').padEnd(3, '0');
  const paiseDigits = parseInt(fracRaw.slice(0, 2), 10);
  const roundUp = parseInt(fracRaw.slice(2, 3), 10) >= 5 ? 1 : 0;
  return sign * (whole * 100 + paiseDigits + roundUp);
}

export function fromPaise(paise: number): number {
  if (!Number.isFinite(paise)) return 0;
  return Math.round(paise) / 100;
}

export function paiseToNumericString(paise: number): string {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const rupees = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, '0');
  return `${sign}${rupees}.${rem}`;
}

export function addMoney(...values: Array<number | string | null | undefined>): number {
  let totalPaise = 0;
  for (const v of values) {
    totalPaise += toPaise(v);
  }
  return fromPaise(totalPaise);
}

export function subtractMoney(
  a: number | string | null | undefined,
  b: number | string | null | undefined
): number {
  return fromPaise(toPaise(a) - toPaise(b));
}

export function sumMoney(values: Array<number | string | null | undefined>): number {
  return addMoney(...values);
}

export function formatINR(
  amount: number | string | null | undefined,
  withDecimals = true
): string {
  const paise = toPaise(amount);
  const num = fromPaise(paise);
  if (!withDecimals) {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(Math.round(num));
  }
  return inrDecimalFormatter.format(num);
}

export function formatINRCompact(amount: number | string | null | undefined): string {
  const num = fromPaise(toPaise(amount));
  if (!Number.isFinite(num)) return '₹0.00';
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 10_000_000) {
    const cr = abs / 10_000_000;
    return `${sign}₹${cr.toFixed(2)} Cr`;
  }
  if (abs >= 100_000) {
    const lakhs = abs / 100_000;
    return `${sign}₹${lakhs.toFixed(2)} L`;
  }
  return formatINR(num, true);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDate(input: string | Date | null | undefined): string {
  if (!input) return '—';
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return '—';
  const day = String(d.getDate()).padStart(2, '0');
  const mon = MONTHS[d.getMonth()];
  const year = d.getFullYear();
  return `${day} ${mon} ${year}`;
}

export function formatDateTime(input: string | Date | null | undefined): string {
  if (!input) return '—';
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${formatDate(d)}, ${hh}:${mm}`;
}

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms == null || ms < 0) return '—';
  if (ms < 1000) return `${ms}ms`;
  const sec = (ms / 1000).toFixed(1);
  return `${sec}s`;
}

export function isValidIndianPhone(phone: string | null | undefined): boolean {
  if (!phone) return false;
  const cleaned = phone.replace(/[\s\-()]/g, '');
  return /^(\+91|91|0)?[6-9]\d{9}$/.test(cleaned);
}
