import './ndi-toast.js';
import '../button/ndi-button.js';

const show = (type, message, title) => (event) => {
  event.target.closest('[data-toast-demo]').querySelector('ndi-toast').toast(message, { type, title });
};

export default {
  title: 'Components/Toast',
  component: 'ndi-toast',
  args: { type: 'success', message: 'Deposit confirmed.', title: 'Vault' },
  argTypes: { type: { control: 'inline-radio', options: ['info', 'success', 'warning', 'error'] } },
  render: ({ type, message, title }) => {
    const demo = document.createElement('div');
    demo.setAttribute('data-toast-demo', '');
    const button = document.createElement('ndi-button');
    button.textContent = 'Show toast';
    button.addEventListener('click', show(type, message, title));
    const toaster = document.createElement('ndi-toast');
    demo.append(button, toaster);
    // Show one straight away (no auto-dismiss) so the story and visual diffs have content.
    queueMicrotask(() => toaster.toast(message, { type, title, duration: 0 }));
    return demo;
  },
};

export const Success = {};
export const Info = { args: { type: 'info', message: 'Rewards are distributed every epoch.', title: 'Staking' } };
export const Warning = { args: { type: 'warning', message: 'Your health factor is below 1.5.', title: 'Risk' } };
export const ErrorToast = { args: { type: 'error', message: 'The transaction was rejected.', title: 'Wallet' } };
