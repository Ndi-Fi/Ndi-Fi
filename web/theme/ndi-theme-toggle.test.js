import assert from 'node:assert/strict';
import test from 'node:test';

import { FakeElement, installDom } from '../test/helpers/dom.js';

const document = installDom();
const { NdiThemeToggle, toggleAccessibleName } = await import('./ndi-theme-toggle.js');
const { THEME_STORAGE_KEY } = await import('./theme.js');

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
}

function mount({ storage = memoryStorage(), root = new FakeElement('html'), systemLight = false } = {}) {
  const toggle = document.createElement('ndi-theme-toggle');
  toggle.storage = storage;
  toggle.root = root;
  toggle.matchMedia = () => ({ matches: systemLight });
  document.body.appendChild(toggle);
  toggle.connectedCallback();
  return { toggle, root, storage, button: toggle.shadowRoot.querySelector('button') };
}

test('registers <ndi-theme-toggle>', () => {
  assert.equal(customElements.get('ndi-theme-toggle'), NdiThemeToggle);
});

test('renders the stored preference with an accessible name', () => {
  const { toggle, button } = mount({ storage: memoryStorage({ [THEME_STORAGE_KEY]: 'dark' }) });
  assert.equal(toggle.getAttribute('preference'), 'dark');
  assert.equal(toggle.getAttribute('theme'), 'dark');
  assert.equal(button.getAttribute('type'), 'button');
  assert.equal(button.getAttribute('aria-label'), 'Theme: Dark. Switch to light.');
});

test('clicking cycles system → dark → light → system and persists each step', () => {
  const { toggle, root, storage, button } = mount({ systemLight: true });
  assert.equal(toggle.getAttribute('preference'), 'system');
  assert.equal(toggle.getAttribute('theme'), 'light');

  button.click();
  assert.equal(storage.getItem(THEME_STORAGE_KEY), 'dark');
  assert.equal(root.getAttribute('data-theme'), 'dark');
  assert.ok(root.classList.contains('dark'));
  assert.equal(toggle.getAttribute('preference'), 'dark');

  button.click();
  assert.equal(storage.getItem(THEME_STORAGE_KEY), 'light');
  assert.ok(root.classList.contains('light') && !root.classList.contains('dark'));

  button.click();
  assert.equal(storage.getItem(THEME_STORAGE_KEY), null);
  assert.equal(root.getAttribute('data-theme'), null);
  assert.ok(root.classList.contains('light'), 'system resolves to the OS theme');
});

test('a new page reads the choice made on the previous one', () => {
  const storage = memoryStorage();
  const first = mount({ storage });
  first.toggle.set('light');
  first.toggle.disconnectedCallback();

  const second = mount({ storage });
  assert.equal(second.toggle.getAttribute('preference'), 'light');
  assert.equal(second.button.getAttribute('aria-label'), 'Theme: Light. Switch to system.');
});

test('toggles sharing a root stay in sync', () => {
  const storage = memoryStorage();
  const root = new FakeElement('html');
  const a = mount({ storage, root });
  const b = mount({ storage, root });
  a.button.click();
  assert.equal(b.toggle.getAttribute('preference'), 'dark');
});

test('toggleAccessibleName describes the current and next state', () => {
  assert.equal(toggleAccessibleName('system'), 'Theme: System. Switch to dark.');
  assert.equal(toggleAccessibleName('bogus'), 'Theme: System. Switch to dark.');
});
