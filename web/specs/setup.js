import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { setErrorReporter } from '../errors/error-reporter.js';

afterEach(() => {
  document.body.innerHTML = '';
  setErrorReporter(null);
});
