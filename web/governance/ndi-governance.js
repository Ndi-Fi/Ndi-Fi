/**
 * <ndi-governance> — read-only governance proposal list with a detail preview.
 *
 * ```html
 * <ndi-governance loading></ndi-governance>
 * <script type="module">
 *   import './web/governance/ndi-governance.js';
 *   const gov = document.querySelector('ndi-governance');
 *   gov.proposals = await fetchProposals(); // [] shows the empty state
 *   gov.removeAttribute('loading');
 * </script>
 * ```
 *
 * States
 *   loading   `loading` attribute → skeleton rows (aria-busy)
 *   empty     no proposals → empty state
 *   list      proposals with status, vote counts and time remaining
 *   detail    `selected="<id>"` → description and full vote breakdown
 *
 * Read-only until the governance contract lands: there are no vote buttons,
 * only a notice (`GOVERNANCE_READ_ONLY` in governance-model.js).
 *
 * Attributes  loading · selected
 * Events      ndi-governance-select  detail: { id }  (id is null on "Back")
 */

import { GOVERNANCE_READ_ONLY, VOTE_CHOICES, formatVotes, prepareProposals } from './governance-model.js';

const CHOICE_LABELS = Object.freeze({ for: 'For', against: 'Against', abstain: 'Abstain' });
const SKELETON_ROWS = 3;

const STYLE = `
:host { display: block; color: var(--ndi-color-text, inherit); }
.notice { margin: 0 0 1rem; padding: 0.75rem 1rem; border-radius: var(--ndi-radius-md, 8px);
  background: var(--ndi-color-surface-muted, #8881); color: var(--ndi-color-text-muted, inherit); }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.75rem; }
.item { display: grid; gap: 0.4rem; width: 100%; text-align: left; font: inherit; color: inherit; cursor: pointer;
  padding: 1rem; border: 1px solid var(--ndi-color-border, #ccd); border-radius: var(--ndi-radius-lg, 12px);
  background: var(--ndi-color-surface, transparent); }
.item:hover { border-color: var(--ndi-color-primary, currentColor); }
.item:focus-visible, button:focus-visible { outline: 2px solid var(--ndi-color-focus-ring, currentColor); outline-offset: 2px; }
.row { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; justify-content: space-between; }
.title { font-weight: 600; margin: 0; }
.meta { font-size: 0.9em; color: var(--ndi-color-text-muted, inherit); }
.badge { display: inline-block; padding: 0.1rem 0.5rem; border-radius: 999px; font-size: 0.8em; font-weight: 600;
  border: 1px solid currentColor; }
.badge[data-tone="info"] { color: var(--ndi-color-info, inherit); }
.badge[data-tone="success"] { color: var(--ndi-color-success, inherit); }
.badge[data-tone="danger"] { color: var(--ndi-color-danger, inherit); }
.badge[data-tone="warning"] { color: var(--ndi-color-warning, inherit); }
.bar { display: flex; height: 6px; border-radius: 3px; overflow: hidden; background: var(--ndi-color-surface-muted, #8883); }
.bar span { display: block; height: 100%; }
.bar .for { background: var(--ndi-color-success, #2a7); }
.bar .against { background: var(--ndi-color-danger, #c33); }
.bar .abstain { background: var(--ndi-color-text-muted, #888); }
.back { font: inherit; background: none; border: 0; padding: 0; color: var(--ndi-color-primary, inherit); cursor: pointer; }
h2 { margin: 0.75rem 0 0.5rem; }
.breakdown { display: grid; gap: 0.75rem; margin: 1rem 0; }
.choice .row { margin-bottom: 0.25rem; }
.empty { text-align: center; padding: 2rem 1rem; border: 1px dashed var(--ndi-color-border, #ccd);
  border-radius: var(--ndi-radius-lg, 12px); }
.empty h2 { margin-top: 0; }
.skeleton { height: 4.5rem; border-radius: var(--ndi-radius-lg, 12px); background: var(--ndi-color-surface-muted, #8882); }
@media (prefers-reduced-motion: no-preference) { .skeleton { animation: pulse 1.4s ease-in-out infinite; } }
@keyframes pulse { 50% { opacity: 0.5; } }
`;

export class NdiGovernance extends HTMLElement {
  static get observedAttributes() {
    return ['loading', 'selected'];
  }

  constructor() {
    super();
    this._raw = [];
    this._built = false;
    /** Clock (ms); override in tests. */
    this.now = () => Date.now();
    this.attachShadow({ mode: 'open' });
  }

  /** Display-ready proposals, sorted (see prepareProposals). */
  get proposals() {
    return prepareProposals(this._raw, this.now());
  }

  set proposals(list) {
    this._raw = Array.isArray(list) ? list : [];
    this.#render();
  }

  /** Open a proposal's detail view (null returns to the list). */
  select(id) {
    const previous = this.getAttribute('selected');
    if (id === null || id === undefined) this.removeAttribute('selected');
    else this.setAttribute('selected', String(id));
    this.#render({ focus: id === null || id === undefined ? 'list' : 'detail', previous });
    this.dispatchEvent(
      new CustomEvent('ndi-governance-select', { bubbles: true, composed: true, detail: { id: id ?? null } }),
    );
  }

  connectedCallback() {
    if (!this._built) this.#build();
    this.#render();
  }

  attributeChangedCallback() {
    if (this._built) this.#render();
  }

  #build() {
    const style = this.#el('style', STYLE);
    this._notice = this.#el('p', '', 'notice');
    this._notice.setAttribute('role', 'note');
    this._body = this.#el('div', undefined, 'body');
    this._body.setAttribute('aria-live', 'polite');
    this.shadowRoot.append(style, this._notice, this._body);
    this._built = true;
  }

  #el(tag, text, cls) {
    const node = this.ownerDocument.createElement(tag);
    if (cls) node.setAttribute('class', cls);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  #render({ focus, previous } = {}) {
    if (!this._built) return;
    this._notice.textContent = GOVERNANCE_READ_ONLY
      ? 'Preview: governance is read-only until the governance contract launches. You can browse proposals but not vote yet.'
      : '';
    if (GOVERNANCE_READ_ONLY) this._notice.removeAttribute('hidden');
    else this._notice.setAttribute('hidden', '');
    this._body.textContent = '';

    if (this.hasAttribute('loading')) {
      this.setAttribute('state', 'loading');
      this._body.setAttribute('aria-busy', 'true');
      const list = this.#el('ul');
      list.setAttribute('aria-label', 'Loading proposals');
      for (let i = 0; i < SKELETON_ROWS; i += 1) {
        const li = this.#el('li', undefined, 'skeleton');
        li.setAttribute('aria-hidden', 'true');
        list.append(li);
      }
      this._body.append(list);
      return;
    }
    this._body.setAttribute('aria-busy', 'false');

    const proposals = this.proposals;
    const selected = this.getAttribute('selected');
    if (selected !== null) {
      this.setAttribute('state', 'detail');
      this.#renderDetail(proposals.find((p) => p.id === selected) ?? null, focus === 'detail');
      return;
    }

    if (!proposals.length) {
      this.setAttribute('state', 'empty');
      const empty = this.#el('section', undefined, 'empty');
      empty.setAttribute('aria-label', 'No proposals');
      empty.append(
        this.#el('h2', 'No proposals yet'),
        this.#el('p', 'Governance proposals will appear here once NDI holders can submit them. Check back after the governance launch.'),
      );
      this._body.append(empty);
      return;
    }

    this.setAttribute('state', 'list');
    const list = this.#el('ul');
    list.setAttribute('aria-label', 'Governance proposals');
    for (const p of proposals) list.append(this.#renderItem(p));
    this._body.append(list);
    if (focus === 'list' && previous) {
      list.querySelector(`[data-id="${CSS_ESCAPE(previous)}"]`)?.focus?.();
    }
  }

  #badge(p) {
    const badge = this.#el('span', p.statusLabel, 'badge');
    badge.setAttribute('data-tone', p.tone);
    return badge;
  }

  #bar(votes) {
    const bar = this.#el('div', undefined, 'bar');
    bar.setAttribute('aria-hidden', 'true');
    for (const c of VOTE_CHOICES) {
      const seg = this.#el('span', undefined, c);
      if (seg.style) seg.style.width = `${votes.percent[c]}%`;
      bar.append(seg);
    }
    return bar;
  }

  #renderItem(p) {
    const li = this.#el('li');
    const button = this.#el('button', undefined, 'item');
    button.setAttribute('type', 'button');
    button.setAttribute('data-id', p.id);

    const top = this.#el('span', undefined, 'row');
    top.append(this.#el('span', p.title, 'title'), this.#badge(p));

    const v = p.votes;
    const summary =
      v.total > 0n
        ? `For ${v.percent.for}% · Against ${v.percent.against}% · ${formatVotes(v.total)} votes`
        : 'No votes yet';
    const bottom = this.#el('span', undefined, 'row meta');
    bottom.append(this.#el('span', summary, 'votes'), this.#el('span', p.timeRemaining, 'time'));

    button.append(top, this.#bar(v), bottom);
    button.setAttribute('aria-label', `${p.title}. ${p.statusLabel}. ${summary}. ${p.timeRemaining}.`);
    button.addEventListener('click', () => this.select(p.id));
    li.append(button);
    return li;
  }

  #renderDetail(p, focus) {
    const article = this.#el('article', undefined, 'detail');
    const back = this.#el('button', '← All proposals', 'back');
    back.setAttribute('type', 'button');
    back.addEventListener('click', () => this.select(null));
    article.append(back);

    if (!p) {
      const h2 = this.#el('h2', 'Proposal not found');
      h2.setAttribute('tabindex', '-1');
      article.append(h2, this.#el('p', 'This proposal doesn’t exist or is no longer listed.'));
      this._body.append(article);
      if (focus) h2.focus?.();
      return;
    }

    const h2 = this.#el('h2', p.title);
    h2.setAttribute('tabindex', '-1');
    const meta = this.#el('p', undefined, 'row meta');
    meta.append(this.#badge(p), this.#el('span', p.timeRemaining, 'time'));
    article.append(h2, meta);
    if (p.proposer) article.append(this.#el('p', `Proposed by ${p.proposer}`, 'meta proposer'));

    const breakdown = this.#el('section', undefined, 'breakdown');
    breakdown.setAttribute('aria-label', 'Vote breakdown');
    for (const c of VOTE_CHOICES) {
      const row = this.#el('div', undefined, 'choice');
      row.setAttribute('data-choice', c);
      const head = this.#el('div', undefined, 'row');
      head.append(
        this.#el('span', CHOICE_LABELS[c]),
        this.#el('span', `${p.votes.percent[c]}% · ${formatVotes(p.votes[c])} votes`, 'meta'),
      );
      const bar = this.#el('div', undefined, 'bar');
      bar.setAttribute('aria-hidden', 'true');
      const fill = this.#el('span', undefined, c);
      if (fill.style) fill.style.width = `${p.votes.percent[c]}%`;
      bar.append(fill);
      row.append(head, bar);
      breakdown.append(row);
    }
    const totals = [`${formatVotes(p.votes.total)} votes in total`];
    if (p.votes.quorum !== null) {
      totals.push(`quorum ${formatVotes(p.votes.quorum)} ${p.votes.quorumReached ? '(reached)' : '(not reached)'}`);
    }
    breakdown.append(this.#el('p', totals.join(' · '), 'meta totals'));
    article.append(breakdown);

    const description = this.#el('section', undefined, 'description');
    description.setAttribute('aria-label', 'Description');
    if (p.paragraphs.length) for (const text of p.paragraphs) description.append(this.#el('p', text));
    else description.append(this.#el('p', 'No description provided.', 'meta'));
    article.append(description);

    if (GOVERNANCE_READ_ONLY && p.open) {
      article.append(this.#el('p', 'Voting will open here once the governance contract is live.', 'notice'));
    }

    this._body.append(article);
    if (focus) h2.focus?.();
  }
}

/** Minimal attribute-selector escape (CSS.escape isn't available everywhere). */
function CSS_ESCAPE(value) {
  return String(value).replace(/["\\]/g, '\\$&');
}

if (typeof HTMLElement === 'function' && typeof customElements !== 'undefined' && !customElements.get('ndi-governance')) {
  customElements.define('ndi-governance', NdiGovernance);
}
