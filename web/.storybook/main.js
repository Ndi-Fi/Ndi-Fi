/** Storybook for the shared Ndi-Fi UI components (web components + Vite). */
const config = {
  framework: { name: '@storybook/web-components-vite', options: {} },
  stories: ['../components/**/*.stories.js'],
  addons: ['@storybook/addon-a11y'],
  core: { disableTelemetry: true },
  docs: { defaultName: 'Docs' },
};

export default config;
