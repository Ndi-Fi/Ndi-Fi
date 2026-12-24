/**
 * Deep-linkable routes for positions and transactions — framework-free and
 * DOM-free, so routing can be unit-tested and shared by any page.
 *
 * Routes (one set per chain):
 *
 *   /:chain/loan/:account   a borrower's loan
 *   /:chain/stake/:account  a staker's position
 *   /:chain/tx/:hash        a transaction
 *
 * Loans and stakes are keyed by the owner's account on every chain
 * (`loans[address]` / `stakes[address]` in Solidity, `Stake(Address)` in the
 * Stellar contracts), so the id is an account: `0x…` (40 hex) on EVM chains,
 * a `G…`/`C…` strkey on Stellar. Transaction hashes are `0x` + 64 hex on EVM
 * chains and 64 hex (no prefix) on Stellar.
 *
 * The chain segment may be omitted (`/loan/:account`) when a `defaultChain`
 * is given. Links work as a path (`/ethereum/tx/0x…`) when the host rewrites
 * these paths to the app page, or as a hash (`page.html#/ethereum/tx/0x…`)
 * on any static host.
 */

/** Supported chains, keyed by their URL slug. */
export const CHAINS = Object.freeze({
  ethereum: Object.freeze({ slug: 'ethereum', family: 'evm', chainId: 1, label: 'Ethereum' }),
  sepolia: Object.freeze({ slug: 'sepolia', family: 'evm', chainId: 11155111, label: 'Sepolia testnet' }),
  stellar: Object.freeze({ slug: 'stellar', family: 'stellar', network: 'public', label: 'Stellar' }),
  'stellar-testnet': Object.freeze({ slug: 'stellar-testnet', family: 'stellar', network: 'testnet', label: 'Stellar testnet' }),
});

/** Route kinds and the id each one takes. */
export const ROUTE_KINDS = Object.freeze({
  loan: Object.freeze({ id: 'account', label: 'Loan' }),
  stake: Object.freeze({ id: 'account', label: 'Stake' }),
  tx: Object.freeze({ id: 'hash', label: 'Transaction' }),
});

/** Why a link did not resolve. */
export const NOT_FOUND_REASONS = Object.freeze({
  UNKNOWN_ROUTE: 'unknown-route', // path isn't one of ours
  UNKNOWN_CHAIN: 'unknown-chain', // chain slug isn't supported
  INVALID_ID: 'invalid-id', // malformed account or hash for that chain
  MISSING: 'missing', // well-formed, but nothing exists there
});

const ID_PATTERNS = Object.freeze({
  evm: Object.freeze({
    account: /^0x[0-9a-fA-F]{40}$/,
    hash: /^0x[0-9a-fA-F]{64}$/,
  }),
  stellar: Object.freeze({
    account: /^[GC][A-Z2-7]{55}$/,
    hash: /^[0-9a-fA-F]{64}$/,
  }),
});

const EXPLORERS = Object.freeze({
  ethereum: { tx: 'https://etherscan.io/tx/', account: 'https://etherscan.io/address/' },
  sepolia: { tx: 'https://sepolia.etherscan.io/tx/', account: 'https://sepolia.etherscan.io/address/' },
  stellar: { tx: 'https://stellar.expert/explorer/public/tx/', account: 'https://stellar.expert/explorer/public/account/' },
  'stellar-testnet': {
    tx: 'https://stellar.expert/explorer/testnet/tx/',
    account: 'https://stellar.expert/explorer/testnet/account/',
  },
});

function normalizeBase(basePath = '') {
  const trimmed = String(basePath).trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

/**
 * Pull the route path out of a string path, a URL string or a URL/Location.
 * A `#/…` hash wins over the pathname so hash links work on static hosts.
 */
export function extractRoutePath(input, { basePath = '' } = {}) {
  let pathname = '';
  let hash = '';
  if (input && typeof input === 'object') {
    pathname = String(input.pathname ?? '');
    hash = String(input.hash ?? '');
  } else {
    const raw = String(input ?? '');
    const hashAt = raw.indexOf('#');
    const beforeHash = hashAt === -1 ? raw : raw.slice(0, hashAt);
    hash = hashAt === -1 ? '' : raw.slice(hashAt);
    try {
      pathname = /^[a-z][a-z0-9+.-]*:\/\//i.test(beforeHash) ? new URL(beforeHash).pathname : beforeHash.split('?')[0];
    } catch {
      pathname = beforeHash.split('?')[0];
    }
  }

  if (hash.startsWith('#/')) return hash.slice(1).split('?')[0];

  const base = normalizeBase(basePath);
  if (base && (pathname === base || pathname.startsWith(`${base}/`))) pathname = pathname.slice(base.length) || '/';
  return pathname;
}

function decode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** Is `id` a well-formed id of `kind` for `chain`? */
export function isValidId(kind, chain, id) {
  const info = CHAINS[chain];
  const route = ROUTE_KINDS[kind];
  if (!info || !route || typeof id !== 'string') return false;
  return ID_PATTERNS[info.family][route.id].test(id);
}

/** Canonical form: lower-case EVM tx hashes and Stellar hashes; keep account checksums. */
function canonicalId(kind, chain, id) {
  if (ROUTE_KINDS[kind].id === 'hash') return id.toLowerCase();
  return id;
}

/**
 * Parse a deep link.
 *
 * @param {string|URL|Location} input  path, URL, or location-like object
 * @param {object} [options]
 * @param {string} [options.basePath]      prefix the app is served under
 * @param {string} [options.defaultChain]  chain for `/loan/:id`-style links
 * @returns {{ status: 'ok', route: { kind, chain, id, path, chainInfo } }
 *         | { status: 'not-found', reason: string, kind?, chain?, id? }}
 */
export function parseDeepLink(input, { basePath = '', defaultChain } = {}) {
  const path = extractRoutePath(input, { basePath });
  const segments = path.split('/').filter(Boolean).map(decode);
  if (segments.includes(null)) return { status: 'not-found', reason: NOT_FOUND_REASONS.UNKNOWN_ROUTE };

  let chain;
  let kind;
  let id;
  if (segments.length === 3) {
    [chain, kind, id] = segments;
  } else if (segments.length === 2 && defaultChain) {
    chain = defaultChain;
    [kind, id] = segments;
  } else {
    return { status: 'not-found', reason: NOT_FOUND_REASONS.UNKNOWN_ROUTE };
  }

  kind = kind.toLowerCase();
  chain = chain.toLowerCase();
  if (!ROUTE_KINDS[kind]) return { status: 'not-found', reason: NOT_FOUND_REASONS.UNKNOWN_ROUTE };
  if (!CHAINS[chain]) return { status: 'not-found', reason: NOT_FOUND_REASONS.UNKNOWN_CHAIN, kind, chain, id };
  if (!isValidId(kind, chain, id)) return { status: 'not-found', reason: NOT_FOUND_REASONS.INVALID_ID, kind, chain, id };

  const canonical = canonicalId(kind, chain, id);
  return {
    status: 'ok',
    route: Object.freeze({
      kind,
      chain,
      id: canonical,
      path: buildDeepLink({ kind, chain, id: canonical }),
      chainInfo: CHAINS[chain],
    }),
  };
}

/**
 * Build the shareable path for a position or transaction.
 * Throws on an unknown kind/chain or a malformed id, so a bad link is never
 * handed to a user.
 *
 * @param {{ kind: 'loan'|'stake'|'tx', chain: string, id: string }} target
 * @param {{ basePath?: string, hash?: boolean }} [options]  `hash: true` → `#/…`
 */
export function buildDeepLink({ kind, chain, id }, { basePath = '', hash = false } = {}) {
  if (!ROUTE_KINDS[kind]) throw new Error(`Unknown deep-link kind: ${String(kind)}`);
  if (!CHAINS[chain]) throw new Error(`Unsupported chain: ${String(chain)}. Supported: ${Object.keys(CHAINS).join(', ')}.`);
  if (!isValidId(kind, chain, id)) throw new Error(`Invalid ${ROUTE_KINDS[kind].id} for ${chain} ${kind}: ${String(id)}`);
  const route = `/${chain}/${kind}/${encodeURIComponent(canonicalId(kind, chain, id))}`;
  const base = normalizeBase(basePath);
  return hash ? `${base}#${route}` : `${base}${route}`;
}

/** Block-explorer URL for a resolved route (tx page, or the account for positions). */
export function explorerUrlFor(route) {
  const urls = EXPLORERS[route?.chain];
  if (!urls) return null;
  return route.kind === 'tx' ? `${urls.tx}${route.id}` : `${urls.account}${route.id}`;
}

/**
 * Parse a link and load what it points at.
 *
 * `loaders` maps each kind to `async (route) => data | null`. `null` or
 * `undefined` means "nothing there" and resolves as not-found (`missing`).
 * A kind without a loader resolves with `data: null` so the caller can still
 * render the route (e.g. a tx with only an explorer link).
 *
 * @returns {Promise<{ status: 'ok', route, data }
 *                 | { status: 'not-found', reason, ... }
 *                 | { status: 'error', route, error }>}
 */
export async function resolveDeepLink(input, loaders = {}, options = {}) {
  const parsed = parseDeepLink(input, options);
  if (parsed.status !== 'ok') return parsed;
  const { route } = parsed;
  const load = loaders[route.kind];
  if (typeof load !== 'function') return { status: 'ok', route, data: null };
  try {
    const data = await load(route);
    if (data === null || data === undefined) {
      return { status: 'not-found', reason: NOT_FOUND_REASONS.MISSING, kind: route.kind, chain: route.chain, id: route.id, route };
    }
    return { status: 'ok', route, data };
  } catch (error) {
    return { status: 'error', route, error };
  }
}

/** User-facing copy for a not-found result. */
export function notFoundMessage(result) {
  const what = ROUTE_KINDS[result?.kind]?.label.toLowerCase() ?? 'page';
  const chain = CHAINS[result?.chain]?.label;
  switch (result?.reason) {
    case NOT_FOUND_REASONS.UNKNOWN_CHAIN:
      return {
        title: 'Network not supported',
        body: `“${result.chain}” isn’t a network Ndi-Fi supports. Try ${Object.keys(CHAINS).join(', ')}.`,
      };
    case NOT_FOUND_REASONS.INVALID_ID:
      return {
        title: 'This link looks broken',
        body: `The ${ROUTE_KINDS[result.kind].id} in this ${what} link isn’t valid for ${chain}. Check that it was copied in full.`,
      };
    case NOT_FOUND_REASONS.MISSING:
      return {
        title: `${ROUTE_KINDS[result.kind].label} not found`,
        body: `There is no ${what} for this ${ROUTE_KINDS[result.kind].id} on ${chain}. It may have been closed, or the link may point at another network.`,
      };
    default:
      return { title: 'Page not found', body: 'This link doesn’t match a loan, stake or transaction.' };
  }
}
