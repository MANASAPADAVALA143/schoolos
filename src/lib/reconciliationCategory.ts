import type { ReconciliationItem } from '@/api/types';

export type Wf08MatchCategory =
  | 'EXACT_MATCH'
  | 'LIKELY_MATCH'
  | 'VERIFY_SENDER'
  | 'HIGH_RISK'
  | 'UNMATCHED';

export interface Wf08CategoryInfo {
  category: Wf08MatchCategory;
  label: string;
  badgeVariant: 'green' | 'teal' | 'amber' | 'rose' | 'slate';
  panelClassName: string;
  cleanNotes: string;
}

const PREFIX_REGEX =
  /^\[(EXACT_MATCH|NEEDS_REVIEW_LIKELY_MATCH|NEEDS_REVIEW_VERIFY_SENDER|NEEDS_REVIEW_HIGH_RISK)\]\s*/i;

/**
 * Parses WF08 category tags from `reconciliations.notes` and falls back to
 * `matchStatus` when no explicit WF08 prefix tag is present.
 */
export function parseWf08Category(
  item: Pick<ReconciliationItem, 'aiNotes' | 'reviewNote' | 'matchStatus' | 'rawMatchConfidence'>
): Wf08CategoryInfo {
  const rawNotes = (item.aiNotes ?? item.reviewNote ?? '').trim();
  const match = rawNotes.match(PREFIX_REGEX);
  const tag = match?.[1]?.toUpperCase() ?? null;
  const cleanNotes = rawNotes.replace(PREFIX_REGEX, '').trim();

  if (tag === 'EXACT_MATCH') {
    return {
      category: 'EXACT_MATCH',
      label: 'Exact Match',
      badgeVariant: 'green',
      panelClassName: 'border-emerald-200 bg-emerald-50/60 text-emerald-950',
      cleanNotes,
    };
  }
  if (tag === 'NEEDS_REVIEW_LIKELY_MATCH') {
    return {
      category: 'LIKELY_MATCH',
      label: 'AI Guardian Match',
      badgeVariant: 'teal',
      panelClassName: 'border-teal-200 bg-teal-50/60 text-teal-950',
      cleanNotes,
    };
  }
  if (tag === 'NEEDS_REVIEW_VERIFY_SENDER') {
    return {
      category: 'VERIFY_SENDER',
      label: 'Verify Sender',
      badgeVariant: 'amber',
      panelClassName: 'border-amber-200 bg-amber-50/60 text-amber-950',
      cleanNotes,
    };
  }
  if (tag === 'NEEDS_REVIEW_HIGH_RISK') {
    return {
      category: 'HIGH_RISK',
      label: '⚠️ High Risk Mismatch',
      badgeVariant: 'rose',
      panelClassName: 'border-rose-200 bg-rose-50/60 text-rose-950',
      cleanNotes,
    };
  }

  if (item.rawMatchConfidence === 'exact' || item.matchStatus === 'exact') {
    return {
      category: 'EXACT_MATCH',
      label: 'Exact Match',
      badgeVariant: 'green',
      panelClassName: 'border-emerald-200 bg-emerald-50/60 text-emerald-950',
      cleanNotes,
    };
  }
  if (item.matchStatus === 'duplicate') {
    return {
      category: 'HIGH_RISK',
      label: '⚠️ High Risk Mismatch',
      badgeVariant: 'rose',
      panelClassName: 'border-rose-200 bg-rose-50/60 text-rose-950',
      cleanNotes,
    };
  }
  if (item.matchStatus === 'possible') {
    return {
      category: 'VERIFY_SENDER',
      label: 'Verify Sender',
      badgeVariant: 'amber',
      panelClassName: 'border-amber-200 bg-amber-50/60 text-amber-950',
      cleanNotes,
    };
  }

  return {
    category: 'UNMATCHED',
    label: 'Unmatched',
    badgeVariant: 'slate',
    panelClassName: 'border-slate-200 bg-slate-50/70 text-slate-900',
    cleanNotes,
  };
}

/**
 * Extracts a human-readable bank payer / sender highlight from match evidence
 * or bank narration strings like `UPI/263380001/PRAKASH KULKARNI/FEE`.
 */
export function extractBankPayerLabel(
  description: string,
  matchEvidence?: Record<string, unknown> | null
): string {
  if (matchEvidence) {
    for (const key of ['payer_name', 'sender_name', 'remitter', 'account_holder', 'payer']) {
      const val = matchEvidence[key];
      if (typeof val === 'string' && val.trim()) {
        return val.trim();
      }
    }
  }

  const raw = (description || '').trim();
  if (!raw) return 'Unknown Bank Payer';

  const parts = raw
    .split(/[\/|]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const noiseRe =
    /^(NEFT|UPI|IMPS|RTGS|ACH|NACH|CR|DR|REF|TXN|FEE|FEES|PAYMENT|PAY|DUP|\[DUP\]|G\d{1,2}|\d+|(GIS|ADM|INV)-\d[\w-]*|(HDFC|ICIC|SBIN|AXIS|UTIB|KKBK)[A-Z0-9]{4,})$/i;

  for (const part of parts) {
    const cleaned = part.replace(/\[DUP\]/gi, '').trim();
    if (!cleaned || noiseRe.test(cleaned)) continue;
    // Strip trailing grade/fee suffixes like "FEE G8"
    const stripped = cleaned.replace(/\s+(FEE|FEES)\s*(G\d{1,2})?$/i, '').trim();
    if (stripped.length >= 3) {
      return stripped;
    }
  }

  return raw;
}
