import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkDirectory, compareCatalogs, flatten } from './check-translations.mjs';

describe('check-translations', () => {
  it('flattens nested catalogs to dotted keys', () => {
    expect([...flatten({ a: { b: 'x', c: { d: 'y' } } }).keys()]).toEqual(['a.b', 'a.c.d']);
  });

  it('reports missing, empty and extra keys', () => {
    const result = compareCatalogs(
      { Home: { title: 'Hi', subtitle: 'There', cta: 'Go' } },
      { Home: { title: 'Salut', subtitle: '  ' }, Old: { key: 'x' } },
    );
    expect(result).toEqual({ missing: ['Home.cta'], empty: ['Home.subtitle'], extra: ['Old.key'] });
  });

  it('treats a namespace replaced by a string as missing', () => {
    expect(compareCatalogs({ A: { b: 'x' } }, { A: 'x' }).missing).toEqual(['A.b']);
  });

  it('fails a directory with an incomplete catalog', () => {
    const dir = mkdtempSync(join(tmpdir(), 'i18n-'));
    writeFileSync(join(dir, 'en.json'), JSON.stringify({ a: 'A', b: 'B' }));
    writeFileSync(join(dir, 'fr.json'), JSON.stringify({ a: 'A' }));
    expect(checkDirectory(dir).ok).toBe(false);
  });

  it('passes the real catalogs', () => {
    const { ok, reports } = checkDirectory(join(__dirname, '..', 'messages'));
    expect(reports.length).toBeGreaterThan(0);
    expect(ok).toBe(true);
  });
});
