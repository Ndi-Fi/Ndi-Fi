import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

import {
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  applyTheme,
  getThemePreference,
  nextPreference,
  resolveTheme,
  setThemePreference,
  watchSystemTheme,
} from './theme.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}

function fakeRoot() {
  const attrs = new Map();
  const events = [];
  const classes = new Set();
  return {
    style: { colorScheme: '' },
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    },
    classes,
    setAttribute: (k, v) => attrs.set(k, v),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    removeAttribute: (k) => attrs.delete(k),
    dispatchEvent: (e) => events.push(e),
    attrs,
    events,
  };
}

const throwingStorage = {
  getItem() { throw new Error('denied'); },
  setItem() { throw new Error('denied'); },
  removeItem() { throw new Error('denied'); },
};

test('getThemePreference reads, validates and survives storage errors', () => {
  assert.equal(getThemePreference(memoryStorage()), 'system');
  assert.equal(getThemePreference(memoryStorage({ [THEME_STORAGE_KEY]: 'dark' })), 'dark');
  assert.equal(getThemePreference(memoryStorage({ [THEME_STORAGE_KEY]: 'neon' })), 'system');
  assert.equal(getThemePreference(throwingStorage), 'system');
  assert.equal(getThemePreference(null), 'system');
});

test('resolveTheme is dark-first and honours the system preference', () => {
  assert.equal(resolveTheme('dark'), 'dark');
  assert.equal(resolveTheme('light'), 'light');
  assert.equal(resolveTheme('system', undefined), 'dark');
  assert.equal(resolveTheme('system', () => ({ matches: true })), 'light');
  assert.equal(resolveTheme('system', () => ({ matches: false })), 'dark');
});

test('applyTheme sets the Tailwind class for the resolved theme, including system', () => {
  const root = fakeRoot();
  assert.equal(applyTheme('system', root, () => ({ matches: true })), 'light');
  assert.ok(root.classes.has('light') && !root.classes.has('dark'));
  assert.equal(root.getAttribute('data-theme'), null, 'system never stamps data-theme');
  applyTheme('system', root, () => ({ matches: false }));
  assert.ok(root.classes.has('dark') && !root.classes.has('light'));
  applyTheme('light', root, () => ({ matches: false }));
  assert.deepEqual([...root.classes], ['light'], 'explicit choice wins over the system');
});

test('the Tailwind config uses the class dark-mode strategy', async () => {
  const { default: config } = await import('../design-tokens/tailwind.config.js');
  assert.equal(config.darkMode, 'class');
});

test('applyTheme stamps or clears data-theme and color-scheme', () => {
  const root = fakeRoot();
  applyTheme('dark', root);
  assert.equal(root.getAttribute('data-theme'), 'dark');
  assert.equal(root.style.colorScheme, 'dark');
  applyTheme('system', root);
  assert.equal(root.getAttribute('data-theme'), null);
  assert.equal(root.style.colorScheme, '');
});

test('setThemePreference persists, applies and emits a change event', () => {
  const root = fakeRoot();
  const storage = memoryStorage();
  const theme = setThemePreference('light', { root, storage, matchMedia: () => ({ matches: false }) });
  assert.equal(theme, 'light');
  assert.equal(storage.getItem(THEME_STORAGE_KEY), 'light');
  assert.equal(root.getAttribute('data-theme'), 'light');
  assert.equal(root.events.at(-1).type, 'ndi-theme-change');
  assert.deepEqual(root.events.at(-1).detail, { preference: 'light', theme: 'light' });

  setThemePreference('system', { root, storage, matchMedia: () => ({ matches: false }) });
  assert.equal(storage.getItem(THEME_STORAGE_KEY), null, 'system clears the stored value');
  assert.equal(root.getAttribute('data-theme'), null);
});

test('setThemePreference still applies when storage throws', () => {
  const root = fakeRoot();
  setThemePreference('dark', { root, storage: throwingStorage });
  assert.equal(root.getAttribute('data-theme'), 'dark');
});

test('nextPreference cycles system → dark → light → system', () => {
  assert.equal(nextPreference('system'), 'dark');
  assert.equal(nextPreference('dark'), 'light');
  assert.equal(nextPreference('light'), 'system');
  assert.equal(nextPreference('garbage'), 'dark');
});

test('every page inlines the exact init script before any styles', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = new URL('../', import.meta.url);
  const pages = readdirSync(dir).filter((f) => f.endsWith('.html'));
  assert.ok(pages.length >= 4, 'expected the web/*.html pages');
  for (const page of pages) {
    const html = readFileSync(new URL(page, dir), 'utf8');
    const at = html.indexOf(`<script>${THEME_INIT_SCRIPT}</script>`);
    assert.ok(at !== -1, `${page}: inline script missing or drifted from THEME_INIT_SCRIPT`);
    for (const marker of ['<link rel="stylesheet"', '<style']) {
      const styleAt = html.indexOf(marker);
      if (styleAt !== -1) assert.ok(at < styleAt, `${page}: the init script must run before ${marker}`);
    }
    assert.ok(html.includes('<meta name="color-scheme" content="dark light" />'), `${page}: color-scheme meta missing`);
  }
});

function runInitScript(storage, { systemLight } = {}) {
  const root = fakeRoot();
  const context = { localStorage: storage, document: { documentElement: root } };
  if (systemLight !== undefined) context.matchMedia = () => ({ matches: systemLight });
  vm.runInNewContext(THEME_INIT_SCRIPT, context);
  return root;
}

test('THEME_INIT_SCRIPT applies a stored theme synchronously', () => {
  const root = runInitScript(memoryStorage({ [THEME_STORAGE_KEY]: 'light' }));
  assert.equal(root.getAttribute('data-theme'), 'light');
  assert.equal(root.style.colorScheme, 'light');
});

test('THEME_INIT_SCRIPT leaves the system default alone and never throws', () => {
  assert.equal(runInitScript(memoryStorage()).getAttribute('data-theme'), null);
  assert.equal(runInitScript(memoryStorage({ [THEME_STORAGE_KEY]: '<x>' })).getAttribute('data-theme'), null);
  assert.equal(runInitScript(throwingStorage).getAttribute('data-theme'), null);
});

test('THEME_INIT_SCRIPT sets the dark/light class from storage or the system', () => {
  assert.ok(runInitScript(memoryStorage({ [THEME_STORAGE_KEY]: 'light' }), { systemLight: false }).classes.has('light'));
  assert.ok(runInitScript(memoryStorage(), { systemLight: true }).classes.has('light'));
  assert.ok(runInitScript(memoryStorage(), { systemLight: false }).classes.has('dark'));
  assert.ok(runInitScript(memoryStorage()).classes.has('dark'), 'no matchMedia: dark-first');
});

test('a theme chosen on one page is applied before paint on the next', () => {
  // Page 1: the user toggles to light. Page 2: a fresh document runs only the
  // inline init script against the same storage, as a navigation would.
  const storage = memoryStorage();
  const system = () => ({ matches: false }); // OS is dark
  const page1 = fakeRoot();
  setThemePreference(nextPreference(nextPreference(getThemePreference(storage))), { root: page1, storage, matchMedia: system });
  assert.equal(getThemePreference(storage), 'light');

  const page2 = runInitScript(storage, { systemLight: false });
  assert.equal(page2.getAttribute('data-theme'), 'light');
  assert.ok(page2.classes.has('light') && !page2.classes.has('dark'));

  // Back to system on page 2; page 3 follows the (dark) OS theme again.
  setThemePreference('system', { root: page2, storage, matchMedia: system });
  const page3 = runInitScript(storage, { systemLight: false });
  assert.equal(page3.getAttribute('data-theme'), null);
  assert.ok(page3.classes.has('dark'));
});

function fakeMedia(initial) {
  const listeners = new Set();
  const query = {
    matches: initial,
    addEventListener: (_t, fn) => listeners.add(fn),
    removeEventListener: (_t, fn) => listeners.delete(fn),
  };
  return {
    matchMedia: () => query,
    flip(value) {
      query.matches = value;
      for (const fn of listeners) fn({ matches: value });
    },
    listeners,
  };
}

function fakeWindow() {
  const listeners = new Set();
  return {
    addEventListener: (_t, fn) => listeners.add(fn),
    removeEventListener: (_t, fn) => listeners.delete(fn),
    fire: (event) => listeners.forEach((fn) => fn(event)),
    listeners,
  };
}

test('watchSystemTheme follows OS changes only while on system', () => {
  const root = fakeRoot();
  const storage = memoryStorage();
  const media = fakeMedia(false);
  const target = fakeWindow();
  const stop = watchSystemTheme({ root, storage, matchMedia: media.matchMedia, target });

  media.flip(true);
  assert.ok(root.classes.has('light'));
  assert.deepEqual(root.events.at(-1).detail, { preference: 'system', theme: 'light' });

  storage.setItem(THEME_STORAGE_KEY, 'dark');
  const before = root.events.length;
  media.flip(false);
  media.flip(true);
  assert.equal(root.events.length, before, 'an explicit choice ignores OS changes');

  stop();
  assert.equal(media.listeners.size, 0);
  assert.equal(target.listeners.size, 0);
});

test('watchSystemTheme applies a choice made in another tab', () => {
  const root = fakeRoot();
  const target = fakeWindow();
  watchSystemTheme({ root, storage: memoryStorage(), matchMedia: () => ({ matches: false }), target });
  target.fire({ key: THEME_STORAGE_KEY, newValue: 'light' });
  assert.equal(root.getAttribute('data-theme'), 'light');
  assert.ok(root.classes.has('light'));
  target.fire({ key: 'unrelated', newValue: 'dark' });
  assert.equal(root.getAttribute('data-theme'), 'light');
  target.fire({ key: THEME_STORAGE_KEY, newValue: null });
  assert.equal(root.getAttribute('data-theme'), null, 'cleared in another tab: back to system');
});
