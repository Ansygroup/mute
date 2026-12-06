import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Task } from '../src/shared/contracts.ts';
import { TaskChip } from '../src/web/components/task-stack.tsx';

const task = (status: Task['status']) =>
  ({ id: 't1', title: 'Send the invoice', status }) as unknown as Task;

test('task chip: a failed task offers the backup model in one click', () => {
  const html = renderToStaticMarkup(
    createElement(TaskChip, {
      task: task('failed'),
      running: false,
      alternative: 'Groq · Qwen 3.8 27B',
      onUseAlternative: () => {},
    }),
  );
  assert.match(html, /<button[^>]*class="task-chip-use"/);
  assert.match(html, /Use Groq · Qwen 3\.8 27B/);
});

test('task chip: nothing is offered without a backup model', () => {
  const html = renderToStaticMarkup(
    createElement(TaskChip, { task: task('failed'), running: false, onUseAlternative: () => {} }),
  );
  assert.doesNotMatch(html, /task-chip-use/);
});

test('task chip: nothing is offered while the task has not failed', () => {
  const html = renderToStaticMarkup(
    createElement(TaskChip, {
      task: task('working'),
      running: true,
      alternative: 'Groq · Qwen 3.8 27B',
      onUseAlternative: () => {},
    }),
  );
  assert.doesNotMatch(html, /task-chip-use/);
});
