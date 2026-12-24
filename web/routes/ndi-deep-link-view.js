/**
 * <ndi-deep-link-view> — renders the loan, stake or transaction a deep link
 * points at, straight from the URL.
 *
 * ```html
 * <ndi-deep-link-view default-chain="ethereum"></ndi-deep-link-view>
 * <script type="module">
 *   import './web/routes/ndi-deep-link-view.js';
 *   const view = document.querySelector('ndi-deep-link-view');
 *   view.loaders = {
 *     loan: async ({ chain, id }) => readLoan(chain, id),   // null → not found
 *     stake: async ({ chain, id }) => readStake(chain, id),
 *     tx: async ({ chain, id }) => readTx(chain, id),
 *   };
 * </script>
 * ```
 *
 * It re-resolves on `popstate` and `hashchange`, so in-app navigation and the
 * back button keep the panel in step with the address bar.
 *
 * Attributes
 *   base-path      prefix the app is served under (e.g. `/app`)
 *   default-chain  chain used for `/loan/:id`-style links without a chain
 *   path           resolve this path instead of the current location
 *   state          reflected: loading | ok | not-found | error
 *
 * Events
 *   ndi-deep-link-resolve  detail: the resolveDeepLink() result
 */

import { CHAINS, ROUTE_KINDS, explorerUrlFor, notFoundMessage, resolveDeepLink } from './deep-links.js';

/** Fields shown for each kind, in order. Missing values are skipped. */
export const DETAIL_FIELDS = Object.freeze({
  loan: Object.freeze([
    ['status', 'Status'],
    ['principal', 'Borrowed'],
    ['debt', 'Outstanding debt'],
    ['collateral', 'Collateral'],
    ['healthFactor', 'Health factor'],
    ['interestRate', 'Interest rate'],
    ['openedAt', 'Opened'],
  ]),
  stake: Object.freeze([
    ['status', 'Status'],
    ['amount', 'Staked'],
    ['pendingRewards', 'Pending rewards'],
    ['cooldownEndsAt', 'Cooldown ends'],
    ['stakedAt', 'Staked since'],
  ]),
  tx: Object.freeze([
    ['status', 'Status'],
    ['method', 'Action'],
    ['from', 'From'],
    ['to', 'To'],
    ['value', 'Amount'],
    ['block', 'Block / ledger'],
    ['timestamp', 'Time'],
  ]),
});

const STYLE = `
:host { display: block; }
.panel { border: 1px solid var(--ndi-color-border, #ccd); border-radius: var(--ndi-radius-lg, 12px);
  background: var(--ndi-color-surface, transparent); padding: 1.25rem; }
.eyebrow { margin: 0; font-size: 0.85em; color: var(--ndi-color-text-muted, inherit); }
h2 { margin: 0.25rem 0 1rem; font-size: 1.25rem; overflow-wrap: anywhere; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 0.5rem 1rem; margin: 0 0 1rem; }
dt { color: var(--ndi-color-text-muted, inherit); }
dd { margin: 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
a { color: var(--ndi-color-primary, inherit); }
.skeleton { height: 1em; border-radius: 4px; background: var(--ndi-color-surface-muted, #8883); margin: 0.6rem 0; }
.skeleton:nth-child(2) { width: 70%; } .skeleton:nth-child(3) { width: 50%; }
@media (prefers-reduced-motion: no-preference) { .skeleton { animation: pulse 1.4s ease-in-out infinite; } }
@keyframes pulse { 50% { opacity: 0.5; } }
`;

let uid = 0;

export class NdiDeepLinkView extends HTMLElement {
  static get observedAttributes() {
    return ['path', 'base-path', 'default-chain'];
  }

  constructor() {
    super();
    this._loaders = {};
    this._built = false;
    this._request = 0;
    /** Location-like object to read (tests); defaults to `globalThis.location`. */
    this.location = undefined;
    this.attachShadow({ mode: 'open' });
  }

  get loaders() {
    return this._loaders;
  }

  set loaders(value) {
    this._loaders = value ?? {};
    if (this.isConnected || this._built) this.refresh();
  }

  connectedCallback() {
    if (!this._built) this.#build();
    const win = this.ownerDocument?.defaultView ?? globalThis.window;
    win?.addEventListener?.('popstate', this.#onNavigate);
    win?.addEventListener?.('hashchange', this.#onNavigate);
    this.refresh();
  }

  disconnectedCallback() {
    const win = this.ownerDocument?.defaultView ?? globalThis.window;
    win?.removeEventListener?.('popstate', this.#onNavigate);
    win?.removeEventListener?.('hashchange', this.#onNavigate);
  }

  attributeChangedCallback() {
    if (this._built) this.refresh();
  }

  /** Resolve the current link and render it. Resolves with the result. */
  async refresh() {
    if (!this._built) this.#build();
    const request = ++this._request;
    const input = this.getAttribute('path') ?? this.location ?? globalThis.location ?? '/';
    this.#renderLoading();
    const result = await resolveDeepLink(input, this._loaders, {
      basePath: this.getAttribute('base-path') ?? '',
      defaultChain: this.getAttribute('default-chain') || undefined,
    });
    if (request !== this._request) return result; // a newer navigation won
    if (result.status === 'ok') this.#renderDetail(result);
    else if (result.status === 'error') this.#renderError(result);
    else this.#renderNotFound(result);
    this.dispatchEvent(new CustomEvent('ndi-deep-link-resolve', { bubbles: true, composed: true, detail: result }));
    return result;
  }

  #build() {
    const doc = this.ownerDocument;
    const style = doc.createElement('style');
    style.textContent = STYLE;
    this._panel = doc.createElement('section');
    this._panel.setAttribute('class', 'panel');
    this._panel.setAttribute('aria-live', 'polite');
    this.shadowRoot.append(style, this._panel);
    this._built = true;
  }

  #reset(state) {
    this.setAttribute('state', state);
    this._panel.textContent = '';
    this._panel.setAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
  }

  #el(tag, text, cls) {
    const node = this.ownerDocument.createElement(tag);
    if (cls) node.setAttribute('class', cls);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  #heading(text) {
    const id = `ndi-deep-link-${++uid}`;
    const h2 = this.#el('h2', text);
    h2.setAttribute('id', id);
    this._panel.setAttribute('aria-labelledby', id);
    return h2;
  }

  #renderLoading() {
    this.#reset('loading');
    this._panel.removeAttribute('aria-labelledby');
    this._panel.setAttribute('aria-label', 'Loading');
    for (let i = 0; i < 3; i += 1) {
      const bar = this.#el('div', undefined, 'skeleton');
      bar.setAttribute('aria-hidden', 'true');
      this._panel.append(bar);
    }
  }

  #renderDetail({ route, data }) {
    this.#reset('ok');
    this._panel.removeAttribute('aria-label');
    const kind = ROUTE_KINDS[route.kind];
    this._panel.append(
      this.#el('p', `${kind.label} · ${CHAINS[route.chain].label}`, 'eyebrow'),
      this.#heading(route.id),
    );

    const list = this.#el('dl');
    for (const [key, label] of DETAIL_FIELDS[route.kind]) {
      const value = data?.[key];
      if (value === undefined || value === null || value === '') continue;
      list.append(this.#el('dt', label), this.#el('dd', String(value)));
    }
    if (list.children.length) this._panel.append(list);

    const href = explorerUrlFor(route);
    if (href) {
      const link = this.#el('a', 'View on block explorer');
      link.setAttribute('href', href);
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener noreferrer');
      this._panel.append(link);
    }
  }

  #renderNotFound(result) {
    this.#reset('not-found');
    this._panel.removeAttribute('aria-label');
    const { title, body } = notFoundMessage(result);
    const home = this.#el('a', 'Go to the dashboard');
    home.setAttribute('href', `${this.getAttribute('base-path') ?? ''}/`);
    this._panel.append(this.#heading(title), this.#el('p', body), home);
  }

  #renderError(result) {
    this.#reset('error');
    this._panel.removeAttribute('aria-label');
    const retry = this.#el('button', 'Try again');
    retry.setAttribute('type', 'button');
    retry.addEventListener('click', () => this.refresh());
    this._panel.append(
      this.#heading('Couldn’t load this link'),
      this.#el('p', `We couldn’t reach ${CHAINS[result.route.chain].label} just now. Check your connection and try again.`),
      retry,
    );
  }

  #onNavigate = () => {
    this.refresh();
  };
}

if (typeof HTMLElement === 'function' && typeof customElements !== 'undefined' && !customElements.get('ndi-deep-link-view')) {
  customElements.define('ndi-deep-link-view', NdiDeepLinkView);
}
