import assert from 'node:assert/strict';
import test from 'node:test';

import {
  GOVERNANCE_READ_ONLY,
  deriveStatus,
  filterProposals,
  formatTimeRemaining,
  formatVotes,
  normalizeProposal,
  prepareProposals,
  voteBreakdown,
} from './governance-model.js';

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

test('governance is read-only until the contract lands', () => {
  assert.equal(GOVERNANCE_READ_ONLY, true);
});

test('voteBreakdown totals votes and percentages always add to 100', () => {
  const v = voteBreakdown({ for: 1, against: 1, abstain: 1 });
  assert.equal(v.total, 3n);
  assert.equal(Math.round((v.percent.for + v.percent.against + v.percent.abstain) * 10), 1000);
  assert.deepEqual(v.percent, { for: 33.4, against: 33.3, abstain: 33.3 });

  const big = voteBreakdown({ for: '1250000000000000000000', against: 750000n, abstain: 0 });
  assert.equal(big.percent.for, 100);

  const none = voteBreakdown();
  assert.equal(none.total, 0n);
  assert.deepEqual(none.percent, { for: 0, against: 0, abstain: 0 });

  const junk = voteBreakdown({ for: -5, against: 'lots', abstain: NaN });
  assert.equal(junk.total, 0n);
});

test('voteBreakdown reports quorum when one is given', () => {
  assert.equal(voteBreakdown({ for: 60, abstain: 40 }, 100).quorumReached, true);
  assert.equal(voteBreakdown({ for: 60, against: 100 }, 100).quorumReached, false);
  assert.equal(voteBreakdown({ for: 60 }).quorumReached, null);
});

test('deriveStatus uses the given status or the voting window', () => {
  assert.equal(deriveStatus({ status: 'Executed' }, NOW), 'executed');
  assert.equal(deriveStatus({ status: 'weird', startsAt: NOW + HOUR, endsAt: NOW + DAY }, NOW), 'pending');
  assert.equal(deriveStatus({ startsAt: NOW - HOUR, endsAt: NOW + DAY }, NOW), 'active');
  assert.equal(deriveStatus({ endsAt: NOW - 1, votes: { for: 2, against: 1 } }, NOW), 'succeeded');
  assert.equal(deriveStatus({ endsAt: NOW - 1, votes: { for: 1, against: 1 } }, NOW), 'defeated');
  assert.equal(deriveStatus({}, NOW), 'pending');
});

test('formatTimeRemaining covers pending, active and ended proposals', () => {
  assert.equal(formatTimeRemaining(NOW + 2 * DAY + 4 * HOUR, NOW + 5 * DAY, NOW), 'Starts in 2d 4h');
  assert.equal(formatTimeRemaining(NOW - DAY, NOW + 3 * DAY + 2 * HOUR, NOW), '3d 2h left');
  assert.equal(formatTimeRemaining(NOW - DAY, NOW + 3 * DAY, NOW), '3d left');
  assert.equal(formatTimeRemaining(NOW - DAY, NOW + 90 * 60_000, NOW), '1h 30m left');
  assert.equal(formatTimeRemaining(NOW - DAY, NOW + 45 * 60_000, NOW), '45m left');
  assert.equal(formatTimeRemaining(NOW - DAY, NOW + 10_000, NOW), 'Less than a minute left');
  assert.equal(formatTimeRemaining(NOW - DAY, NOW, NOW), 'Ended');
  assert.equal(formatTimeRemaining(undefined, undefined, NOW), 'No end date');
  assert.equal(formatTimeRemaining(new Date(NOW - DAY).toISOString(), new Date(NOW + DAY).toISOString(), NOW), '1d left');
});

test('formatVotes is compact', () => {
  assert.equal(formatVotes(950), '950');
  assert.equal(formatVotes(12_500), '12.5K');
  assert.equal(formatVotes(3_000_000), '3M');
  assert.equal(formatVotes('1100000000'), '1.1B');
  assert.equal(formatVotes(undefined), '0');
});

test('normalizeProposal shapes a record and rejects unusable ones', () => {
  const p = normalizeProposal(
    {
      id: 7,
      title: '  Raise the deposit cap  ',
      description: 'Raise it to 5M.\n\nRationale: demand.',
      proposer: '0xabc',
      startsAt: NOW - DAY,
      endsAt: NOW + DAY,
      votes: { for: 3, against: 1 },
    },
    NOW,
  );
  assert.equal(p.id, '7');
  assert.equal(p.title, 'Raise the deposit cap');
  assert.deepEqual([...p.paragraphs], ['Raise it to 5M.', 'Rationale: demand.']);
  assert.equal(p.summary, 'Raise it to 5M.');
  assert.equal(p.status, 'active');
  assert.equal(p.statusLabel, 'Active');
  assert.equal(p.open, true);
  assert.equal(p.timeRemaining, '1d left');
  assert.equal(p.votes.percent.for, 75);
  assert.ok(Object.isFrozen(p));

  assert.equal(normalizeProposal(null), null);
  assert.equal(normalizeProposal({ title: 'no id' }), null);
  assert.equal(normalizeProposal({ id: 1, title: '   ' }), null);
});

test('prepareProposals sorts active, then pending, then closed, and drops bad rows', () => {
  const list = prepareProposals(
    [
      { id: 'old', title: 'Old', startsAt: NOW - 10 * DAY, endsAt: NOW - 5 * DAY },
      { id: 'recent', title: 'Recent', status: 'executed', endsAt: NOW - DAY },
      { id: 'soon', title: 'Soon', startsAt: NOW + HOUR, endsAt: NOW + 3 * DAY },
      { id: 'late', title: 'Late', startsAt: NOW - DAY, endsAt: NOW + 5 * DAY },
      { id: 'urgent', title: 'Urgent', startsAt: NOW - DAY, endsAt: NOW + HOUR },
      { id: 'urgent', title: 'Duplicate' },
      { title: 'No id' },
    ],
    NOW,
  );
  assert.deepEqual(list.map((p) => p.id), ['urgent', 'late', 'soon', 'recent', 'old']);
  assert.deepEqual(prepareProposals('nope'), []);
});

test('filterProposals by open/closed/status', () => {
  const list = prepareProposals(
    [
      { id: 'a', title: 'A', startsAt: NOW - DAY, endsAt: NOW + DAY },
      { id: 'b', title: 'B', status: 'defeated' },
    ],
    NOW,
  );
  assert.deepEqual(filterProposals(list, 'open').map((p) => p.id), ['a']);
  assert.deepEqual(filterProposals(list, 'closed').map((p) => p.id), ['b']);
  assert.deepEqual(filterProposals(list, 'defeated').map((p) => p.id), ['b']);
  assert.equal(filterProposals(list).length, 2);
});
