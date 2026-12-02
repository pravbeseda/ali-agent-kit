#!/usr/bin/env node
// The digest ali-retro reads: every run of an ali-* skill in Claude Code's
// transcripts since that skill's cursor, with what went wrong in it and what
// the user typed next. The cursors live in a state file on this machine,
// because the transcripts do too.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const PREFIX = 'ali-';
// shortcut: fixed sample sizes and cut lengths, make them options when a retro needs other ones.
const MAX_FLAGGED = 30;
const MAX_PLAIN = 15;
const MAX_REPLIES = 3;
const CUT = { args: 200, tool: 120, error: 300, reply: 400 };

const COMMAND_NAME = /<command-name>\/([^<\s]+)<\/command-name>/;
const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/;
const INTERRUPT = '[Request interrupted by user';

const cut = (value, length) => (value.length > length ? `${value.slice(0, length)}…` : value);
const oneLine = (value) => value.replace(/\s+/g, ' ').trim();
const parts = (content) => (typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []);
const textOf = (content) =>
  parts(content)
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n');

function describeTool({ name, input = {} }) {
  const target = input.command ?? input.file_path ?? input.path ?? input.pattern ?? input.url ?? input.skill ?? input.description;
  return typeof target === 'string' && target ? `${name}: ${cut(oneLine(target), CUT.tool)}` : name;
}

/** A prompt as the user typed it: a slash command reads as `/name args`, not as its wrapper tags. */
function promptText(text) {
  const command = text.match(COMMAND_NAME);
  if (!command) return text;
  const args = text.match(COMMAND_ARGS)?.[1].trim();
  return args ? `/${command[1]} ${args}` : `/${command[1]}`;
}

/**
 * The runs of ali-* skills in one transcript, in order. A run starts at a `Skill`
 * call or a typed `/ali-…` command and ends at the next prompt the user typed or
 * the next skill call; the user's next prompts are kept as its replies.
 */
export function extractRuns(records, { sessionId, subagent = false }) {
  const runs = [];
  const awaitingReplies = [];
  const toolNames = new Map();
  const countedMessages = new Set();
  let current = null;
  let contextAtStart = null;

  const start = (record, skill, via, args) => {
    current = {
      skill,
      via,
      args: cut(oneLine(args ?? ''), CUT.args),
      sessionId,
      cwd: record.cwd ?? '',
      subagent,
      start: record.timestamp,
      end: record.timestamp,
      toolCalls: 0,
      outputTokens: 0,
      contextGrowth: 0,
      errors: [],
      interrupted: false,
      replies: []
    };
    contextAtStart = null;
    runs.push(current);
    if (!subagent) awaitingReplies.push(current);
  };

  for (const record of records) {
    if (!record.uuid || record.isMeta) continue;

    if (record.type === 'user' && record.origin?.kind === 'human') {
      const text = textOf(record.message?.content);
      const reply = cut(promptText(text).trim(), CUT.reply);
      for (const run of awaitingReplies) run.replies.push(reply);
      for (let i = awaitingReplies.length - 1; i >= 0; i--) {
        if (awaitingReplies[i].replies.length >= MAX_REPLIES) awaitingReplies.splice(i, 1);
      }
      current = null;
      const command = text.match(COMMAND_NAME)?.[1];
      if (command?.startsWith(PREFIX)) start(record, command, 'slash', text.match(COMMAND_ARGS)?.[1]);
      continue;
    }

    if (record.type === 'assistant') {
      for (const part of parts(record.message?.content)) {
        if (part.type !== 'tool_use') continue;
        toolNames.set(part.id, describeTool(part));
        if (part.name === 'Skill') {
          const skill = String(part.input?.skill ?? '');
          current = null;
          if (skill.startsWith(PREFIX)) start(record, skill, 'model', part.input?.args);
        } else if (current) {
          current.toolCalls++;
        }
      }
      const { id, usage } = record.message ?? {};
      if (current && usage && !countedMessages.has(id)) {
        countedMessages.add(id);
        const context = (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
        contextAtStart ??= context;
        current.outputTokens += usage.output_tokens ?? 0;
        current.contextGrowth = Math.max(0, context - contextAtStart);
      }
      if (current) current.end = record.timestamp;
      continue;
    }

    if (record.type === 'user' && current) {
      for (const part of parts(record.message?.content)) {
        if (part.type === 'tool_result' && part.is_error) {
          current.errors.push({
            tool: toolNames.get(part.tool_use_id) ?? 'unknown tool',
            text: cut(typeof part.content === 'string' ? part.content : textOf(part.content), CUT.error)
          });
        }
        if (part.type === 'text' && part.text.startsWith(INTERRUPT)) current.interrupted = true;
      }
      current.end = record.timestamp;
    }
  }
  return runs;
}

function parseTranscript(file) {
  const records = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    // Most lines are request copies and bookkeeping; parse only the conversation.
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
    try {
      records.push(JSON.parse(line));
    } catch {
      // A transcript still being written can end in half a line.
    }
  }
  return records;
}

/** Every main and subagent transcript under Claude Code's `projects/`. */
function transcriptFiles(projectsDir) {
  const files = [];
  if (!existsSync(projectsDir)) return files;
  for (const project of readdirSync(projectsDir)) {
    const projectDir = join(projectsDir, project);
    if (!statSync(projectDir).isDirectory()) continue;
    for (const entry of readdirSync(projectDir)) {
      if (entry.endsWith('.jsonl')) {
        files.push({ file: join(projectDir, entry), sessionId: entry.slice(0, -'.jsonl'.length), subagent: false });
        continue;
      }
      const subagents = join(projectDir, entry, 'subagents');
      if (!existsSync(subagents)) continue;
      for (const name of readdirSync(subagents)) {
        if (name.endsWith('.jsonl')) files.push({ file: join(subagents, name), sessionId: entry, subagent: true });
      }
    }
  }
  return files;
}

export function readTranscripts(projectsDir) {
  const runs = [];
  let windowStart = null;
  for (const { file, sessionId, subagent } of transcriptFiles(projectsDir)) {
    const records = parseTranscript(file);
    for (const record of records) {
      if (record.timestamp && (!windowStart || record.timestamp < windowStart)) windowStart = record.timestamp;
    }
    runs.push(...extractRuns(records, { sessionId, subagent }));
  }
  return { runs, windowStart };
}

const byStart = (a, b) => a.start.localeCompare(b.start);
const hasSignal = (run) => run.errors.length > 0 || run.interrupted;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0;
}

/**
 * Group the runs per skill after each skill's cursor in `state`, up to `until`.
 * The sample is what the model reads: every run with a signal, plus the latest
 * plain ones from the main thread, whose replies may still hold a correction.
 */
export function buildDigest({ runs, installed, state, windowStart, until }) {
  const perSkill = new Map();
  for (const run of runs) {
    const since = state[run.skill];
    if ((since && run.start <= since) || run.start > until) continue;
    if (!perSkill.has(run.skill)) perSkill.set(run.skill, []);
    perSkill.get(run.skill).push(run);
  }

  const skills = [...perSkill].map(([name, list]) => {
    list.sort(byStart);
    const flagged = list.filter(hasSignal).slice(-MAX_FLAGGED);
    const plain = list.filter((run) => !hasSignal(run) && !run.subagent).slice(-MAX_PLAIN);
    return {
      name,
      since: state[name] ?? null,
      runs: list,
      withErrors: list.filter((run) => run.errors.length > 0).length,
      interrupted: list.filter((run) => run.interrupted).length,
      inSubagents: list.filter((run) => run.subagent).length,
      lastRun: list.at(-1).start,
      medianOutputTokens: median(list.map((run) => run.outputTokens)),
      sample: [...flagged, ...plain].sort(byStart)
    };
  });
  skills.sort((a, b) => b.runs.length - a.runs.length || a.name.localeCompare(b.name));

  const ran = new Set(runs.map((run) => run.skill));
  const unused = installed.filter((name) => !ran.has(name)).sort();
  return { windowStart, until, skills, unused };
}

export function markState(state, skills, until) {
  return { ...state, ...Object.fromEntries(skills.map((skill) => [skill, until])) };
}

const shortTime = (iso) => (iso ? iso.slice(0, 16).replace('T', ' ') : '—');

function renderSummary(digest, { out, script }) {
  const lines = [
    '# ali-* skill runs since the last retro',
    '',
    `The oldest record in the transcripts is from ${shortTime(digest.windowStart)} UTC. Claude Code deletes a transcript \`cleanupPeriodDays\` (30 by default) after its last change.`,
    ''
  ];
  if (!digest.skills.length) {
    lines.push('No new runs since the last retro.', '');
  } else {
    lines.push('| Skill | Since | Runs | With errors | Interrupted | Last run | Median output tokens |', '|---|---|---|---|---|---|---|');
    for (const skill of digest.skills) {
      const runs = skill.inSubagents ? `${skill.runs.length} (${skill.inSubagents} in subagents)` : `${skill.runs.length}`;
      lines.push(
        `| \`${skill.name}\` | ${shortTime(skill.since)} | ${runs} | ${skill.withErrors} | ${skill.interrupted} | ${shortTime(skill.lastRun)} | ${skill.medianOutputTokens} |`
      );
    }
    lines.push('', `Details, one file per skill: ${out}/<skill>.md`, '');
  }
  if (digest.unused.length) {
    lines.push(`Never ran in the transcripts, though installed: ${digest.unused.map((name) => `\`${name}\``).join(', ')}`, '');
  }
  lines.push(`Move the cursors once the retro is through: node ${script} --mark ${digest.until} [skill...]`);
  return lines.join('\n');
}

function renderSkill(skill) {
  const since = skill.since ? `since ${shortTime(skill.since)} UTC` : 'since the transcripts begin';
  const lines = [
    `# ${skill.name}: ${skill.runs.length} runs ${since}`,
    '',
    `${skill.withErrors} with tool errors, ${skill.interrupted} interrupted, ${skill.inSubagents} in subagents. ` +
      `Shown: ${skill.sample.length} — every run with an error or an interrupt (the latest ${MAX_FLAGGED}) and the latest ${MAX_PLAIN} others from the main thread.`
  ];
  for (const run of skill.sample) {
    const minutes = Math.round((Date.parse(run.end) - Date.parse(run.start)) / 60_000);
    lines.push(
      '',
      `## ${shortTime(run.start)} · ${run.via}${run.subagent ? ' · subagent' : ''} · ${run.cwd} · session ${run.sessionId}`,
      ''
    );
    if (run.args) lines.push(`Args: ${run.args}`);
    lines.push(`${run.toolCalls} tool calls · ${run.outputTokens} output tokens · +${run.contextGrowth} context · ${minutes} min`);
    if (run.interrupted) lines.push('Interrupted by the user.');
    if (run.errors.length) {
      lines.push('Errors:');
      for (const error of run.errors) lines.push(`- \`${error.tool}\`: ${oneLine(error.text)}`);
    }
    if (run.replies.length) {
      lines.push('Next prompts:');
      for (const reply of run.replies) lines.push(`> ${oneLine(reply)}`);
    }
  }
  return lines.join('\n') + '\n';
}

const claudeDir = () => (process.env.CLAUDE_CONFIG_DIR ? resolve(process.env.CLAUDE_CONFIG_DIR) : join(homedir(), '.claude'));
const statePath = () => process.env.ALI_RETRO_STATE ?? join(homedir(), '.ali-agent-kit', 'retro.json');

function installedSkills() {
  const dir = join(claudeDir(), 'skills');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.startsWith(PREFIX) && statSync(join(dir, name)).isDirectory());
}

// Rewriting a file we cannot read would lose every cursor in it, so a bad one stops the run.
function readState(file) {
  if (!existsSync(file)) return {};
  let state;
  try {
    state = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    exit(1, `${file} is not valid JSON (${error.message}); fix or delete it.`);
  }
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    exit(1, `${file} must hold an object of skill → ISO time; fix or delete it.`);
  }
  return state;
}

function writeState(file, state) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(state, null, 2) + '\n');
  renameSync(`${file}.tmp`, file);
}

function exit(code, message) {
  console.error(message);
  process.exit(code);
}

const USAGE = `Usage:
  node digest.mjs [--out <dir>]              print the summary, write one detail file per skill
  node digest.mjs --mark <time> [skill...]   move the cursors (all installed ali-* skills by default)`;

function main(argv) {
  if (argv[0] === '--mark') {
    const until = argv[1];
    if (!until || !/^\d{4}-\d{2}-\d{2}T/.test(until) || Number.isNaN(Date.parse(until))) {
      exit(2, `--mark needs the ISO time the digest printed, e.g. 2026-12-02T15:00:00.000Z\n\n${USAGE}`);
    }
    const skills = argv.length > 2 ? argv.slice(2) : installedSkills();
    const file = statePath();
    writeState(file, markState(readState(file), skills, new Date(until).toISOString()));
    console.log(`Cursor at ${until} for ${skills.join(', ')}`);
    return;
  }

  let out = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out' && argv[i + 1]) out = resolve(argv[++i]);
    else exit(2, USAGE);
  }

  // Taken before reading, so a run that starts during the scan waits for the next retro.
  const until = new Date().toISOString();
  const { runs, windowStart } = readTranscripts(join(claudeDir(), 'projects'));
  const digest = buildDigest({ runs, installed: installedSkills(), state: readState(statePath()), windowStart, until });

  out ??= mkdtempSync(join(tmpdir(), 'ali-retro-'));
  mkdirSync(out, { recursive: true });
  for (const skill of digest.skills) writeFileSync(join(out, `${skill.name}.md`), renderSkill(skill));
  console.log(renderSummary(digest, { out, script: process.argv[1] }));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
