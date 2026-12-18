import { html } from 'lit';
import './ndi-card.js';

export default {
  title: 'Components/Card',
  component: 'ndi-card',
  args: { loading: false, error: '', compact: false },
  render: ({ loading, error, compact }) => html`
    <ndi-card label="Staking panel" ?loading=${loading} error=${error || undefined} ?compact=${compact} style="max-width:24rem">
      <h2 slot="header" style="margin:0">Staking overview</h2>
      <p>Your staked balance: <strong>1,200 NDI</strong></p>
      <p>Current APY: 8.4%</p>
      <button slot="footer" type="button">Stake more</button>
    </ndi-card>
  `,
};

export const Default = {};
export const Compact = { args: { compact: true } };
export const Loading = { args: { loading: true } };
export const WithError = { args: { error: 'Could not load your staking position.' } };
