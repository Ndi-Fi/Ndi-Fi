/**
 * Theme preference handling for Ndi-Fi — dark-first, light-compatible, and
 * free of a flash of the wrong theme.
 *
 * Preferences:
 *   'system' (default) — follow `prefers-color-scheme`; no `data-theme` set,
 *                        so `tokens.css` picks the palette via media query.
 *   'dark' / 'light'   — explicit choice, stored and stamped as
 *                        `<html data-theme="…">`.
 *
 * Whatever the preference, the *resolved* theme is also mirrored as a
 * `dark` or `light` class on `<html>`. That is what Tailwind's `class` dark
 * mode strategy keys `dark:` variants on (see
 * `design-tokens/tailwind.config.js`), so `dark:` utilities follow the system
 * theme too, not only an explicit choice.
 *
 * Call `watchSystemTheme()` once per page to keep the class in step with OS
 * theme changes and with a choice made in another tab.
 *
 * ## Avoiding the flash
 *
 * The stored choice must be applied before the first paint. Inline
 * `THEME_INIT_SCRIPT` in `<head>`, *before* any stylesheet:
 *
 * ```html
 * <meta name="color-scheme" content="dark light" />
 * <script>/* paste THEME_INIT_SCRIPT here (or render it server-side) *\/</script>
 * <link rel="stylesheet" href="/web/design-tokens/tokens.css" />
 * ```
 *
 * A deferred or module script runs after first paint and is too late — the
 * page would render in the system theme, then switch.
 */

export const THEME_STORAGE_KEY = 'ndi-theme';
export const THEME_PREFERENCES = Object.freeze(['system', 'dark', 'light']);
/** Classes stamped on `<html>` for the resolved theme (Tailwind `class` strategy). */
export const THEME_CLASSES = Object.freeze({ dark: 'dark', light: 'light' });
const LIGHT_QUERY = '(prefers-color-scheme: light)';

/**
 * Self-contained, dependency-free snippet to inline in `<head>`. It mirrors
 * `applyTheme()` but cannot import anything, so keep the two in sync
 * (`theme.test.js` executes this string to check it).
 */
export const THEME_INIT_SCRIPT = `(function(){try{var d=document.documentElement,t=null,r;try{t=localStorage.getItem('${THEME_STORAGE_KEY}');}catch(e){}if(t==='dark'||t==='light'){d.setAttribute('data-theme',t);d.style.colorScheme=t;r=t;}else{try{r=matchMedia('${LIGHT_QUERY}').matches?'light':'dark';}catch(e){r='dark';}}if(d.classList){d.classList.remove(r==='dark'?'light':'dark');d.classList.add(r);}}catch(e){}})();`;

function safeStorage(storage) {
  if (storage !== undefined) return storage;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // access can throw in private windows / sandboxed frames
  }
}

/** Normalise any value to a known preference. */
export function normalizePreference(value) {
  return THEME_PREFERENCES.includes(value) ? value : 'system';
}

/** Read the stored preference (falls back to 'system'). */
export function getThemePreference(storage) {
  const store = safeStorage(storage);
  try {
    return normalizePreference(store?.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

/**
 * Resolve a preference to the palette actually shown.
 * @param {string} preference
 * @param {(query: string) => { matches: boolean }} [matchMedia]
 * @returns {'dark'|'light'}
 */
export function resolveTheme(preference, matchMedia = globalThis.matchMedia?.bind(globalThis)) {
  const pref = normalizePreference(preference);
  if (pref !== 'system') return pref;
  // Dark-first: when the system preference is unknown, default to dark.
  if (typeof matchMedia !== 'function') return 'dark';
  try {
    return matchMedia(LIGHT_QUERY).matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function defaultMatchMedia() {
  return typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia.bind(globalThis) : undefined;
}

/**
 * Stamp a preference onto the root element without storing it: `data-theme`
 * and `color-scheme` for an explicit choice, plus the resolved `dark`/`light`
 * class in every case. Returns the resolved theme.
 */
export function applyTheme(preference, root = globalThis.document?.documentElement, matchMedia = defaultMatchMedia()) {
  const pref = normalizePreference(preference);
  const theme = resolveTheme(pref, matchMedia);
  if (!root) return theme;
  if (pref === 'system') {
    root.removeAttribute('data-theme');
    if (root.style) root.style.colorScheme = '';
  } else {
    root.setAttribute('data-theme', pref);
    if (root.style) root.style.colorScheme = pref;
  }
  if (root.classList) {
    root.classList.remove(theme === 'dark' ? THEME_CLASSES.light : THEME_CLASSES.dark);
    root.classList.add(THEME_CLASSES[theme]);
  }
  return theme;
}

/**
 * Persist and apply a preference, then announce it with an
 * `ndi-theme-change` event on the root (detail: `{ preference, theme }`).
 */
export function setThemePreference(preference, { root = globalThis.document?.documentElement, storage, matchMedia = defaultMatchMedia() } = {}) {
  const pref = normalizePreference(preference);
  const store = safeStorage(storage);
  try {
    if (pref === 'system') store?.removeItem(THEME_STORAGE_KEY);
    else store?.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    // Storage unavailable: the choice still applies for this page view.
  }
  const theme = applyTheme(pref, root, matchMedia);
  if (root && typeof root.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    root.dispatchEvent(new CustomEvent('ndi-theme-change', { detail: { preference: pref, theme } }));
  }
  return theme;
}

/** Cycle system → dark → light → system (for a single toggle button). */
export function nextPreference(current) {
  const index = THEME_PREFERENCES.indexOf(normalizePreference(current));
  return THEME_PREFERENCES[(index + 1) % THEME_PREFERENCES.length];
}

/**
 * Keep the page in step after load:
 *   - when the preference is 'system' and the OS theme changes, re-apply;
 *   - when another tab stores a new choice, apply it here too.
 * Each change is announced with `ndi-theme-change`, so toggles stay in sync.
 *
 * @returns {() => void} stop watching
 */
export function watchSystemTheme({
  root = globalThis.document?.documentElement,
  storage,
  matchMedia = defaultMatchMedia(),
  target = globalThis.window ?? globalThis,
} = {}) {
  const announce = (preference) => {
    const theme = applyTheme(preference, root, matchMedia);
    if (root && typeof root.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      root.dispatchEvent(new CustomEvent('ndi-theme-change', { detail: { preference, theme } }));
    }
  };

  const onSystemChange = () => {
    if (getThemePreference(storage) === 'system') announce('system');
  };
  const onStorage = (event) => {
    if (event?.key !== THEME_STORAGE_KEY && event?.key !== null) return; // null = storage cleared
    announce(normalizePreference(event.newValue));
  };

  let query = null;
  try {
    query = typeof matchMedia === 'function' ? matchMedia(LIGHT_QUERY) : null;
  } catch {
    query = null;
  }
  if (query?.addEventListener) query.addEventListener('change', onSystemChange);
  else query?.addListener?.(onSystemChange); // Safari < 14
  target?.addEventListener?.('storage', onStorage);

  return () => {
    if (query?.removeEventListener) query.removeEventListener('change', onSystemChange);
    else query?.removeListener?.(onSystemChange);
    target?.removeEventListener?.('storage', onStorage);
  };
}
