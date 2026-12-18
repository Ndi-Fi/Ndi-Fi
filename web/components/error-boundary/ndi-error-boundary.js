/**
 * <ndi-error-boundary> — keeps an unexpected client error from blanking the
 * page. When something inside it fails, its content is hidden and replaced by
 * a recovery panel ("Try again" / "Reload page"), and the error is forwarded,
 * sanitized, to the configured reporter (see errors/error-reporter.js).
 *
 * ```html
 * <!-- App level: also catches uncaught errors and unhandled rejections -->
 * <ndi-error-boundary global>
 *   <main>…the app…</main>
 * </ndi-error-boundary>
 *
 * <!-- Around one widget -->
 * <ndi-error-boundary heading="Positions could not load">
 *   <ndi-data-table …></ndi-data-table>
 * </ndi-error-boundary>
 * ```
 *
 * Ways an error reaches a boundary
 *   - a descendant dispatches `ndi-component-error` (use `raiseComponentError`)
 *   - code run through `boundary.guard(fn)` throws or rejects
 *   - with `global`: any uncaught error / unhandled rejection on the window
 *     (this includes errors thrown by custom elements while they render)
 *
 * Attributes
 *   global    catch window-level errors (use on the one app-level boundary)
 *   heading   title of the recovery panel (default "Something went wrong")
 *   message   body of the recovery panel
 *
 * Properties
 *   error     the error being shown, or null
 *   reporter  optional reporter; defaults to the one set with setErrorReporter
 *   onReset   optional callback run by "Try again" before content is restored
 *
 * Events (bubbling, composed)
 *   ndi-error-boundary-error  detail: { error }   the fallback was shown
 *   ndi-error-boundary-reset  detail: {}          content was restored
 */

import { getErrorReporter } from '../../errors/error-reporter.js';

const DEFAULT_HEADING = 'Something went wrong';
const DEFAULT_MESSAGE =
  'This part of the app hit an unexpected error. Your funds and positions are not affected. ' +
  'Try again, or reload the page if the problem continues.';

/**
 * Lets any component hand an error to its nearest boundary.
 * Returns true when a boundary handled it.
 */
export function raiseComponentError(element, error) {
  const event = new CustomEvent('ndi-component-error', {
    bubbles: true,
    composed: true,
    cancelable: true,
    detail: { error },
  });
  element.dispatchEvent(event);
  return event.defaultPrevented;
}

export class NdiErrorBoundary extends HTMLElement {
  #error = null;
  #fallback = null;
  #hiddenChildren = [];
  #windowListeners = null;

  constructor() {
    super();
    this.reporter = null;
    this.onReset = null;
    this.addEventListener('ndi-component-error', (event) => {
      event.stopPropagation();
      event.preventDefault();
      this.showError(event.detail?.error, { source: 'component' });
    });
  }

  get error() {
    return this.#error;
  }

  connectedCallback() {
    if (this.hasAttribute('global') && !this.#windowListeners) {
      const view = this.ownerDocument.defaultView;
      const onError = (event) => {
        // Resource load failures (img, script) target an element and are not app crashes.
        if (event.target?.nodeType === 1) return;
        this.showError(event.error ?? new Error(event.message || 'Uncaught error'), { source: 'window.onerror' });
      };
      const onRejection = (event) => {
        this.showError(event.reason ?? new Error('Unhandled promise rejection'), { source: 'unhandledrejection' });
      };
      view.addEventListener('error', onError);
      view.addEventListener('unhandledrejection', onRejection);
      this.#windowListeners = { view, onError, onRejection };
    }
  }

  disconnectedCallback() {
    if (this.#windowListeners) {
      const { view, onError, onRejection } = this.#windowListeners;
      view.removeEventListener('error', onError);
      view.removeEventListener('unhandledrejection', onRejection);
      this.#windowListeners = null;
    }
  }

  /**
   * Runs `fn`, sending any synchronous throw or rejected promise to this
   * boundary. Returns fn's result (or undefined when it failed).
   */
  guard(fn) {
    try {
      const result = fn();
      if (result && typeof result.then === 'function') {
        return result.catch((error) => {
          this.showError(error, { source: 'guard' });
          return undefined;
        });
      }
      return result;
    } catch (error) {
      this.showError(error, { source: 'guard' });
      return undefined;
    }
  }

  /** Shows the recovery panel for `error` and reports it. */
  showError(error, context = {}) {
    const reporter = this.reporter ?? getErrorReporter();
    reporter.report(error, { ...context, boundary: this.getAttribute('heading') || this.id || 'app' });

    if (this.#error) return; // already showing the fallback
    this.#error = error ?? new Error('Unknown error');

    this.#hiddenChildren = [];
    for (const child of Array.from(this.children)) {
      if (!child.hidden) {
        child.hidden = true;
        this.#hiddenChildren.push(child);
      }
    }
    this.#fallback = this.#renderFallback();
    this.append(this.#fallback);
    this.setAttribute('data-state', 'error');
    this.#fallback.querySelector('[data-boundary-retry]').focus?.();

    this.dispatchEvent(new CustomEvent('ndi-error-boundary-error', {
      bubbles: true,
      composed: true,
      detail: { error: this.#error },
    }));
  }

  /** Removes the recovery panel and shows the original content again. */
  reset() {
    if (!this.#error) return;
    try {
      this.onReset?.();
    } catch (error) {
      // Resetting failed: keep the fallback up and report the new error.
      (this.reporter ?? getErrorReporter()).report(error, { source: 'reset' });
      return;
    }
    this.#fallback?.remove();
    this.#fallback = null;
    for (const child of this.#hiddenChildren) child.hidden = false;
    this.#hiddenChildren = [];
    this.#error = null;
    this.removeAttribute('data-state');
    this.dispatchEvent(new CustomEvent('ndi-error-boundary-reset', { bubbles: true, composed: true, detail: {} }));
  }

  #renderFallback() {
    const doc = this.ownerDocument;
    const panel = doc.createElement('div');
    panel.className = 'ndi-error-boundary';
    panel.setAttribute('role', 'alert');
    panel.setAttribute('data-boundary-fallback', '');

    const heading = doc.createElement('h2');
    heading.className = 'ndi-error-boundary__title';
    heading.textContent = this.getAttribute('heading') || DEFAULT_HEADING;

    const message = doc.createElement('p');
    message.className = 'ndi-error-boundary__message';
    message.textContent = this.getAttribute('message') || DEFAULT_MESSAGE;

    const actions = doc.createElement('div');
    actions.className = 'ndi-error-boundary__actions';

    const retry = doc.createElement('button');
    retry.type = 'button';
    retry.className = 'ndi-error-boundary__button ndi-error-boundary__button--primary';
    retry.setAttribute('data-boundary-retry', '');
    retry.textContent = 'Try again';
    retry.addEventListener('click', () => this.reset());

    const reload = doc.createElement('button');
    reload.type = 'button';
    reload.className = 'ndi-error-boundary__button';
    reload.setAttribute('data-boundary-reload', '');
    reload.textContent = 'Reload page';
    reload.addEventListener('click', () => this.ownerDocument.defaultView.location.reload());

    actions.append(retry, reload);
    panel.append(heading, message, actions);
    return panel;
  }
}

if (!customElements.get('ndi-error-boundary')) {
  customElements.define('ndi-error-boundary', NdiErrorBoundary);
}
