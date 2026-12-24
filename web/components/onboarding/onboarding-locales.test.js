import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_HINTS, DEFAULT_STEPS } from './onboarding-model.js';
import {
  LOCALE_TABLES,
  SUPPORTED_LOCALES,
  getTourStrings,
  localizeHint,
  localizeStep,
  resolveLocale,
} from './onboarding-locales.js';

test('supports English, Spanish and French', () => {
  assert.deepEqual([...SUPPORTED_LOCALES].sort(), ['en', 'es', 'fr']);
});

test('resolveLocale maps tags to a supported locale', () => {
  assert.equal(resolveLocale('es-MX'), 'es');
  assert.equal(resolveLocale('FR_ca'), 'fr');
  assert.equal(resolveLocale('de'), 'en');
  assert.equal(resolveLocale(undefined), 'en');
  assert.equal(resolveLocale(''), 'en');
});

test('every locale translates every UI string', () => {
  const keys = Object.keys(LOCALE_TABLES.ui.en).sort();
  for (const locale of SUPPORTED_LOCALES) {
    assert.deepEqual(Object.keys(LOCALE_TABLES.ui[locale]).sort(), keys, locale);
    assert.equal(typeof LOCALE_TABLES.ui[locale].progress(1, 2), 'string');
  }
});

test('every locale translates every step and hint, with matching risk points', () => {
  for (const locale of SUPPORTED_LOCALES) {
    const t = getTourStrings(locale);
    for (const step of DEFAULT_STEPS) {
      const copy = t.steps[step.id];
      assert.ok(copy?.title && copy?.body, `${locale}: step ${step.id}`);
      assert.equal(copy.points?.length ?? 0, step.points?.length ?? 0, `${locale}: ${step.id} points`);
    }
    for (const id of Object.keys(DEFAULT_HINTS)) {
      assert.ok(t.hints[id]?.title && t.hints[id]?.body, `${locale}: hint ${id}`);
    }
    assert.deepEqual(Object.keys(t.steps).sort(), DEFAULT_STEPS.map((s) => s.id).sort(), `${locale}: no stray steps`);
  }
});

test('translations differ from English (no copy-paste placeholders)', () => {
  const en = getTourStrings('en');
  for (const locale of SUPPORTED_LOCALES.filter((l) => l !== 'en')) {
    const t = getTourStrings(locale);
    for (const step of DEFAULT_STEPS) assert.notEqual(t.steps[step.id].body, en.steps[step.id].body, `${locale}: ${step.id}`);
  }
});

test('localizeStep keeps behaviour fields and falls back per field', () => {
  const risk = DEFAULT_STEPS.find((s) => s.id === 'borrow-risk');
  const es = localizeStep(risk, 'es');
  assert.equal(es.title, 'Pedir prestado tiene riesgos');
  assert.equal(es.requiresAcknowledgement, true);
  assert.equal(es.target, risk.target);
  const custom = localizeStep({ id: 'custom', title: 'Mine', body: 'Body' }, 'fr');
  assert.equal(custom.title, 'Mine');
  assert.equal(localizeStep(null, 'fr'), null);
  assert.equal(localizeHint({ id: 'deposit-shares', title: 'x', body: 'y' }, 'fr').title, 'À propos des parts du vault');
});
