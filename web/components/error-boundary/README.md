# `<ndi-error-boundary>` and error reporting

Keeps an unexpected client error from blanking the page, and forwards errors
(sanitized) to a reporting service when one is configured.

## App setup

```html
<link rel="stylesheet" href="/components/error-boundary/ndi-error-boundary.css" />

<ndi-error-boundary global>
  <main>…the app…</main>
</ndi-error-boundary>

<script type="module">
  import '/components/error-boundary/ndi-error-boundary.js';
  import { readPublicEnvironment } from '/config/client-config.js';
  import { createErrorReporter, readReportingConfig, setErrorReporter } from '/errors/error-reporter.js';

  setErrorReporter(createErrorReporter(readReportingConfig(readPublicEnvironment())));
</script>
```

`global` makes the boundary catch uncaught errors (including errors thrown by
custom elements while rendering) and unhandled promise rejections. Use it on
the one app-level boundary. Nested boundaries without `global` contain errors
to one widget:

```js
import { raiseComponentError } from '/components/error-boundary/ndi-error-boundary.js';

try { render(); } catch (err) { raiseComponentError(this, err); }  // from inside a component
boundary.guard(() => loadPositions());                              // or wrap the work
```

The recovery panel offers **Try again** (restores the content; set
`boundary.onReset` to re-fetch or re-render first) and **Reload page**.

## Reporting hook

`reportError(error, context)` is the hook for any other code (catch blocks,
callbacks). It forwards to the reporter set with `setErrorReporter` and never
throws. Without configuration it does nothing.

| Variable | Effect |
| --- | --- |
| `NEXT_PUBLIC_ERROR_REPORTING_URL` | Endpoint that receives a JSON `POST`. Reporting is off when empty. |
| `NEXT_PUBLIC_ERROR_REPORTING_ENABLED` | `false` turns reporting off even with a URL. |
| `NEXT_PUBLIC_APP_ENV` | Tag sent with each report, e.g. `testnet`. |

Before anything is sent, Stellar secret seeds and addresses, EVM keys and
addresses, JWT/bearer tokens, e-mail addresses, seed phrases and URL query
strings are replaced with placeholders, and values under keys such as
`password`, `secret`, `privateKey`, `mnemonic`, `token` or `email` are
redacted. A page sends at most 25 reports, and the same error object is sent
once.
