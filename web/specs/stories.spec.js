/**
 * Storybook smoke check: every story renders in jsdom without throwing and
 * passes axe (rules jsdom cannot evaluate, like colour contrast, are left to
 * the Storybook a11y addon in a real browser).
 */
import { describe, expect, it } from 'vitest';
import { render } from 'lit';
import axe from 'axe-core';

const modules = import.meta.glob('../components/**/*.stories.js', { eager: true });

async function settle() {
  await new Promise((r) => setTimeout(r, 0));
  await Promise.resolve();
}

describe.each(Object.entries(modules))('%s', (_file, mod) => {
  const meta = mod.default;
  const stories = Object.entries(mod).filter(([name]) => name !== 'default');

  it.each(stories)('%s renders and passes axe', async (_name, story) => {
    const args = { ...meta.args, ...story.args };
    const renderStory = story.render ?? meta.render;
    const root = document.createElement('div');
    document.body.append(root);

    const output = renderStory(args, { args, globals: {} });
    if (output instanceof Node) root.append(output);
    else render(output, root);
    await settle();

    expect(document.body.innerHTML.length).toBeGreaterThan(0);
    expect(root.childElementCount).toBeGreaterThan(0);

    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
