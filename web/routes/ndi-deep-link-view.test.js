import assert from 'node:assert/strict';
import test from 'node:test';

import { installDom } from '../test/helpers/dom.js';

const document = installDom();
const { NdiDeepLinkView } = await import('./ndi-deep-link-view.js');

const ACCOUNT = '0x52908400098527886E0F7030069857D2E4169EE7';
const TX = `0x${'ab'.repeat(32)}`;

function mount(attrs = {}, loaders) {
  const view = document.createElement('ndi-deep-link-view');
  for (const [k, v] of Object.entries(attrs)) view.setAttribute(k, v);
  if (loaders) view._loaders = loaders;
  document.body.appendChild(view);
  return view;
}

const panel = (view) => view.shadowRoot.querySelector('section');
const text = (node) => node.querySelectorAll('h2').map((n) => n.textContent).concat(node.querySelectorAll('p').map((n) => n.textContent));

test('registers <ndi-deep-link-view>', () => {
  assert.equal(customElements.get('ndi-deep-link-view'), NdiDeepLinkView);
});

test('renders the loan detail panel from the URL', async () => {
  const view = mount({ path: `/ethereum/loan/${ACCOUNT}` }, {
    loan: async () => ({ status: 'Active', principal: '1,000 USDC', healthFactor: '1.84', ignored: 'x' }),
  });
  const result = await view.refresh();
  assert.equal(result.status, 'ok');
  assert.equal(view.getAttribute('state'), 'ok');
  const p = panel(view);
  assert.ok(text(p).includes(ACCOUNT));
  assert.ok(text(p).includes('Loan · Ethereum'));
  assert.deepEqual(p.querySelectorAll('dt').map((n) => n.textContent), ['Status', 'Borrowed', 'Health factor']);
  assert.deepEqual(p.querySelectorAll('dd').map((n) => n.textContent), ['Active', '1,000 USDC', '1.84']);
  const link = p.querySelector('a');
  assert.equal(link.getAttribute('href'), `https://etherscan.io/address/${ACCOUNT}`);
  assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
});

test('reads the location (hash links) when no path attribute is set', async () => {
  const view = mount({}, { tx: async () => ({ status: 'Confirmed' }) });
  view.location = { pathname: '/web/deep-link.html', hash: `#/sepolia/tx/${TX}` };
  const result = await view.refresh();
  assert.equal(result.route.kind, 'tx');
  assert.equal(panel(view).querySelector('a').getAttribute('href'), `https://sepolia.etherscan.io/tx/${TX}`);
});

test('handles not-found gracefully', async () => {
  const view = mount({ path: '/ethereum/loan/0x123', 'base-path': '/app' });
  const result = await view.refresh();
  assert.equal(result.reason, 'invalid-id');
  assert.equal(view.getAttribute('state'), 'not-found');
  assert.ok(text(panel(view)).includes('This link looks broken'));
  assert.equal(panel(view).querySelector('a').getAttribute('href'), '/app/');

  const missing = mount({ path: `/ethereum/stake/${ACCOUNT}` }, { stake: async () => null });
  await missing.refresh();
  assert.ok(text(panel(missing)).includes('Stake not found'));
});

test('shows a retryable error when the loader fails', async () => {
  let down = true;
  const view = mount({ path: `/stellar-testnet/tx/${'cd'.repeat(32)}` }, {
    tx: async () => {
      if (down) throw new Error('timeout');
      return { status: 'Success' };
    },
  });
  await view.refresh();
  assert.equal(view.getAttribute('state'), 'error');
  assert.ok(text(panel(view)).includes('Couldn’t load this link'));
  down = false;
  await view.refresh();
  assert.equal(view.getAttribute('state'), 'ok');
});

test('a stale load never overwrites a newer navigation', async () => {
  let release;
  const slow = new Promise((resolve) => (release = resolve));
  const view = mount({ path: `/ethereum/loan/${ACCOUNT}` }, {
    loan: () => slow,
    tx: async () => ({ status: 'Confirmed' }),
  });
  const first = view.refresh();
  view.setAttribute('path', `/ethereum/tx/${TX}`);
  const second = view.refresh();
  release({ status: 'Active' });
  await Promise.all([first, second]);
  assert.ok(text(panel(view)).includes('Transaction · Ethereum'));
});
