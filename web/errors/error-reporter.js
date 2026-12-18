/**
 * Global error reporting for the Ndi-Fi web app.
 *
 * Errors are forwarded to a reporting endpoint only when one is configured
 * (env-gated), and every payload is sanitized first so wallet addresses,
 * secret keys, seed phrases, tokens and e-mail addresses never leave the
 * browser.
 *
 * ```js
 * import {
 *   createErrorReporter, readReportingConfig, setErrorReporter, installGlobalErrorReporting,
 * } from './errors/error-reporter.js';
 *
 * const reporter = createErrorReporter(readReportingConfig(readPublicEnvironment()));
 * setErrorReporter(reporter);               // reportError() now forwards here
 * installGlobalErrorReporting(window);      // window 'error' + 'unhandledrejection'
 * ```
 *
 * Environment (all optional; reporting is off unless the URL is set)
 *   NEXT_PUBLIC_ERROR_REPORTING_URL      endpoint that receives a JSON POST
 *   NEXT_PUBLIC_ERROR_REPORTING_ENABLED  'false' turns reporting off even with a URL
 *   NEXT_PUBLIC_APP_ENV                  tag sent with every report (e.g. 'testnet')
 */

export const REDACTED = '[REDACTED]';

/** Most reports a single page will send, so a render loop cannot flood the service. */
export const MAX_REPORTS_PER_PAGE = 25;

const MAX_STRING_LENGTH = 2000;
const MAX_DEPTH = 4;

/** Object keys whose values are always dropped, whatever they contain. */
const SENSITIVE_KEY = /pass(word|phrase)?|secret|private|mnemonic|seed|token|api[-_]?key|auth|cookie|session|signature|xdr|email/i;

/**
 * Patterns removed from free text (messages, stack traces, URLs). Order
 * matters: longer, more specific patterns come first.
 */
const SENSITIVE_PATTERNS = [
  // Stellar secret seeds (S…, 56 chars) and public keys / muxed accounts (G…/M…).
  [/\bS[A-Z2-7]{55}\b/g, '[STELLAR_SECRET]'],
  [/\b[GM][A-Z2-7]{55}(?:[A-Z2-7]{13})?\b/g, '[STELLAR_ADDRESS]'],
  // EVM private keys / 32-byte hashes, then addresses.
  [/\b0x[0-9a-fA-F]{64}\b/g, '[HEX_SECRET]'],
  [/\b0x[0-9a-fA-F]{40}\b/g, '[EVM_ADDRESS]'],
  // JWTs and bearer tokens.
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, '[TOKEN]'],
  [/\bBearer\s+[\w.~+/-]+=*/gi, 'Bearer [TOKEN]'],
  // E-mail addresses.
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[EMAIL]'],
  // Query strings and fragments can carry anything: keep only the path.
  [/(https?:\/\/[^\s?#"')]+)[?#][^\s"')]*/g, '$1'],
  // 12/15/18/21/24 lowercase words in a row look like a BIP-39 seed phrase.
  [/\b(?:[a-z]{3,8}\s+){11,23}[a-z]{3,8}\b/g, '[SEED_PHRASE]'],
];

/** Removes secrets and personal data from a string. */
export function sanitizeText(value) {
  let text = String(value ?? '');
  for (const [pattern, replacement] of SENSITIVE_PATTERNS) {
    text = text.replace(pattern, replacement);
  }
  return text.length > MAX_STRING_LENGTH ? `${text.slice(0, MAX_STRING_LENGTH)}…` : text;
}

/**
 * Returns a JSON-safe, sanitized copy of any value: strings are scrubbed,
 * sensitive keys are redacted, depth is bounded and cycles are cut.
 */
export function sanitizeValue(value, depth = 0, seen = new WeakSet()) {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'string') return sanitizeText(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (value instanceof Error) return sanitizeError(value);
  if (typeof value !== 'object') return sanitizeText(value);
  if (seen.has(value)) return '[Circular]';
  if (depth >= MAX_DEPTH) return '[Truncated]';
  seen.add(value);

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1, seen));
  }
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (SENSITIVE_KEY.test(key)) {
      out[key] = REDACTED;
      continue;
    }
    const clean = sanitizeValue(item, depth + 1, seen);
    if (clean !== undefined) out[key] = clean;
  }
  return out;
}

/**
 * Normalizes anything that was thrown (Error, RPC error object, string,
 * rejected value) into a sanitized `{ name, message, stack?, code? }`.
 */
export function sanitizeError(error) {
  if (error instanceof Error) {
    const out = { name: error.name || 'Error', message: sanitizeText(error.message) };
    if (error.stack) out.stack = sanitizeText(error.stack);
    if (error.code !== undefined) out.code = sanitizeValue(error.code);
    if (error.cause !== undefined) out.cause = sanitizeValue(error.cause, 1);
    return out;
  }
  if (error && typeof error === 'object') {
    const message = error.message ?? error.reason ?? error.error?.message ?? 'Non-Error object thrown';
    const out = { name: String(error.name ?? 'Error'), message: sanitizeText(message) };
    if (error.code !== undefined) out.code = sanitizeValue(error.code);
    return out;
  }
  return { name: 'Error', message: sanitizeText(error) };
}

/**
 * Reads the reporting settings from public env vars. Reporting is enabled
 * only when an endpoint is set and NEXT_PUBLIC_ERROR_REPORTING_ENABLED is
 * not 'false'.
 */
export function readReportingConfig(env = {}) {
  const endpoint = env.NEXT_PUBLIC_ERROR_REPORTING_URL?.trim() || '';
  const flag = env.NEXT_PUBLIC_ERROR_REPORTING_ENABLED?.trim().toLowerCase();
  return Object.freeze({
    endpoint,
    enabled: Boolean(endpoint) && flag !== 'false' && flag !== '0',
    environment: env.NEXT_PUBLIC_APP_ENV?.trim() || 'development',
  });
}

function defaultTransport(endpoint, payload) {
  const body = JSON.stringify(payload);
  // sendBeacon survives page unloads; fall back to fetch with keepalive.
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    const blob = new Blob([body], { type: 'application/json' });
    if (navigator.sendBeacon(endpoint, blob)) return Promise.resolve();
  }
  return fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    keepalive: true,
    credentials: 'omit',
  });
}

/**
 * @typedef {object} ErrorReporter
 * @property {boolean} enabled
 * @property {(error: unknown, context?: object) => Promise<object|null>} report
 *   Resolves with the payload that was sent, or null when nothing was sent.
 *   Never rejects.
 */

/**
 * Creates a reporter. With `enabled: false` (or no endpoint) `report()` is a
 * no-op, so call sites never need to check configuration themselves.
 *
 * @param {object} options
 * @param {string} [options.endpoint]
 * @param {boolean} [options.enabled]
 * @param {string} [options.environment]
 * @param {(endpoint: string, payload: object) => Promise<unknown>} [options.transport]
 * @param {() => string} [options.getPath] current page path (query string is never sent)
 * @returns {ErrorReporter}
 */
export function createErrorReporter({
  endpoint = '',
  enabled = Boolean(endpoint),
  environment = 'development',
  transport = defaultTransport,
  getPath = () => (typeof location !== 'undefined' ? location.pathname : ''),
} = {}) {
  const active = Boolean(enabled && endpoint);
  let sent = 0;
  // The same thrown object can reach us twice (a boundary and the global
  // listener both see it): send it once.
  const seenErrors = new WeakSet();

  return Object.freeze({
    enabled: active,
    async report(error, context = {}) {
      if (!active || sent >= MAX_REPORTS_PER_PAGE) return null;
      if (error && typeof error === 'object') {
        if (seenErrors.has(error)) return null;
        seenErrors.add(error);
      }
      sent += 1;
      const payload = {
        error: sanitizeError(error),
        context: sanitizeValue(context),
        environment,
        path: sanitizeText(getPath()),
        timestamp: new Date().toISOString(),
      };
      try {
        await transport(endpoint, payload);
      } catch {
        // Reporting must never break the page it is reporting on.
      }
      return payload;
    },
  });
}

const NOOP_REPORTER = createErrorReporter({ enabled: false });
let currentReporter = NOOP_REPORTER;

/** Sets the reporter that `reportError()` and error boundaries use. */
export function setErrorReporter(reporter) {
  currentReporter = reporter ?? NOOP_REPORTER;
}

/** The reporter `reportError()` uses (a no-op until `setErrorReporter`). */
export function getErrorReporter() {
  return currentReporter;
}

/**
 * The reporting hook: call it from any component, catch block or callback.
 * Forwards to the configured reporter, sanitized, and never throws.
 */
export function reportError(error, context) {
  return currentReporter.report(error, context);
}

/**
 * Forwards uncaught errors and unhandled promise rejections on `target`
 * (normally `window`) to the reporter. Returns a function that removes the
 * listeners.
 */
export function installGlobalErrorReporting(target = globalThis, reporter) {
  const send = (error, context) => (reporter ?? currentReporter).report(error, context);
  const onError = (event) => {
    send(event.error ?? event.message, { source: 'window.onerror', line: event.lineno, column: event.colno });
  };
  const onRejection = (event) => {
    send(event.reason, { source: 'unhandledrejection' });
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}
