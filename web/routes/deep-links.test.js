import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CHAINS,
  NOT_FOUND_REASONS,
  buildDeepLink,
  explorerUrlFor,
  extractRoutePath,
  isValidId,
  notFoundMessage,
  parseDeepLink,
  resolveDeepLink,
} from './deep-links.js';

const EVM_ACCOUNT = '0x52908400098527886E0F7030069857D2E4169EE7';
const EVM_TX = `0x${'ab'.repeat(32)}`;
const STELLAR_ACCOUNT = `G${'A'.repeat(55)}`;
const STELLAR_CONTRACT = `C${'B'.repeat(55)}`;
const STELLAR_TX = 'cd'.repeat(32);

const SAMPLE_IDS = {
  evm: { loan: EVM_ACCOUNT, stake: EVM_ACCOUNT, tx: EVM_TX },
  stellar: { loan: STELLAR_ACCOUNT, stake: STELLAR_CONTRACT, tx: STELLAR_TX },
};

test('every kind resolves on every chain', () => {
  for (const [chain, info] of Object.entries(CHAINS)) {
    for (const kind of ['loan', 'stake', 'tx']) {
      const id = SAMPLE_IDS[info.family][kind];
      const result = parseDeepLink(`/${chain}/${kind}/${id}`);
      assert.equal(result.status, 'ok', `${chain}/${kind}`);
      assert.equal(result.route.kind, kind);
      assert.equal(result.route.chain, chain);
      assert.equal(result.route.chainInfo, info);
    }
  }
});

test('parse and build round-trip', () => {
  for (const [chain, info] of Object.entries(CHAINS)) {
    for (const kind of ['loan', 'stake', 'tx']) {
      const target = { kind, chain, id: SAMPLE_IDS[info.family][kind] };
      const path = buildDeepLink(target);
      const { route } = parseDeepLink(path);
      assert.equal(route.path, path);
      assert.equal(buildDeepLink(route), path);
    }
  }
});

test('accepts full URLs, query strings, trailing slashes and hash links', () => {
  const expected = `/ethereum/loan/${EVM_ACCOUNT}`;
  assert.equal(parseDeepLink(`https://app.ndi.fi/ethereum/loan/${EVM_ACCOUNT}?ref=support`).route.path, expected);
  assert.equal(parseDeepLink(`/ethereum/loan/${EVM_ACCOUNT}/`).route.path, expected);
  assert.equal(parseDeepLink(`/web/deep-link.html#/ethereum/loan/${EVM_ACCOUNT}`).route.path, expected);
  assert.equal(parseDeepLink({ pathname: '/index.html', hash: `#/ethereum/loan/${EVM_ACCOUNT}` }).route.path, expected);
  assert.equal(parseDeepLink({ pathname: expected, hash: '#details' }).route.path, expected, 'a plain anchor hash is ignored');
});

test('honours a base path', () => {
  const path = buildDeepLink({ kind: 'tx', chain: 'sepolia', id: EVM_TX }, { basePath: '/app/' });
  assert.equal(path, `/app/sepolia/tx/${EVM_TX}`);
  assert.equal(parseDeepLink(path, { basePath: '/app' }).status, 'ok');
  assert.equal(extractRoutePath('/app', { basePath: '/app' }), '/');
  assert.equal(buildDeepLink({ kind: 'tx', chain: 'sepolia', id: EVM_TX }, { hash: true, basePath: 'web' }), `/web#/sepolia/tx/${EVM_TX}`);
});

test('chain-less links use the default chain when one is given', () => {
  assert.equal(parseDeepLink(`/stake/${EVM_ACCOUNT}`).reason, NOT_FOUND_REASONS.UNKNOWN_ROUTE);
  const result = parseDeepLink(`/stake/${EVM_ACCOUNT}`, { defaultChain: 'ethereum' });
  assert.equal(result.status, 'ok');
  assert.equal(result.route.path, `/ethereum/stake/${EVM_ACCOUNT}`);
});

test('tx hashes are canonicalised to lower case; account checksums are kept', () => {
  const upper = `0x${'AB'.repeat(32)}`;
  assert.equal(parseDeepLink(`/ethereum/tx/${upper}`).route.id, upper.toLowerCase());
  assert.equal(parseDeepLink(`/ETHEREUM/LOAN/${EVM_ACCOUNT}`).route.id, EVM_ACCOUNT);
});

test('unknown routes, chains and malformed ids are not found with a reason', () => {
  const cases = [
    ['/', NOT_FOUND_REASONS.UNKNOWN_ROUTE],
    ['/ethereum/vault/0x00', NOT_FOUND_REASONS.UNKNOWN_ROUTE],
    [`/ethereum/loan/${EVM_ACCOUNT}/extra`, NOT_FOUND_REASONS.UNKNOWN_ROUTE],
    ['/ethereum/loan/%E0%A4%A', NOT_FOUND_REASONS.UNKNOWN_ROUTE],
    [`/polygon/loan/${EVM_ACCOUNT}`, NOT_FOUND_REASONS.UNKNOWN_CHAIN],
    ['/ethereum/loan/0x1234', NOT_FOUND_REASONS.INVALID_ID],
    [`/ethereum/tx/${STELLAR_TX}`, NOT_FOUND_REASONS.INVALID_ID],
    [`/stellar/loan/${EVM_ACCOUNT}`, NOT_FOUND_REASONS.INVALID_ID],
    [`/stellar/tx/${EVM_TX}`, NOT_FOUND_REASONS.INVALID_ID],
    ['/stellar/stake/<script>', NOT_FOUND_REASONS.INVALID_ID],
  ];
  for (const [path, reason] of cases) {
    const result = parseDeepLink(path);
    assert.equal(result.status, 'not-found', path);
    assert.equal(result.reason, reason, path);
  }
});

test('buildDeepLink refuses to produce a broken link', () => {
  assert.throws(() => buildDeepLink({ kind: 'vault', chain: 'ethereum', id: EVM_ACCOUNT }), /kind/);
  assert.throws(() => buildDeepLink({ kind: 'loan', chain: 'polygon', id: EVM_ACCOUNT }), /Unsupported chain/);
  assert.throws(() => buildDeepLink({ kind: 'loan', chain: 'stellar', id: EVM_ACCOUNT }), /Invalid account/);
});

test('isValidId checks per chain family', () => {
  assert.ok(isValidId('loan', 'ethereum', EVM_ACCOUNT));
  assert.ok(!isValidId('loan', 'ethereum', STELLAR_ACCOUNT));
  assert.ok(isValidId('tx', 'stellar-testnet', STELLAR_TX));
  assert.ok(!isValidId('tx', 'nope', STELLAR_TX));
});

test('explorerUrlFor points at the right network explorer', () => {
  assert.equal(explorerUrlFor(parseDeepLink(`/sepolia/tx/${EVM_TX}`).route), `https://sepolia.etherscan.io/tx/${EVM_TX}`);
  assert.equal(
    explorerUrlFor(parseDeepLink(`/stellar-testnet/loan/${STELLAR_ACCOUNT}`).route),
    `https://stellar.expert/explorer/testnet/account/${STELLAR_ACCOUNT}`,
  );
  assert.equal(explorerUrlFor({ chain: 'nope' }), null);
});

test('resolveDeepLink calls the matching loader with the route', async () => {
  const calls = [];
  const loaders = {
    loan: async (route) => {
      calls.push(route);
      return { principal: '100 USDC' };
    },
  };
  const result = await resolveDeepLink(`/ethereum/loan/${EVM_ACCOUNT}`, loaders);
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.data, { principal: '100 USDC' });
  assert.equal(calls[0].id, EVM_ACCOUNT);
});

test('resolveDeepLink: missing data is not-found, loader errors are errors', async () => {
  const missing = await resolveDeepLink(`/ethereum/stake/${EVM_ACCOUNT}`, { stake: async () => null });
  assert.equal(missing.status, 'not-found');
  assert.equal(missing.reason, NOT_FOUND_REASONS.MISSING);

  const failed = await resolveDeepLink(`/ethereum/stake/${EVM_ACCOUNT}`, {
    stake: async () => {
      throw new Error('rpc down');
    },
  });
  assert.equal(failed.status, 'error');
  assert.equal(failed.error.message, 'rpc down');

  const noLoader = await resolveDeepLink(`/ethereum/tx/${EVM_TX}`, {});
  assert.equal(noLoader.status, 'ok');
  assert.equal(noLoader.data, null);

  let called = false;
  const invalid = await resolveDeepLink('/ethereum/tx/0x1', { tx: () => (called = true) });
  assert.equal(invalid.reason, NOT_FOUND_REASONS.INVALID_ID);
  assert.equal(called, false, 'malformed links never hit the loader');
});

test('notFoundMessage explains each reason without jargon', () => {
  assert.match(notFoundMessage(parseDeepLink(`/polygon/loan/${EVM_ACCOUNT}`)).title, /Network not supported/);
  assert.match(notFoundMessage(parseDeepLink('/ethereum/loan/0x1')).body, /isn’t valid for Ethereum/);
  assert.match(notFoundMessage({ reason: 'missing', kind: 'stake', chain: 'stellar' }).title, /Stake not found/);
  assert.equal(notFoundMessage(parseDeepLink('/')).title, 'Page not found');
});
