import './ndi-error-boundary.js';

export default {
  title: 'Feedback/Error boundary',
  component: 'ndi-error-boundary',
  args: { heading: '', message: '' },
  render: ({ heading, message, crashed }) => {
    const boundary = document.createElement('ndi-error-boundary');
    if (heading) boundary.setAttribute('heading', heading);
    if (message) boundary.setAttribute('message', message);

    const content = document.createElement('section');
    const title = document.createElement('h2');
    title.textContent = 'Your positions';
    const crash = document.createElement('button');
    crash.type = 'button';
    crash.textContent = 'Simulate a crash';
    crash.addEventListener('click', () => boundary.guard(() => {
      throw new Error('Simulated render failure');
    }));
    content.append(title, crash);
    boundary.append(content);

    if (crashed) queueMicrotask(() => boundary.guard(() => { throw new Error('Simulated render failure'); }));
    return boundary;
  },
};

export const Healthy = {};
export const Crashed = { args: { crashed: true } };
export const CustomCopy = {
  args: { crashed: true, heading: 'Positions could not load', message: 'We could not read your positions. Try again in a moment.' },
};
