import { html } from 'lit';
import './ndi-modal.js';
import '../button/ndi-button.js';

export default {
  title: 'Components/Modal',
  component: 'ndi-modal',
  args: { open: true, size: 'md', sheet: false },
  argTypes: { size: { control: 'inline-radio', options: ['sm', 'md', 'lg'] } },
  render: ({ open, size, sheet }) => html`
    <ndi-button @click=${(e) => e.target.nextElementSibling.show()}>Open modal</ndi-button>
    <ndi-modal label="Confirm deposit" size=${size} ?open=${open} ?sheet=${sheet}>
      <span slot="header">Confirm deposit</span>
      <p>You are depositing <strong>100 XLM</strong> into the Ndi-Fi vault.</p>
      <div slot="footer" style="display:flex;gap:.5rem;justify-content:flex-end">
        <ndi-button variant="secondary" @click=${(e) => e.target.closest('ndi-modal')?.hide()}>Cancel</ndi-button>
        <ndi-button>Confirm</ndi-button>
      </div>
    </ndi-modal>
  `,
};

export const Open = {};
export const Small = { args: { size: 'sm' } };
export const Large = { args: { size: 'lg' } };
export const BottomSheet = { args: { sheet: true } };
export const Closed = { args: { open: false } };
