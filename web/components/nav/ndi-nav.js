/**
 * <ndi-nav> — Responsive, mobile-first navigation bar.
 *
 * Usage:
 *   <ndi-nav logo-href="/" logo-label="Ndi-Fi home">
 *     <a href="/lending" data-nav-item>Lending</a>
 *     <a href="/staking" data-nav-item>Staking</a>
 *     <a href="/stats"   data-nav-item>Stats</a>
 *   </ndi-nav>
 *
 * Attributes
 *   logo-href   — href for the logo/brand link (default "/")
 *   logo-label  — accessible name for the brand link (default "Ndi-Fi")
 *
 * The component:
 *   - Renders a sticky top bar with inline links on desktop (≥ 768 px).
 *   - Shows a hamburger button on mobile that toggles a vertical drawer.
 *   - Closes the drawer when focus leaves the nav (blur) or Escape is pressed.
 *   - Marks the current page link with aria-current="page" based on
 *     window.location.pathname.
 *   - Respects prefers-reduced-motion by skipping the animated ×.
 *   - All interactive elements have a minimum 44 × 44 px touch target.
 *
 * Slots
 *   default — anchor elements (and other inline content) for nav links.
 *             Items with [data-nav-item] are cloned into both the desktop
 *             inline links list and the mobile drawer.
 *
 * Parts
 *   bar     — the sticky header bar
 *   brand   — the logo / brand link
 *   links   — desktop <ul> containing the nav links
 *   drawer  — mobile <ul> drawer
 *   toggle  — mobile hamburger <button>
 */
export class NdiNav extends HTMLElement {
  static get observedAttributes() {
    return ['logo-href', 'logo-label'];
  }

  #shadow = null;
  #toggleBtn = null;
  #drawer = null;
  #mediaQuery = null;
  #onMediaChange = null;
  #onKeyDown = null;
  #onFocusOut = null;

  constructor() {
    super();
    this.#shadow = this.attachShadow({ mode: 'open' });
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  connectedCallback() {
    this.#render();
    this.#wireEvents();
    this.#markCurrentPage();
  }

  disconnectedCallback() {
    this.#teardown();
  }

  attributeChangedCallback() {
    if (this.#shadow.children.length) {
      this.#render();
      this.#wireEvents();
      this.#markCurrentPage();
    }
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  #render() {
    const logoHref = this.getAttribute('logo-href') || '/';
    const logoLabel = this.getAttribute('logo-label') || 'Ndi-Fi';

    // Collect slotted nav items.
    const items = Array.from(this.querySelectorAll('[data-nav-item]'));

    this.#shadow.innerHTML = /* html */ `
      <style>@import url('./ndi-nav.css');</style>
      <nav class="ndi-nav" aria-label="Main navigation">
        <div class="ndi-nav__inner">
          <a class="ndi-nav__brand" href="${logoHref}" aria-label="${logoLabel}">
            <span aria-hidden="true">◈</span>
            <span>${logoLabel}</span>
          </a>

          <ul class="ndi-nav__links" part="links" role="list">
            ${items.map((el) => this.#renderLink(el, false)).join('')}
          </ul>

          <button
            class="ndi-nav__toggle"
            aria-label="Open navigation menu"
            aria-expanded="false"
            aria-controls="ndi-nav-drawer"
            part="toggle"
            type="button"
          >
            <span class="ndi-nav__toggle-icon" aria-hidden="true">
              <span></span><span></span><span></span>
            </span>
          </button>
        </div>

        <ul
          class="ndi-nav__drawer"
          id="ndi-nav-drawer"
          aria-hidden="true"
          part="drawer"
          role="list"
        >
          ${items.map((el) => this.#renderLink(el, true)).join('')}
        </ul>
      </nav>
    `;

    this.#toggleBtn = this.#shadow.querySelector('.ndi-nav__toggle');
    this.#drawer = this.#shadow.querySelector('.ndi-nav__drawer');
  }

  #renderLink(el, forDrawer) {
    const href = el.getAttribute('href') || '#';
    const label = el.textContent.trim();
    const extraClass = el.className ? ` ${el.className}` : '';
    const id = forDrawer ? `ndi-drawer-link-${encodeURIComponent(href)}` : '';
    return /* html */ `
      <li role="presentation">
        <a
          class="ndi-nav__link${extraClass}"
          href="${href}"
          ${id ? `id="${id}"` : ''}
          part="link"
        >${label}</a>
      </li>`;
  }

  // ── Events ─────────────────────────────────────────────────────────────────

  #wireEvents() {
    this.#teardown();

    this.#toggleBtn?.addEventListener('click', () => this.#toggle());

    this.#onKeyDown = (e) => {
      if (e.key === 'Escape') this.#close();
    };
    this.#shadow.addEventListener('keydown', this.#onKeyDown);

    this.#onFocusOut = (e) => {
      // Close if focus moves outside the shadow root.
      if (!e.relatedTarget || !this.#shadow.contains(e.relatedTarget)) {
        this.#close();
      }
    };
    this.#shadow.addEventListener('focusout', this.#onFocusOut);

    // Close the drawer when the viewport expands to desktop width.
    this.#mediaQuery = window.matchMedia('(min-width: 48rem)');
    this.#onMediaChange = (mq) => { if (mq.matches) this.#close(); };
    this.#mediaQuery.addEventListener('change', this.#onMediaChange);
  }

  #teardown() {
    if (this.#onKeyDown) {
      this.#shadow.removeEventListener('keydown', this.#onKeyDown);
      this.#onKeyDown = null;
    }
    if (this.#onFocusOut) {
      this.#shadow.removeEventListener('focusout', this.#onFocusOut);
      this.#onFocusOut = null;
    }
    if (this.#mediaQuery && this.#onMediaChange) {
      this.#mediaQuery.removeEventListener('change', this.#onMediaChange);
      this.#mediaQuery = null;
      this.#onMediaChange = null;
    }
  }

  // ── State ──────────────────────────────────────────────────────────────────

  #toggle() {
    const open = this.#toggleBtn.getAttribute('aria-expanded') === 'true';
    open ? this.#close() : this.#open();
  }

  #open() {
    this.#toggleBtn.setAttribute('aria-expanded', 'true');
    this.#toggleBtn.setAttribute('aria-label', 'Close navigation menu');
    this.#drawer.setAttribute('aria-hidden', 'false');
    // Move focus to first drawer link for keyboard users.
    const first = this.#drawer.querySelector('.ndi-nav__link');
    first?.focus();
  }

  #close() {
    if (this.#toggleBtn.getAttribute('aria-expanded') === 'false') return;
    this.#toggleBtn.setAttribute('aria-expanded', 'false');
    this.#toggleBtn.setAttribute('aria-label', 'Open navigation menu');
    this.#drawer.setAttribute('aria-hidden', 'true');
  }

  // ── Current-page marking ───────────────────────────────────────────────────

  #markCurrentPage() {
    const path = typeof window !== 'undefined' ? window.location.pathname : '';
    this.#shadow.querySelectorAll('.ndi-nav__link').forEach((a) => {
      const href = a.getAttribute('href');
      const isCurrent = href && (path === href || (href !== '/' && path.startsWith(href)));
      if (isCurrent) {
        a.setAttribute('aria-current', 'page');
      } else {
        a.removeAttribute('aria-current');
      }
    });
  }
}

customElements.define('ndi-nav', NdiNav);
