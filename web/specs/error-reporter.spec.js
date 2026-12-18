import { describe, expect, it, vi } from 'vitest';
import {
  MAX_REPORTS_PER_PAGE,
  createErrorReporter,
  installGlobalErrorReporting,
  readReportingConfig,
  reportError,
  sanitizeError,
  sanitizeText,
  sanitizeValue,
  setErrorReporter,
} from '../errors/error-reporter.js';

describe('readReportingConfig (env gate)', () => {
  it('is off without an endpoint', () => {
    expect(readReportingConfig({}).enabled).toBe(false);
    expect(readReportingConfig({ NEXT_PUBLIC_ERROR_REPORTING_ENABLED: 'true' }).enabled).toBe(false);
  });

  it('is on with an endpoint unless explicitly disabled', () => {
    const env = { NEXT_PUBLIC_ERROR_REPORTING_URL: ' https://errors.example/ingest ', NEXT_PUBLIC_APP_ENV: 'testnet' };
    expect(readReportingConfig(env)).toEqual({ endpoint: 'https://errors.example/ingest', enabled: true, environment: 'testnet' });
    expect(readReportingConfig({ ...env, NEXT_PUBLIC_ERROR_REPORTING_ENABLED: 'false' }).enabled).toBe(false);
  });
});

describe('sanitizing', () => {
  it.each([
    ['SCZANGBA5YHTNYVVV4C3U252E2B6P6F5T3U6MM63WBSBZATAQI3EBTQ4', '[STELLAR_SECRET]'],
    ['GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H', '[STELLAR_ADDRESS]'],
    ['0x4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318', '[HEX_SECRET]'],
    ['0x52908400098527886E0F7030069857D2E4169EE7', '[EVM_ADDRESS]'],
    ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc123', '[TOKEN]'],
    ['Bearer abc.def-123', 'Bearer [TOKEN]'],
    ['ada@example.com', '[EMAIL]'],
    ['https://rpc.example/v1?apikey=abc#x', 'https://rpc.example/v1'],
    ['abandon ability able about above absent absorb abstract absurd abuse access accident', '[SEED_PHRASE]'],
  ])('scrubs %s', (input, expected) => {
    expect(sanitizeText(`value: ${input}`)).toBe(`value: ${expected}`);
  });

  it('redacts sensitive keys and handles cycles, depth and odd types', () => {
    const value = { user: { email: 'a@b.co', privateKey: 'x', amount: 5n }, fn: () => {}, nested: { a: { b: { c: { d: 1 } } } } };
    value.self = value;
    expect(sanitizeValue(value)).toEqual({
      user: { email: '[REDACTED]', privateKey: '[REDACTED]', amount: '5' },
      nested: { a: { b: { c: '[Truncated]' } } },
      self: '[Circular]',
    });
  });

  it('normalizes anything thrown', () => {
    expect(sanitizeError('plain string')).toEqual({ name: 'Error', message: 'plain string' });
    expect(sanitizeError({ code: 4001, message: 'User rejected' })).toEqual({ name: 'Error', message: 'User rejected', code: 4001 });
    const err = new TypeError('bad', { cause: { token: 'x' } });
    expect(sanitizeError(err)).toMatchObject({ name: 'TypeError', message: 'bad', cause: { token: '[REDACTED]' } });
  });
});

describe('createErrorReporter', () => {
  it('does nothing when disabled', async () => {
    const transport = vi.fn();
    const reporter = createErrorReporter({ enabled: false, endpoint: 'https://x', transport });
    expect(await reporter.report(new Error('x'))).toBeNull();
    expect(transport).not.toHaveBeenCalled();
  });

  it('sends a sanitized payload without the query string', async () => {
    const transport = vi.fn(async () => {});
    const reporter = createErrorReporter({
      endpoint: 'https://errors.example', transport, getPath: () => '/vault?ref=ada@example.com',
    });
    const payload = await reporter.report(new Error('failed for ada@example.com'), { secret: 'x', step: 2 });
    expect(transport).toHaveBeenCalledWith('https://errors.example', payload);
    expect(payload.error.message).toBe('failed for [EMAIL]');
    expect(payload.context).toEqual({ secret: '[REDACTED]', step: 2 });
    expect(payload.path).toBe('/vault?ref=[EMAIL]');
  });

  it('never throws when the transport fails, dedupes and caps reports', async () => {
    const transport = vi.fn(async () => { throw new Error('offline'); });
    const reporter = createErrorReporter({ endpoint: 'https://x', transport });
    const err = new Error('same');
    await expect(reporter.report(err)).resolves.toBeTruthy();
    expect(await reporter.report(err)).toBeNull();
    for (let i = 0; i < MAX_REPORTS_PER_PAGE + 5; i += 1) await reporter.report(`e${i}`);
    expect(transport).toHaveBeenCalledTimes(MAX_REPORTS_PER_PAGE);
  });

  it('uses sendBeacon by default and falls back to fetch', async () => {
    const beacon = vi.fn(() => false);
    vi.stubGlobal('navigator', { sendBeacon: beacon });
    const fetchSpy = vi.fn(async () => ({}));
    vi.stubGlobal('fetch', fetchSpy);
    await createErrorReporter({ endpoint: 'https://x' }).report(new Error('y'));
    expect(beacon).toHaveBeenCalledOnce();
    expect(fetchSpy).toHaveBeenCalledWith('https://x', expect.objectContaining({ method: 'POST', credentials: 'omit' }));
    vi.unstubAllGlobals();
  });
});

describe('global hook', () => {
  it('reportError forwards to the configured reporter', async () => {
    const transport = vi.fn(async () => {});
    expect(await reportError(new Error('before setup'))).toBeNull();
    setErrorReporter(createErrorReporter({ endpoint: 'https://x', transport }));
    await reportError(new Error('after setup'));
    expect(transport).toHaveBeenCalledOnce();
  });

  it('installGlobalErrorReporting listens for errors and rejections', async () => {
    const transport = vi.fn(async () => {});
    const target = new EventTarget();
    const uninstall = installGlobalErrorReporting(target, createErrorReporter({ endpoint: 'https://x', transport }));

    const errorEvent = new Event('error');
    errorEvent.error = new Error('boom');
    target.dispatchEvent(errorEvent);
    const rejection = new Event('unhandledrejection');
    rejection.reason = 'nope';
    target.dispatchEvent(rejection);
    await Promise.resolve();
    expect(transport).toHaveBeenCalledTimes(2);
    expect(transport.mock.calls[1][1].context).toEqual({ source: 'unhandledrejection' });

    uninstall();
    target.dispatchEvent(errorEvent);
    expect(transport).toHaveBeenCalledTimes(2);
  });
});
