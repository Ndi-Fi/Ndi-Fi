#!/usr/bin/env node
/**
 * Checks every message catalog in messages/ against the English source
 * catalog (messages/en.json) and fails when a key is missing, empty, or a
 * different type. Keys that exist only in a translation are reported as
 * warnings. Run with `npm run i18n:check`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SOURCE_LOCALE = 'en';

/** Flatten nested messages into a map of dotted key -> value. */
export function flatten(messages, prefix = '') {
  const out = new Map();
  for (const [key, value] of Object.entries(messages)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [k, v] of flatten(value, path)) out.set(k, v);
    } else {
      out.set(path, value);
    }
  }
  return out;
}

/**
 * Compare a translation with the source catalog.
 * @returns {{ missing: string[], empty: string[], extra: string[] }}
 */
export function compareCatalogs(source, translation) {
  const src = flatten(source);
  const dst = flatten(translation);
  const missing = [];
  const empty = [];
  for (const [key, value] of src) {
    if (!dst.has(key) || typeof dst.get(key) !== typeof value) missing.push(key);
    else if (typeof value === 'string' && dst.get(key).trim() === '') empty.push(key);
  }
  const extra = [...dst.keys()].filter((key) => !src.has(key));
  return { missing, empty, extra };
}

export function checkDirectory(dir) {
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  const sourceFile = `${SOURCE_LOCALE}.json`;
  if (!files.includes(sourceFile)) {
    return { ok: false, reports: [], error: `Missing source catalog ${join(dir, sourceFile)}` };
  }
  const read = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const source = read(sourceFile);
  const reports = files
    .filter((f) => f !== sourceFile)
    .map((f) => ({ locale: basename(f, '.json'), ...compareCatalogs(source, read(f)) }));
  const ok = reports.every((r) => r.missing.length === 0 && r.empty.length === 0);
  return { ok, reports };
}

function main() {
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'messages');
  const { ok, reports, error } = checkDirectory(dir);
  if (error) {
    console.error(`error: ${error}`);
    process.exit(1);
  }
  for (const { locale, missing, empty, extra } of reports) {
    for (const key of missing) console.error(`error: [${locale}] missing translation: ${key}`);
    for (const key of empty) console.error(`error: [${locale}] empty translation: ${key}`);
    for (const key of extra)
      console.warn(`warning: [${locale}] key not in ${SOURCE_LOCALE}.json: ${key}`);
  }
  if (!ok) {
    console.error(`\nTranslations are incomplete. Add the missing keys to messages/<locale>.json.`);
    process.exit(1);
  }
  console.log(`All ${reports.length} translation(s) match ${SOURCE_LOCALE}.json.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
