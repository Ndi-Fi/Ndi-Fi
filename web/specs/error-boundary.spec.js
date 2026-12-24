import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/dom';
import userEvent from '@testing-library/user-event';
import { raiseComponentError } from '../components/error-boundary/ndi-error-boundary.js';
import { createErrorReporter, setErrorReporter } from '../errors/error-reporter.js';

const SECRET = 'SCZANGBA5YHTNYVVV4C3U252E2B6P6F5T3U6MM63WBSBZATAQI3EBTQ4';

// A component that always crashes while rendering, to force the boundary.
class ForcedThrow extends HTMLElement {
  connectedCallback() {
    throw new Error(`Render failed for key ${SECRET}`);
  }
}
customElements.define('ndi-forced-throw', ForcedThrow);

function reporterSpy() {
  const transport = vi.fn(async () => {});
  setErrorReporter(createErrorReporter({ endpoint: 'https://errors.example/ingest', environment: 'test', transport }));
  return transport;
}

function mountBoundary(attrs = {}) {
  const boundary = document.createElement('ndi-error-boundary');
  for (const [k, v] of Object.entries(attrs)) boundary.setAttribute(k, v);
  boundary.innerHTML = '<main><h1>Dashboard</h1></main>';
  document.body.append(boundary);
  return boundary;
}

/** jsdom prints "Uncaught" errors from custom elements; keep test output clean. */
function silenceJsdomErrors() {
  const onError = (event) => event.preventDefault();
  window.addEventListener('error', onError);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  return () => window.removeEventListener('error', onError);
}

describe('<ndi-error-boundary global>', () => {
  it('replaces a crashed render with the recovery UI instead of a blank page', async () => {
    const transport = reporterSpy();
    const restore = silenceJsdomErrors();
    const boundary = mountBoundary({ global: '' });
    const onError = vi.fn();
    boundary.addEventListener('ndi-error-boundary-error', onError);

    boundary.querySelector('main').append(document.createElement('ndi-forced-throw'));
    restore();

    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong');
    expect(screen.getByRole('heading', { name: 'Dashboard', hidden: true })).not.toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument();
    expect(boundary).toHaveAttribute('data-state', 'error');
    expect(onError).toHaveBeenCalledOnce();

    await waitFor(() => expect(transport).toHaveBeenCalledOnce());
    const [endpoint, payload] = transport.mock.calls[0];
    expect(endpoint).toBe('https://errors.example/ingest');
    expect(payload.error.message).toBe('Render failed for key [STELLAR_SECRET]');
    expect(JSON.stringify(payload)).not.toContain(SECRET);
    expect(payload.environment).toBe('test');
  });

  it('recovers with "Try again"', async () => {
    const restore = silenceJsdomErrors();
    const boundary = mountBoundary({ global: '' });
    const crash = document.createElement('ndi-forced-throw');
    boundary.querySelector('main').append(crash);
    restore();
    boundary.onReset = vi.fn(() => crash.remove());
    const onReset = vi.fn();
    boundary.addEventListener('ndi-error-boundary-reset', onReset);

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    expect(boundary.onReset).toHaveBeenCalledOnce();
    expect(onReset).toHaveBeenCalledOnce();
    expect(boundary.error).toBeNull();
  });

  it('catches unhandled promise rejections', () => {
    mountBoundary({ global: '' });
    const event = new Event('unhandledrejection');
    event.reason = new Error('rpc timeout');
    window.dispatchEvent(event);
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('stops listening to the window once removed', () => {
    const boundary = mountBoundary({ global: '' });
    boundary.remove();
    const event = new Event('unhandledrejection');
    event.reason = new Error('late');
    window.dispatchEvent(event);
    expect(boundary.error).toBeNull();
  });
});

describe('<ndi-error-boundary> (local)', () => {
  it('handles errors raised by descendants and stops them bubbling', () => {
    const outer = mountBoundary({ global: '' });
    const inner = document.createElement('ndi-error-boundary');
    inner.setAttribute('heading', 'Positions could not load');
    inner.innerHTML = '<div id="widget">Positions</div>';
    outer.querySelector('main').append(inner);

    expect(raiseComponentError(inner.querySelector('#widget'), new Error('bad data'))).toBe(true);

    expect(screen.getByRole('alert')).toHaveTextContent('Positions could not load');
    expect(outer.error).toBeNull();
    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  });

  it('ignores window errors without the global attribute', () => {
    const boundary = mountBoundary();
    const event = new Event('unhandledrejection');
    event.reason = new Error('elsewhere');
    window.dispatchEvent(event);
    expect(boundary.error).toBeNull();
  });

  it('guards sync and async work', async () => {
    const boundary = mountBoundary();
    expect(boundary.guard(() => 42)).toBe(42);
    await boundary.guard(async () => { throw new Error('async boom'); });
    expect(boundary.error).toEqual(new Error('async boom'));

    boundary.reset();
    boundary.guard(() => { throw new Error('sync boom'); });
    expect(boundary.error.message).toBe('sync boom');
  });

  it('keeps the fallback when onReset throws', () => {
    const transport = reporterSpy();
    const boundary = mountBoundary();
    boundary.guard(() => { throw new Error('first'); });
    boundary.onReset = () => { throw new Error('reset failed'); };
    boundary.reset();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('does not report when reporting is not configured', () => {
    const boundary = mountBoundary();
    expect(() => boundary.guard(() => { throw new Error('x'); })).not.toThrow();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});
