/**
 * <ndi-theme-toggle> — one button that cycles the colour theme
 * system → dark → light → system, persists the choice and keeps every toggle
 * on the page (and in other tabs) in sync.
 *
 * ```html
 * <head>
 *   <meta name="color-scheme" content="dark light" />
 *   <script>/* THEME_INIT_SCRIPT from theme.js, inlined *\/</script>
 *   <link rel="stylesheet" href="/web/design-tokens/tokens.css" />
 * </head>
 * …
 * <ndi-theme-toggle></ndi-theme-toggle>
 * <script type="module" src="/web/theme/ndi-theme-toggle.js"></script>
 * ```
 *
 * The inline init script applies the stored theme before first paint; this
 * element only handles changes after that, so navigating between pages never
 * flashes the wrong theme.
 *
 * Attributes (reflected, read-only for authors)
 *   preference  'system' | 'dark' | 'light' — the stored choice
 *   theme       'dark' | 'light'            — what is actually shown
 *
 * Events
 *   ndi-theme-change  on <html>, detail: { preference, theme } (from theme.js)
 */

import {
  THEME_PREFERENCES,
  getThemePreference,
  nextPreference,
  resolveTheme,
  setThemePreference,
  watchSystemTheme,
} from './theme.js';

/** Visible label and accessible description for each preference. */
export const TOGGLE_LABELS = Object.freeze({
  system: Object.freeze({ text: 'System', icon: '◐' }),
  dark: Object.freeze({ text: 'Dark', icon: '☾' }),
  light: Object.freeze({ text: 'Light', icon: '☀' }),
});

/** Accessible name: says what is active and what activating will do. */
export function toggleAccessibleName(preference) {
  const current = TOGGLE_LABELS[preference] ?? TOGGLE_LABELS.system;
  const next = TOGGLE_LABELS[nextPreference(preference)];
  return `Theme: ${current.text}. Switch to ${next.text.toLowerCase()}.`;
}

const STYLE = `
:host { display: inline-block; }
button {
  display: inline-flex; align-items: center; gap: 0.4em;
  font: inherit; color: var(--ndi-color-text, currentColor);
  background: var(--ndi-color-surface, transparent);
  border: 1px solid var(--ndi-color-border, currentColor);
  border-radius: var(--ndi-radius-md, 8px);
  padding: 0.4em 0.75em; cursor: pointer;
}
button:focus-visible { outline: 2px solid var(--ndi-color-focus-ring, currentColor); outline-offset: 2px; }
.icon { font-size: 1.1em; line-height: 1; }
`;

export class NdiThemeToggle extends HTMLElement {
  constructor() {
    super();
    this._built = false;
    this._stopWatching = null;
    this.attachShadow({ mode: 'open' });
    /** Injected in tests; default to the real browser globals. */
    this.storage = undefined;
    this.matchMedia = undefined;
    this.root = undefined;
  }

  get #root() {
    return this.root ?? this.ownerDocument?.documentElement ?? globalThis.document?.documentElement;
  }

  get #matchMedia() {
    return this.matchMedia ?? (typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia.bind(globalThis) : undefined);
  }

  /** The stored preference. */
  get preference() {
    return getThemePreference(this.storage);
  }

  connectedCallback() {
    if (!this._built) this.#build();
    this.#root?.addEventListener?.('ndi-theme-change', this.#onChange);
    this._stopWatching = watchSystemTheme({ root: this.#root, storage: this.storage, matchMedia: this.#matchMedia });
    this.#render(this.preference);
  }

  disconnectedCallback() {
    this.#root?.removeEventListener?.('ndi-theme-change', this.#onChange);
    this._stopWatching?.();
    this._stopWatching = null;
  }

  /** Move to the next preference (what a click does). */
  toggle() {
    return this.set(nextPreference(this.preference));
  }

  /** Set a specific preference. Returns the resolved theme. */
  set(preference) {
    const theme = setThemePreference(preference, { root: this.#root, storage: this.storage, matchMedia: this.#matchMedia });
    // Roots without event support (or other toggles' events) still re-render.
    this.#render(this.preference);
    return theme;
  }

  #build() {
    const doc = this.ownerDocument;
    const style = doc.createElement('style');
    style.textContent = STYLE;
    this._button = doc.createElement('button');
    this._button.setAttribute('type', 'button');
    this._button.setAttribute('class', 'toggle');
    this._icon = doc.createElement('span');
    this._icon.setAttribute('class', 'icon');
    this._icon.setAttribute('aria-hidden', 'true');
    this._label = doc.createElement('span');
    this._label.setAttribute('class', 'label');
    this._button.append(this._icon, this._label);
    this._button.addEventListener('click', () => this.toggle());
    this.shadowRoot.append(style, this._button);
    this._built = true;
  }

  #render(preference) {
    if (!this._built) return;
    const pref = THEME_PREFERENCES.includes(preference) ? preference : 'system';
    const labels = TOGGLE_LABELS[pref];
    this._icon.textContent = labels.icon;
    this._label.textContent = labels.text;
    this._button.setAttribute('aria-label', toggleAccessibleName(pref));
    this.setAttribute('preference', pref);
    this.setAttribute('theme', resolveTheme(pref, this.#matchMedia));
  }

  #onChange = (event) => {
    this.#render(event?.detail?.preference ?? this.preference);
  };
}

if (typeof HTMLElement === 'function' && typeof customElements !== 'undefined' && !customElements.get('ndi-theme-toggle')) {
  customElements.define('ndi-theme-toggle', NdiThemeToggle);
}
