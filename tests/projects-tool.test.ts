import assert from 'node:assert/strict';
import test from 'node:test';
import type { RuntimeContext } from '../src/ports/agent.ts';
import type { Turn } from '../src/runtime/turn.ts';
import { muteTools } from '../src/runtime/tools.ts';
import { indexHeader, indexLine } from '../src/runtime/project-registry.ts';

// Work that may touch one of the owner's projects used to start by reading every project file.
// The tool has to answer from the index alone, and open a project file only when the request
// Only then does it open that one project's file.

const projects = [
  {
    name: 'mute',
    url: 'https://github.com/Ansygroup/mute',
    purpose: 'The assistant runtime.',
    synced: '39c547d4',
  },
  {
    name: 'veyera',
    url: 'https://github.com/Ansygroup/veyera',
    purpose: 'A shop front for prints.',
    synced: 'a1b2c3d4',
  },
  {
    name: 'qahwa',
    url: 'https://github.com/Ansygroup/qahwa',
    purpose: 'A coffee subscription page.',
    synced: 'ffee1122',
  },
];

const indexText = [indexHeader, ...projects.map(indexLine)].join('\n');
const bodies = new Map(
  projects.map((project) => [project.name, `# ${project.name}\n\n${project.purpose}\n`]),
);

function turnFor(index: string | null, opened: string[]): Turn {
  const context = {
    threadId: 'thread',
    turnId: 'turn',
    sessionId: 'session',
    prompt: 'what is the veyera project for',
    workspacePath: '/workspace/thread',
    attachments: [],
    readProjectIndex: async () => index ?? '',
    readProjectFile: async (slug: string) => {
      opened.push(slug);
      return bodies.get(slug) ?? null;
    },
  } as unknown as RuntimeContext;
  return {
    context,
    computer: {} as Turn['computer'],
    execution: {} as Turn['execution'],
    reply: async () => ({ delivered: true, presentation: 'none' as const }),
    pause: async () => true,
    confirm: async (result: unknown) => result,
    visited: () => {},
  } as unknown as Turn;
}

function projectsTool(turn: Turn) {
  const tool = muteTools(turn).find((candidate) => candidate.name === 'projects');
  assert.ok(tool, 'projects is not a tool');
  return tool;
}

test('a question about one project is answered from the index and opens no project file', async () => {
  const opened: string[] = [];
  const tool = projectsTool(turnFor(indexText, opened));
  const result = (await tool.execute({ action: 'search', query: 'veyera' })) as {
    matches: { name: string }[];
  };
  assert.deepEqual(
    result.matches.map((hit) => hit.name),
    ['veyera'],
  );
  assert.deepEqual(opened, [], 'searching the index must not read a project file');
});

test('list returns the index itself, one line per project, and reads no project file', async () => {
  const opened: string[] = [];
  const tool = projectsTool(turnFor(indexText, opened));
  const result = (await tool.execute({ action: 'list' })) as { count: number; index: string };
  assert.equal(result.count, 3);
  assert.match(result.index, /\| veyera \|/);
  assert.deepEqual(opened, []);
});

test('read opens exactly one project file and returns it', async () => {
  const opened: string[] = [];
  const tool = projectsTool(turnFor(indexText, opened));
  const result = (await tool.execute({ action: 'read', project: 'qahwa' })) as {
    project: string;
    body: string;
  };
  assert.equal(result.project, 'qahwa');
  assert.match(result.body, /coffee subscription/);
  assert.deepEqual(opened, ['qahwa']);
});

test('read on a project that is not in the index names the ones that are', async () => {
  const opened: string[] = [];
  const tool = projectsTool(turnFor(indexText, opened));
  await assert.rejects(
    async () => tool.execute({ action: 'read', project: 'nothing-here' }),
    /mute[\s\S]*veyera[\s\S]*qahwa/,
  );
  assert.deepEqual(opened, ['nothing-here'], 'only the name the request asked for is looked up');
});

test('an empty index says there are no projects instead of failing', async () => {
  const tool = projectsTool(turnFor(null, []));
  const result = (await tool.execute({ action: 'list' })) as { count: number; index: string };
  assert.equal(result.count, 0);
  assert.match(result.index, /No projects yet/);
});
