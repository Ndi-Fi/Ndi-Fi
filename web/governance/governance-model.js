/**
 * Governance proposals — read-only model for the Roadmap Phase 3 preview.
 *
 * DOM-free so it can be unit-tested and reused. It turns raw proposal records
 * (from an indexer, a JSON file, or later the governance contract) into
 * display-ready objects: a known status, vote totals with a breakdown that
 * adds up to 100%, and time remaining.
 *
 * Read-only: there is no governance contract yet (`GOVERNANCE_READ_ONLY`).
 * Nothing here submits a vote; the UI shows a notice instead of vote buttons.
 *
 * Raw proposal shape (extra fields are ignored):
 *   {
 *     id: string | number,
 *     title: string,
 *     description?: string,      // plain text; blank lines split paragraphs
 *     proposer?: string,
 *     status?: string,           // see PROPOSAL_STATUS; derived from times if absent
 *     startsAt: number | string | Date,   // ms epoch, ISO string or Date
 *     endsAt: number | string | Date,
 *     votes?: { for, against, abstain },  // whole-token amounts: number | string | bigint
 *     quorum?: number | string | bigint,
 *   }
 */

/** True until the governance contract lands; the UI must not offer voting. */
export const GOVERNANCE_READ_ONLY = true;

export const PROPOSAL_STATUS = Object.freeze({
  PENDING: 'pending',
  ACTIVE: 'active',
  SUCCEEDED: 'succeeded',
  DEFEATED: 'defeated',
  QUEUED: 'queued',
  EXECUTED: 'executed',
  CANCELED: 'canceled',
  EXPIRED: 'expired',
});

/** Label and tone (maps to a design-token colour) for each status. */
export const STATUS_META = Object.freeze({
  pending: Object.freeze({ label: 'Pending', tone: 'neutral', open: true }),
  active: Object.freeze({ label: 'Active', tone: 'info', open: true }),
  succeeded: Object.freeze({ label: 'Succeeded', tone: 'success', open: false }),
  defeated: Object.freeze({ label: 'Defeated', tone: 'danger', open: false }),
  queued: Object.freeze({ label: 'Queued', tone: 'warning', open: false }),
  executed: Object.freeze({ label: 'Executed', tone: 'success', open: false }),
  canceled: Object.freeze({ label: 'Canceled', tone: 'neutral', open: false }),
  expired: Object.freeze({ label: 'Expired', tone: 'neutral', open: false }),
});

export const VOTE_CHOICES = Object.freeze(['for', 'against', 'abstain']);

function toTime(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'string' && value.trim()) {
    if (/^\d+$/.test(value.trim())) return Number(value);
    return Date.parse(value);
  }
  return NaN;
}

function toAmount(value) {
  try {
    if (typeof value === 'bigint') return value < 0n ? 0n : value;
    if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? BigInt(Math.floor(value)) : 0n;
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) return BigInt(value.trim());
  } catch {
    // fall through
  }
  return 0n;
}

/**
 * Split votes into percentages (one decimal) that always add up to exactly
 * 100.0 when there are votes, using largest-remainder rounding.
 */
export function voteBreakdown(votes = {}, quorum) {
  const amounts = Object.fromEntries(VOTE_CHOICES.map((c) => [c, toAmount(votes?.[c])]));
  const total = VOTE_CHOICES.reduce((sum, c) => sum + amounts[c], 0n);

  const percent = Object.fromEntries(VOTE_CHOICES.map((c) => [c, 0]));
  if (total > 0n) {
    // Work in tenths of a percent (0–1000).
    const exact = VOTE_CHOICES.map((c) => ({ c, scaled: amounts[c] * 1000n, floor: (amounts[c] * 1000n) / total }));
    let assigned = exact.reduce((sum, e) => sum + e.floor, 0n);
    const byRemainder = [...exact].sort((a, b) => {
      const ra = a.scaled % total;
      const rb = b.scaled % total;
      return ra === rb ? 0 : ra > rb ? -1 : 1;
    });
    for (const e of byRemainder) {
      if (assigned >= 1000n) break;
      e.floor += 1n;
      assigned += 1n;
    }
    for (const e of exact) percent[e.c] = Number(e.floor) / 10;
  }

  const quorumAmount = quorum === undefined || quorum === null ? null : toAmount(quorum);
  return Object.freeze({
    ...amounts,
    total,
    percent: Object.freeze(percent),
    quorum: quorumAmount,
    // Common convention: for + abstain count toward quorum.
    quorumReached: quorumAmount === null ? null : amounts.for + amounts.abstain >= quorumAmount,
  });
}

/** Status from the record, or derived from its voting window. */
export function deriveStatus(raw, now = Date.now()) {
  const given = typeof raw?.status === 'string' ? raw.status.toLowerCase() : '';
  if (STATUS_META[given]) return given;
  const start = toTime(raw?.startsAt);
  const end = toTime(raw?.endsAt);
  if (Number.isFinite(start) && now < start) return PROPOSAL_STATUS.PENDING;
  if (Number.isFinite(end) && now < end) return PROPOSAL_STATUS.ACTIVE;
  if (!Number.isFinite(end)) return PROPOSAL_STATUS.PENDING;
  const { for: yes, against: no } = voteBreakdown(raw?.votes);
  return yes > no ? PROPOSAL_STATUS.SUCCEEDED : PROPOSAL_STATUS.DEFEATED;
}

/**
 * Human time remaining: "Starts in 2d 4h", "3d 2h left", "45m left",
 * "Less than a minute left", "Ended".
 */
export function formatTimeRemaining(startsAt, endsAt, now = Date.now()) {
  const start = toTime(startsAt);
  const end = toTime(endsAt);
  const span = (ms) => {
    const minutes = Math.floor(ms / 60_000);
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const mins = minutes % 60;
    if (days > 0) return hours ? `${days}d ${hours}h` : `${days}d`;
    if (hours > 0) return mins ? `${hours}h ${mins}m` : `${hours}h`;
    return `${mins}m`;
  };
  if (Number.isFinite(start) && now < start) {
    const ms = start - now;
    return ms < 60_000 ? 'Starts in less than a minute' : `Starts in ${span(ms)}`;
  }
  if (!Number.isFinite(end)) return 'No end date';
  if (now >= end) return 'Ended';
  const ms = end - now;
  return ms < 60_000 ? 'Less than a minute left' : `${span(ms)} left`;
}

/** Compact vote count: 950, 12.5K, 3.2M, 1.1B. */
export function formatVotes(amount) {
  const value = toAmount(amount);
  const units = [
    [1_000_000_000n, 'B'],
    [1_000_000n, 'M'],
    [1_000n, 'K'],
  ];
  for (const [size, suffix] of units) {
    if (value >= size) {
      const tenths = (value * 10n) / size;
      const whole = tenths / 10n;
      const frac = tenths % 10n;
      return `${whole}${frac ? `.${frac}` : ''}${suffix}`;
    }
  }
  return value.toString();
}

function paragraphs(text) {
  if (typeof text !== 'string') return [];
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * Normalise one raw proposal into a frozen, display-ready object.
 * Returns null for records without an id or title.
 */
export function normalizeProposal(raw, now = Date.now()) {
  if (!raw || (raw.id === undefined || raw.id === null || raw.id === '')) return null;
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!title) return null;
  const status = deriveStatus(raw, now);
  const startsAt = toTime(raw.startsAt);
  const endsAt = toTime(raw.endsAt);
  return Object.freeze({
    id: String(raw.id),
    title,
    paragraphs: Object.freeze(paragraphs(raw.description)),
    summary: paragraphs(raw.description)[0] ?? '',
    proposer: typeof raw.proposer === 'string' ? raw.proposer : null,
    status,
    statusLabel: STATUS_META[status].label,
    tone: STATUS_META[status].tone,
    open: STATUS_META[status].open,
    startsAt: Number.isFinite(startsAt) ? startsAt : null,
    endsAt: Number.isFinite(endsAt) ? endsAt : null,
    timeRemaining: formatTimeRemaining(startsAt, endsAt, now),
    votes: voteBreakdown(raw.votes, raw.quorum),
  });
}

const STATUS_ORDER = { active: 0, pending: 1 };

/**
 * Normalise a list and sort it: active (ending soonest first), then pending
 * (starting soonest first), then closed (most recently ended first).
 * Invalid records and duplicate ids are dropped.
 */
export function prepareProposals(list, now = Date.now()) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const p = normalizeProposal(raw, now);
    if (!p || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  const rank = (p) => STATUS_ORDER[p.status] ?? 2;
  return out.sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    if (a.status === 'active') return (a.endsAt ?? Infinity) - (b.endsAt ?? Infinity);
    if (a.status === 'pending') return (a.startsAt ?? Infinity) - (b.startsAt ?? Infinity);
    return (b.endsAt ?? -Infinity) - (a.endsAt ?? -Infinity);
  });
}

/** Keep proposals in a filter: 'all' | 'open' | 'closed' | a status. */
export function filterProposals(proposals, filter = 'all') {
  if (filter === 'all') return proposals;
  if (filter === 'open') return proposals.filter((p) => p.open);
  if (filter === 'closed') return proposals.filter((p) => !p.open);
  return proposals.filter((p) => p.status === filter);
}
