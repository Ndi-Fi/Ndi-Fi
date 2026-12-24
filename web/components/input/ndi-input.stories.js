import { html } from 'lit';
import './ndi-input.js';

export default {
  title: 'Components/Input',
  component: 'ndi-input',
  args: {
    label: 'Amount', type: 'number', placeholder: '0.00', suffix: 'XLM', helper: 'Enter the amount to deposit',
    error: '', showMax: true, disabled: false,
  },
  render: ({ label, type, placeholder, suffix, helper, error, showMax, disabled }) => html`
    <ndi-input
      label=${label} type=${type} placeholder=${placeholder} suffix=${suffix} helper=${helper}
      error=${error} max-decimals="7" ?show-max=${showMax} ?disabled=${disabled}
    ></ndi-input>
  `,
};

export const Default = {};
export const WithError = { args: { error: 'Amount exceeds your balance.' } };
export const Disabled = { args: { disabled: true } };
export const PlainText = { args: { label: 'Recipient', type: 'text', placeholder: 'G…', suffix: '', helper: '', showMax: false } };
