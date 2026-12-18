import { html } from 'lit';
import './ndi-button.js';

export default {
  title: 'Components/Button',
  component: 'ndi-button',
  args: { label: 'Deposit', variant: 'primary', size: 'md', loading: false, disabled: false, fullWidth: false },
  argTypes: {
    variant: { control: 'select', options: ['primary', 'secondary', 'ghost', 'danger'] },
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'] },
  },
  render: ({ label, variant, size, loading, disabled, fullWidth }) => html`
    <ndi-button variant=${variant} size=${size} ?loading=${loading} ?disabled=${disabled} ?full-width=${fullWidth}>
      ${label}
    </ndi-button>
  `,
};

export const Primary = {};
export const Secondary = { args: { variant: 'secondary', label: 'Cancel' } };
export const Ghost = { args: { variant: 'ghost', label: 'Learn more' } };
export const Danger = { args: { variant: 'danger', label: 'Withdraw all' } };
export const Loading = { args: { loading: true, label: 'Depositing…' } };
export const Disabled = { args: { disabled: true } };
export const Sizes = {
  render: () => html`
    <div style="display:flex;gap:1rem;align-items:center">
      <ndi-button size="sm">Small</ndi-button>
      <ndi-button size="md">Medium</ndi-button>
      <ndi-button size="lg">Large</ndi-button>
    </div>
  `,
};
