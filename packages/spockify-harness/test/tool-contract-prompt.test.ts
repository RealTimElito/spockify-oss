import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModelTransport } from '@spockify/ide-client';
import { ToolRegistry, runHarness, registerHarnessTools } from '../src/index';
import { attachSkillBody, formatActivatedSkill } from '../src/skills';
import type { AgentMode, HarnessSession } from '../src/types';

const cwd = process.cwd();
const forbidden = /\b(?:glob|shell|bash|run_tests|apply_patch|git_reset|read_diagnostics)\b/;
function limited() {
  const registry = new ToolRegistry();
  for (const name of ['read_file', 'write_file', 'edit_file']) registry.register({
    name, description: `Fixture ${name}`, mutates: name !== 'read_file',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  }, async () => ({ ok: true, content: 'retained fixture' }));
  return registry;
}
async function capture(registry: ToolRegistry, extra: {
  mode?: AgentMode; native?: boolean; visibleTools?: () => string[] | undefined;
  responses?: any[]; systemPrompt?: string; skills?: string[]; user?: string;
  defaultContinuation?: boolean; proseNudge?: string;
} = {}) {
  const requests: any[] = [];
  const transport = {
    nativeToolCalls: extra.native,
    async *streamChatCompletions(request: any) {
      requests.push(structuredClone(request));
      yield extra.responses?.[requests.length - 1] ?? { content: 'Fixture answer.', done: true };
    },
  } as unknown as ModelTransport;
  const session: HarnessSession = { messages: [{ role: 'user', content: extra.user || 'Inspect the supplied task and state its result.' }],
    tick: 0, readSet: [], toolLog: [], todos: [], cwd, model: 'fixture-local', skillBodies: extra.skills };
  for await (const _ of runHarness({ transport, registry, session,
    policy: { mode: extra.mode || 'agent', yolo: true, maxTurns: extra.responses?.length || 1, codingSpawn: false, repoRepairNudges: false },
    continueOnProse: extra.defaultContinuation ? undefined : false, proseNudge: extra.proseNudge, visibleTools: extra.visibleTools,
    systemPrompt: extra.systemPrompt, agentsMd: extra.systemPrompt ? 'MEMORY_FIXTURE' : undefined })) { /* actual request boundary */ }
  return requests;
}
const prompt = (request: any): string => request.messages.find((m: any) => m.role === 'system').content;
const schemaNames = (request: any): string[] => (request.tools || []).map((tool: any) => tool.function.name);
const promptNames = (request: any): string[] => {
  const text = /^Tools: (.*)\.$/m.exec(prompt(request))![1];
  return text === 'none' ? [] : text.split(', ');
};

test('limited worker prompt names only its exact emitted schemas and avoids unavailable workflow tools', async () => {
  const [request] = await capture(limited());
  assert.deepEqual(schemaNames(request), ['read_file', 'write_file', 'edit_file']);
  assert.deepEqual(promptNames(request), schemaNames(request));
  assert.doesNotMatch(prompt(request), forbidden);
  assert.match(prompt(request), /Mode: BUILD\/AGENT/);
  assert.equal(request.tool_choice, 'auto');
});

test('no-tool analytical turn offers no schemas, execution instructions or fallback tool example', async () => {
  const [request] = await capture(new ToolRegistry());
  assert.deepEqual(promptNames(request), []);
  assert.equal(request.tools, undefined); assert.equal(request.tool_choice, undefined);
  assert.match(prompt(request), /Mode: ANALYSIS \(no tools\)/);
  assert.match(prompt(request), /Answer from the supplied information/);
  assert.doesNotMatch(prompt(request), forbidden);
  assert.doesNotMatch(prompt(request), /Prefer executing|fenced block/);
});

test('read-only mode applies registry filtering before generating the tool contract', async () => {
  const registry = new ToolRegistry(); registerHarnessTools(registry);
  const [request] = await capture(registry, { mode: 'plan' });
  const expected = registry.openAiTools('plan').filter(t => t.function.name !== 'task');
  assert.deepEqual(request.tools, expected);
  assert.deepEqual(promptNames(request), schemaNames(request));
  assert.match(prompt(request), /PLAN\/ASK \(read-only\)/);
  for (const name of ['write_file', 'edit_file', 'apply_patch', 'shell', 'bash', 'run_tests', 'git_reset']) {
    assert.ok(!schemaNames(request).includes(name)); assert.ok(!prompt(request).includes(name));
  }
});

test('full build registry retains applicable edit-before-test, inspection and rollback guidance', async () => {
  const registry = new ToolRegistry(); registerHarnessTools(registry);
  const [request] = await capture(registry);
  assert.deepEqual(request.tools, registry.openAiTools('agent').filter(t => t.function.name !== 'task'));
  assert.deepEqual(promptNames(request), schemaNames(request));
  assert.match(prompt(request), /Prefer apply_patch SEARCH\/REPLACE/);
  assert.match(prompt(request), /You MUST apply_patch or edit_file or write_file.*before calling run_tests/);
  assert.match(prompt(request), /Use git_reset/);
  assert.match(prompt(request), /read_diagnostics/);
});

test('visibleTools is captured once per turn and prompt changes with the actual schema subset', async () => {
  let calls = 0;
  const requests = await capture(limited(), { visibleTools: () => ++calls === 1 ? ['read_file'] : [],
    responses: [{ content: '', done: true, toolCalls: [{ id: 'read-1', name: 'read_file', arguments: { path: 'fixture.txt' } }] },
      { content: 'No further inspection requested.', done: true }] });
  assert.equal(calls, 2); assert.equal(requests.length, 2);
  assert.deepEqual(promptNames(requests[0]), ['read_file']); assert.deepEqual(schemaNames(requests[0]), ['read_file']);
  assert.deepEqual(promptNames(requests[1]), []); assert.equal(requests[1].tools, undefined);
  assert.match(prompt(requests[1]), /No tools are available/);
});

test('native-tools-off fallback carries actual schemas as text and executes only the offered fixture tool', async () => {
  const registry = limited();
  const requests = await capture(registry, { native: false, visibleTools: () => ['read_file'],
    responses: [{ content: '```tool\n{"name":"read_file","arguments":{"path":"fixture.txt"}}\n```', done: true },
      { content: 'Read complete.', done: true }] });
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.tools, undefined); assert.equal(request.tool_choice, undefined);
    assert.deepEqual(promptNames(request), ['read_file']);
    assert.doesNotMatch(prompt(request), forbidden);
    const schemas = JSON.parse(prompt(request).split('Available tool schemas:\n')[1]);
    assert.deepEqual(schemas, registry.openAiTools('agent').filter(t => t.function.name === 'read_file'));
    assert.match(prompt(request), /fenced block labelled tool/);
  }
  assert.ok(requests[1].messages.some((m: any) => m.role === 'user' && m.content.includes('retained fixture')));
});

test('explicit role override and attached skill/memory content retain their caller-owned contract', async () => {
  const [request] = await capture(limited(), { systemPrompt: 'ONLY_CUSTOM_ROLE', skills: ['SKILL_FIXTURE'] });
  assert.match(prompt(request), /^ONLY_CUSTOM_ROLE\n\nWorking directory:/);
  assert.match(prompt(request), /MEMORY_FIXTURE/); assert.match(prompt(request), /SKILL_FIXTURE/);
  assert.doesNotMatch(prompt(request), /Tools:|Mode:|CRITICAL:/);
  assert.equal(prompt(request).split('SKILL_FIXTURE').length, 2);
});

test('social turn remains tool-free even with the full registry', async () => {
  const registry = new ToolRegistry(); registerHarnessTools(registry);
  const [request] = await capture(registry, { user: 'Hello!' });
  assert.deepEqual(promptNames(request), []); assert.equal(request.tools, undefined);
  assert.match(prompt(request), /only greeting you/); assert.doesNotMatch(prompt(request), forbidden);
});


test('generated no-tool role stops without the default tool nudge; explicit caller policies remain intact', async () => {
  const responses = [{ content: 'Analysis complete.', done: true }, { content: 'done', done: true }];
  const requests = await capture(new ToolRegistry(), { responses, defaultContinuation: true });
  assert.equal(requests.length, 1);
  for (const extra of [{ proseNudge: 'Review the supplied analysis once more.' }, { systemPrompt: 'CALLER_ROLE' }]) {
    const explicit = await capture(new ToolRegistry(), { responses, defaultContinuation: true, ...extra });
    assert.equal(explicit.length, 2);
    assert.ok(explicit[1].messages.some((m: any) => m.role === 'user' &&
      m.content.includes(extra.proseNudge || 'Continue with tools now')));
  }
});

test('skill activated by a tool persists exactly once in the regenerated next-turn system prompt', async () => {
  const registry = new ToolRegistry();
  registry.register({ name: 'activate_skill', description: 'Activate a fixture skill', mutates: false,
    parameters: { type: 'object', properties: {} } }, async (_args, ctx) => {
    const attached = attachSkillBody(ctx.activeSkills, 'DYNAMIC_SKILL_FIXTURE');
    assert.equal(attached.ok, true);
    return { ok: true, content: formatActivatedSkill('fixture', 'Fixture', 'DYNAMIC_SKILL_FIXTURE') };
  });
  for (const systemPrompt of [undefined, 'CALLER_ROLE']) {
    let turn = 0;
    const requests = await capture(registry, { systemPrompt, visibleTools: () => ++turn === 1 ? ['activate_skill'] : [],
      responses: [{ content: '', done: true, toolCalls: [{ id: 'skill-1', name: 'activate_skill', arguments: {} }] },
        { content: 'Skill applied.', done: true }] });
    assert.equal(requests.length, 2);
    assert.doesNotMatch(prompt(requests[0]), /DYNAMIC_SKILL_FIXTURE/);
    assert.equal(prompt(requests[1]).split('DYNAMIC_SKILL_FIXTURE').length, 2);
    assert.equal(requests[1].tools, undefined);
    if (!systemPrompt) assert.deepEqual(promptNames(requests[1]), []);
  }
});
