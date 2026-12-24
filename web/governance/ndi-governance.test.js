import assert from 'node:assert/strict';
import test from 'node:test';

import { installDom } from '../test/helpers/dom.js';

const document = installDom();
const { NdiGovernance } = await import('./ndi-governance.js');

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);
const DAY = 86_400_000;

const PROPOSALS = [
  {
    id: 'ndip-2',
    title: 'Lower the borrow rate',
    description: 'Cut the base rate to 4%.\n\nThis keeps borrowing competitive.',
    proposer: '0x52908400098527886E0F7030069857D2E4169EE7',
    startsAt: NOW - DAY,
    endsAt: NOW + 2 * DAY,
    votes: { for: 1_200_000, against: 400_000, abstain: 0 },
    quorum: 1_000_000,
  },
  { id: 'ndip-1', title: 'Add USDC as collateral', status: 'executed', endsAt: NOW - 10 * DAY, votes: { for: 900, against: 100 } },
];

function mount(attrs = {}) {
  const gov = document.createElement('ndi-governance');
  gov.now = () => NOW;
  for (const [k, v] of Object.entries(attrs)) gov.setAttribute(k, v === true ? '' : v);
  document.body.appendChild(gov);
  return gov;
}

const body = (gov) => gov.shadowRoot.querySelector('.body');
const texts = (node, sel) => node.querySelectorAll(sel).map((n) => n.textContent);

test('registers <ndi-governance>', () => {
  assert.equal(customElements.get('ndi-governance'), NdiGovernance);
});

test('always shows the read-only notice and no vote buttons', () => {
  const gov = mount();
  gov.proposals = PROPOSALS;
  gov.select('ndip-2');
  const notice = gov.shadowRoot.querySelector('.notice');
  assert.match(notice.textContent, /read-only/);
  assert.equal(notice.getAttribute('role'), 'note');
  const labels = texts(gov.shadowRoot, 'button');
  assert.ok(!labels.some((t) => /vote/i.test(t)), `unexpected vote control: ${labels}`);
  assert.ok(texts(body(gov), 'p').some((t) => /Voting will open here/.test(t)));
});

test('loading shows skeleton rows', () => {
  const gov = mount({ loading: true });
  assert.equal(gov.getAttribute('state'), 'loading');
  assert.equal(body(gov).getAttribute('aria-busy'), 'true');
  assert.equal(body(gov).querySelectorAll('.skeleton').length, 3);
  gov.proposals = PROPOSALS;
  assert.equal(gov.getAttribute('state'), 'loading', 'stays loading until the attribute is removed');
  gov.removeAttribute('loading');
  assert.equal(gov.getAttribute('state'), 'list');
});

test('no proposals shows the empty state', () => {
  const gov = mount();
  gov.proposals = [];
  assert.equal(gov.getAttribute('state'), 'empty');
  assert.deepEqual(texts(body(gov), 'h2'), ['No proposals yet']);
});

test('the list shows status, vote counts and time remaining', () => {
  const gov = mount();
  gov.proposals = PROPOSALS;
  assert.equal(gov.getAttribute('state'), 'list');
  const items = body(gov).querySelectorAll('.item');
  assert.equal(items.length, 2);
  assert.deepEqual(texts(body(gov), '.title'), ['Lower the borrow rate', 'Add USDC as collateral']);
  assert.deepEqual(texts(body(gov), '.badge'), ['Active', 'Executed']);
  assert.deepEqual(texts(body(gov), '.votes'), ['For 75% · Against 25% · 1.6M votes', 'For 90% · Against 10% · 1K votes']);
  assert.deepEqual(texts(body(gov), '.time'), ['2d left', 'Ended']);
  assert.match(items[0].getAttribute('aria-label'), /Lower the borrow rate\. Active\./);
});

test('selecting a proposal opens the detail view with a vote breakdown', () => {
  const gov = mount();
  gov.proposals = PROPOSALS;
  const events = [];
  gov.addEventListener('ndi-governance-select', (e) => events.push(e.detail));
  body(gov).querySelector('.item').click();

  assert.equal(gov.getAttribute('state'), 'detail');
  assert.equal(gov.getAttribute('selected'), 'ndip-2');
  assert.deepEqual(events, [{ id: 'ndip-2' }]);
  const detail = body(gov);
  assert.deepEqual(texts(detail, 'h2'), ['Lower the borrow rate']);
  assert.equal(gov.ownerDocument.activeElement?.textContent, 'Lower the borrow rate', 'focus moves to the heading');
  assert.deepEqual(
    detail.querySelectorAll('.choice').map((row) => row.getAttribute('data-choice')),
    ['for', 'against', 'abstain'],
  );
  assert.ok(texts(detail, '.meta').includes('75% · 1.2M votes'));
  assert.ok(texts(detail, '.totals')[0].includes('quorum 1M (reached)'));
  assert.ok(texts(detail, 'p').includes('This keeps borrowing competitive.'));
  assert.ok(texts(detail, '.proposer')[0].startsWith('Proposed by 0x5290'));
});

test('back returns to the list; an unknown id shows not-found', () => {
  const gov = mount({ selected: 'ndip-99' });
  gov.proposals = PROPOSALS;
  assert.deepEqual(texts(body(gov), 'h2'), ['Proposal not found']);
  body(gov).querySelector('.back').click();
  assert.equal(gov.getAttribute('state'), 'list');
  assert.equal(gov.hasAttribute('selected'), false);
});

test('closed proposals do not show the voting-soon note', () => {
  const gov = mount();
  gov.proposals = PROPOSALS;
  gov.select('ndip-1');
  assert.ok(!texts(body(gov), 'p').some((t) => /Voting will open here/.test(t)));
});

test('titles and descriptions are rendered as text, never HTML', () => {
  const gov = mount();
  gov.proposals = [{ id: 'x', title: '<img src=x onerror=alert(1)>', description: '<b>hi</b>', status: 'active', endsAt: NOW + DAY }];
  gov.select('x');
  assert.equal(texts(body(gov), 'h2')[0], '<img src=x onerror=alert(1)>');
  assert.equal(body(gov).querySelectorAll('img').length, 0);
});
