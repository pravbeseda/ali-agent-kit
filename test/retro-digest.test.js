import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { packageRoot } from '../src/config.js';
import { buildDigest, extractRuns, markState } from '../skills/retro/scripts/digest.mjs';

const SCRIPT = join(packageRoot, 'skills', 'retro', 'scripts', 'digest.mjs');

// Records shaped like Claude Code's transcripts: one per line, an API response
// split over several assistant records that share `message.id` and its usage.
let seq = 0;
const at = (minute) => new Date(Date.UTC(2026, 10, 20, 10, minute)).toISOString();
const user = (minute, content, extra = {}) => ({
  type: 'user',
  uuid: `u${seq++}`,
  timestamp: at(minute),
  cwd: '/work/app',
  message: { role: 'user', content },
  ...extra
});
const human = (minute, text) => user(minute, text, { origin: { kind: 'human' } });
const slash = (minute, skill, args = '') =>
  human(minute, `<command-message>${skill}</command-message>\n<command-name>/${skill}</command-name>\n<command-args>${args}</command-args>`);
const skillBody = (minute) => user(minute, [{ type: 'text', text: 'Base directory for this skill: …' }], { isMeta: true });
const usage = (context, output) => ({ input_tokens: 2, cache_read_input_tokens: context - 2, cache_creation_input_tokens: 0, output_tokens: output });
const assistant = (minute, id, part, tokens) => ({
  type: 'assistant',
  uuid: `a${seq++}`,
  timestamp: at(minute),
  cwd: '/work/app',
  message: { id, role: 'assistant', content: [part], usage: tokens }
});
const toolUse = (id, name, input = {}) => ({ type: 'tool_use', id, name, input });
const text = (value) => ({ type: 'text', text: value });
const result = (minute, id, content, isError = false) =>
  user(minute, [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }]);

test('a slash-invoked run collects its tool calls, errors, tokens and the next prompts', () => {
  const records = [
    slash(0, 'ali-merge-pr', '42'),
    skillBody(0),
    assistant(1, 'm1', toolUse('t1', 'Bash', { command: 'gh pr view 42' }), usage(10_000, 100)),
    assistant(1, 'm1', toolUse('t2', 'Bash', { command: 'gh pr checks 42' }), usage(10_000, 100)),
    result(2, 't1', 'ok'),
    result(2, 't2', [text('Exit code 1\nno checks reported')], true),
    assistant(3, 'm2', text('Merged.'), usage(12_000, 50)),
    human(5, 'no, you should have waited for the checks'),
    human(6, 'try again'),
    human(7, 'thanks'),
    human(8, 'a fourth prompt is no longer a reaction')
  ];

  const [run] = extractRuns(records, { sessionId: 's1' });

  assert.equal(run.skill, 'ali-merge-pr');
  assert.equal(run.via, 'slash');
  assert.equal(run.args, '42');
  assert.equal(run.sessionId, 's1');
  assert.equal(run.cwd, '/work/app');
  assert.equal(run.start, at(0));
  assert.equal(run.end, at(3));
  assert.equal(run.toolCalls, 2);
  assert.equal(run.outputTokens, 150, 'one response counted once, however many records carry it');
  assert.equal(run.contextGrowth, 2_000);
  assert.deepEqual(run.errors, [{ tool: 'Bash: gh pr checks 42', text: 'Exit code 1\nno checks reported' }]);
  assert.equal(run.interrupted, false);
  assert.deepEqual(run.replies, ['no, you should have waited for the checks', 'try again', 'thanks']);
});

test('a model-invoked run ends where the next skill starts, and only ali-* skills make runs', () => {
  const records = [
    human(0, 'review and then fix the comments'),
    assistant(1, 'm1', toolUse('s1', 'Skill', { skill: 'ali-review-pr', args: '7' }), usage(5_000, 10)),
    result(1, 's1', 'Launching skill: ali-review-pr'),
    assistant(2, 'm2', toolUse('t1', 'Read', { file_path: '/work/app/a.js' }), usage(6_000, 20)),
    result(2, 't1', 'File does not exist.', true),
    assistant(3, 'm3', toolUse('s2', 'Skill', { skill: 'ali-process-pr-comments' }), usage(7_000, 10)),
    assistant(4, 'm4', toolUse('t2', 'Bash', { command: 'gh api graphql' }), usage(8_000, 10)),
    result(4, 't2', 'HTTP 502', true),
    assistant(5, 'm5', toolUse('s3', 'Skill', { skill: 'writing-for-agents' }), usage(9_000, 10)),
    assistant(6, 'm6', toolUse('t3', 'Bash', { command: 'false' }), usage(9_500, 10)),
    result(6, 't3', 'Exit code 1', true),
    human(7, 'ok')
  ];

  const runs = extractRuns(records, { sessionId: 's1' });

  assert.deepEqual(
    runs.map((run) => [run.skill, run.via, run.args, run.errors.map((error) => error.tool)]),
    [
      ['ali-review-pr', 'model', '7', ['Read: /work/app/a.js']],
      ['ali-process-pr-comments', 'model', '', ['Bash: gh api graphql']]
    ]
  );
  assert.deepEqual(runs[0].replies, ['ok']);
  assert.equal(runs[0].toolCalls, 1, 'the Skill call that starts a run is not one of its tool calls');
});

test('an interactive skill keeps its run through the user\'s answers, up to the third prompt', () => {
  const records = [
    slash(0, 'ali-one-by-one'),
    assistant(1, 'm1', text('Q1: which option?'), usage(1_000, 50)),
    human(2, '1'),
    assistant(3, 'm2', toolUse('t1', 'Edit', { file_path: '/work/app/plan.md' }), usage(2_000, 40)),
    result(3, 't1', 'String to replace not found', true),
    user(4, [text('[Request interrupted by user]')]),
    human(5, 'go on'),
    assistant(6, 'm3', toolUse('t2', 'Bash', { command: 'npm test' }), usage(3_000, 30)),
    human(7, 'done?'),
    assistant(8, 'm4', toolUse('t3', 'Bash', { command: 'git push' }), usage(4_000, 20)),
    result(8, 't3', 'rejected', true)
  ];

  const [run] = extractRuns(records, { sessionId: 's1' });

  assert.equal(run.toolCalls, 2);
  assert.equal(run.outputTokens, 120);
  assert.deepEqual(run.errors.map((error) => error.tool), ['Edit: /work/app/plan.md']);
  assert.equal(run.interrupted, true);
  assert.equal(run.end, at(6));
  assert.deepEqual(run.replies, ['1', 'go on', 'done?']);
});

test('a slash command the user types ends the run it interrupts', () => {
  const records = [
    slash(0, 'ali-triage'),
    slash(1, 'code-review'),
    assistant(2, 'm1', toolUse('t1', 'Bash', { command: 'git diff' }), usage(1_000, 5)),
    result(2, 't1', 'fatal', true)
  ];

  const runs = extractRuns(records, { sessionId: 's1' });

  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0].errors, []);
  assert.deepEqual(runs[0].replies, ['/code-review']);
});

test('an interrupt marks the run, and prompts nobody typed are not reactions', () => {
  const records = [
    slash(0, 'ali-triage'),
    assistant(1, 'm1', toolUse('t1', 'Bash', { command: 'sleep 999' }), usage(1_000, 5)),
    user(2, [text('[Request interrupted by user for tool use]')]),
    user(3, '<task-notification>agent done</task-notification>', { origin: { kind: 'task-notification' } }),
    user(3, 'This session is being continued from a previous conversation'),
    human(4, 'stop, that was the wrong board')
  ];

  const [run] = extractRuns(records, { sessionId: 's1' });

  assert.equal(run.interrupted, true);
  assert.deepEqual(run.replies, ['stop, that was the wrong board']);
});

test('a run inside a subagent is marked as one and has no reactions', () => {
  const records = [
    assistant(0, 'm1', toolUse('s1', 'Skill', { skill: 'ali-review-pr' }), usage(1_000, 5)),
    assistant(1, 'm2', toolUse('t1', 'Bash', { command: 'gh pr diff' }), usage(2_000, 5))
  ];

  const [run] = extractRuns(records, { sessionId: 'parent', subagent: true });

  assert.equal(run.subagent, true);
  assert.equal(run.toolCalls, 1);
  assert.deepEqual(run.replies, []);
});

const makeRun = (skill, minute, fields = {}) => ({
  skill,
  via: 'slash',
  args: '',
  sessionId: 's1',
  cwd: '/work/app',
  subagent: false,
  start: at(minute),
  end: at(minute + 1),
  toolCalls: 3,
  outputTokens: 100,
  contextGrowth: 1_000,
  errors: [],
  interrupted: false,
  replies: ['next'],
  ...fields
});

test('the digest keeps the runs after each skill\'s cursor and lists installed skills that never ran', () => {
  const runs = [
    makeRun('ali-merge-pr', 0),
    makeRun('ali-merge-pr', 30, { errors: [{ tool: 'Bash: gh', text: 'boom' }] }),
    makeRun('ali-triage', 10)
  ];
  const digest = buildDigest({
    runs,
    installed: ['ali-merge-pr', 'ali-triage', 'ali-audit'],
    state: { 'ali-merge-pr': at(20), 'ali-triage': at(20) },
    windowStart: at(0),
    until: at(60)
  });

  assert.deepEqual(
    digest.skills.map((skill) => [skill.name, skill.since, skill.runs.length, skill.withErrors]),
    [['ali-merge-pr', at(20), 1, 1]]
  );
  assert.deepEqual(digest.unused, ['ali-audit'], 'a run before the cursor still counts as use');
  assert.equal(digest.until, at(60));
});

test('the digest samples a busy skill: every run with a signal, and the latest of the rest', () => {
  const runs = [];
  for (let i = 0; i < 40; i++) runs.push(makeRun('ali-review-pr', i, i % 4 ? {} : { interrupted: true }));
  for (let i = 40; i < 45; i++) runs.push(makeRun('ali-review-pr', i, { subagent: true, replies: [] }));

  const [skill] = buildDigest({ runs, installed: ['ali-review-pr'], state: {}, windowStart: at(0), until: at(60) }).skills;

  assert.equal(skill.runs.length, 45);
  assert.equal(skill.sample.filter((sampled) => sampled.interrupted).length, 10);
  assert.ok(skill.sample.every((sampled) => !sampled.subagent), 'a subagent run without a signal tells nothing');
  assert.ok(skill.sample.some((sampled) => sampled.start === at(39)), 'the latest plain run is in the sample');
  assert.ok(!skill.sample.some((sampled) => sampled.start === at(1)), 'old plain runs are left out');
});

test('marking moves the named skills\' cursors and keeps the rest', () => {
  const state = { 'ali-merge-pr': at(0), 'ali-triage': at(0) };
  assert.deepEqual(markState(state, ['ali-merge-pr', 'ali-audit'], at(30)), {
    'ali-merge-pr': at(30),
    'ali-triage': at(0),
    'ali-audit': at(30)
  });
});

function claudeHome() {
  const home = mkdtempSync(join(tmpdir(), 'ali-retro-'));
  const project = join(home, 'projects', '-work-app');
  mkdirSync(join(project, 's1', 'subagents'), { recursive: true });
  for (const name of ['ali-merge-pr', 'ali-audit', 'not-ours']) mkdirSync(join(home, 'skills', name), { recursive: true });
  const jsonl = (records) => records.map((record) => JSON.stringify(record)).join('\n') + '\n';
  writeFileSync(
    join(project, 's1.jsonl'),
    jsonl([
      { type: 'api-request-blob', message: { role: 'user', content: '<command-name>/ali-merge-pr</command-name>' } },
      slash(0, 'ali-merge-pr'),
      assistant(1, 'm1', toolUse('t1', 'Bash', { command: 'gh pr merge' }), usage(1_000, 5)),
      result(1, 't1', 'merge blocked', true),
      human(2, 'wrong PR')
    ]) + 'not json\n'
  );
  writeFileSync(
    join(project, 's1', 'subagents', 'agent-x.jsonl'),
    jsonl([assistant(3, 'm2', toolUse('s1', 'Skill', { skill: 'ali-merge-pr' }), usage(1_000, 5))])
  );
  return home;
}

test('the script prints the summary, writes one detail file per skill, and marks on request', () => {
  const home = claudeHome();
  const out = join(home, 'digest');
  const env = { ...process.env, CLAUDE_CONFIG_DIR: home, ALI_RETRO_STATE: join(home, 'state', 'retro.json') };
  const digest = () => spawnSync(process.execPath, [SCRIPT, '--out', out], { env, encoding: 'utf8' });

  const first = digest();
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /\| `ali-merge-pr` \| — \| 2 \(1 in subagents\) \| 1 \|/);
  assert.match(first.stdout, /Never ran .*: `ali-audit`/);
  assert.doesNotMatch(first.stdout, /not-ours/);
  const detail = readFileSync(join(out, 'ali-merge-pr.md'), 'utf8');
  assert.match(detail, /Bash: gh pr merge/);
  assert.match(detail, /> wrong PR/);

  const until = first.stdout.match(/--mark (\S+)/)[1];
  const mark = spawnSync(process.execPath, [SCRIPT, '--mark', until, 'ali-merge-pr'], { env, encoding: 'utf8' });
  assert.equal(mark.status, 0, mark.stderr);
  assert.deepEqual(JSON.parse(readFileSync(env.ALI_RETRO_STATE, 'utf8')), { 'ali-merge-pr': until });

  const second = digest();
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /No new runs since the last retro/);
});

test('runs younger than a day wait for the next retro, since their replies may still come', () => {
  const home = claudeHome();
  const hourAgo = new Date(Date.now() - 60 * 60_000).toISOString();
  writeFileSync(
    join(home, 'projects', '-work-app', 'fresh.jsonl'),
    JSON.stringify({ ...slash(0, 'ali-triage'), timestamp: hourAgo }) + '\n'
  );
  const env = { ...process.env, CLAUDE_CONFIG_DIR: home, ALI_RETRO_STATE: join(home, 'retro.json') };

  const digest = spawnSync(process.execPath, [SCRIPT, '--out', join(home, 'digest')], { env, encoding: 'utf8' });

  assert.equal(digest.status, 0, digest.stderr);
  assert.doesNotMatch(digest.stdout, /\| `ali-triage` \|/);
  const until = Date.parse(digest.stdout.match(/--mark (\S+)/)[1]);
  assert.ok(Date.now() - until >= 24 * 60 * 60_000, 'the cursor stops a day back');
});

test('the script marks only a time it can read, and only the skills it is given', () => {
  const home = claudeHome();
  const env = { ...process.env, CLAUDE_CONFIG_DIR: home, ALI_RETRO_STATE: join(home, 'retro.json') };
  for (const args of [['yesterday', 'ali-merge-pr'], ['2026-12-01T00:00:00.000Z']]) {
    const mark = spawnSync(process.execPath, [SCRIPT, '--mark', ...args], { env, encoding: 'utf8' });
    assert.equal(mark.status, 2);
    assert.match(mark.stderr, /--mark needs the ISO time the digest printed and at least one skill/);
  }
});

test('a state file the script cannot read stops it and stays as it was', () => {
  const home = claudeHome();
  const env = { ...process.env, CLAUDE_CONFIG_DIR: home, ALI_RETRO_STATE: join(home, 'retro.json') };
  for (const content of ['{"ali-merge-pr": "2026-11-20T10:00', '[]', '{"ali-merge-pr": "zzzz"}']) {
    writeFileSync(env.ALI_RETRO_STATE, content);
    for (const args of [['--out', join(home, 'digest')], ['--mark', '2026-12-01T00:00:00.000Z', 'ali-merge-pr']]) {
      const run = spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
      assert.equal(run.status, 1, `${args[0]} on ${content}`);
      assert.match(run.stderr, /fix or delete it/);
      assert.equal(readFileSync(env.ALI_RETRO_STATE, 'utf8'), content);
    }
  }
});

test('a cursor written by hand in another ISO form still cuts at the right time', () => {
  const home = claudeHome();
  const env = { ...process.env, CLAUDE_CONFIG_DIR: home, ALI_RETRO_STATE: join(home, 'retro.json') };
  writeFileSync(env.ALI_RETRO_STATE, JSON.stringify({ 'ali-merge-pr': '2026-11-20T12:01:00+02:00' }));
  const digest = spawnSync(process.execPath, [SCRIPT, '--out', join(home, 'digest')], { env, encoding: 'utf8' });
  assert.equal(digest.status, 0, digest.stderr);
  assert.match(digest.stdout, /\| `ali-merge-pr` \| 2026-11-20 10:01 \| 1 \(1 in subagents\) \|/);
});
