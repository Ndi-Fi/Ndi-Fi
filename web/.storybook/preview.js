// Design tokens (the same CSS variables the Tailwind preset maps to) and the
// light-DOM component styles, so stories look like the app.
import '../design-tokens/tokens.css';
import '../components/error-boundary/ndi-error-boundary.css';
import '../components/forms/ndi-amount-form.css';
import '../components/wallet-button/ndi-wallet-button.css';

/** @type { import('@storybook/web-components-vite').Preview } */
const preview = {
  globalTypes: {
    theme: {
      description: 'Colour theme',
      toolbar: {
        title: 'Theme',
        icon: 'mirror',
        items: [
          { value: 'light', title: 'Light' },
          { value: 'dark', title: 'Dark' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: 'light' },
  decorators: [
    (story, context) => {
      document.documentElement.setAttribute('data-theme', context.globals.theme ?? 'light');
      document.body.style.background = 'var(--ndi-color-background)';
      document.body.style.color = 'var(--ndi-color-foreground)';
      return story();
    },
  ],
  parameters: {
    layout: 'padded',
    controls: { matchers: { color: /(background|color)$/i } },
    // Fail the a11y panel (and the test run) on any axe violation.
    a11y: { test: 'error' },
  },
  tags: ['autodocs'],
};

export default preview;
