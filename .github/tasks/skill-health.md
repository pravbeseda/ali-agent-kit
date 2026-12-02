# Skill health: a retro over the agents' own logs

## Goal
Notice when an `ali-*` skill stops pulling its weight — unused, failing tools, corrected by the
user, costly — from the session logs the agents already keep, and turn what the user confirms into
issues here. Epic #85.

## Facts checked (2026-12-02, Claude Code 2.1.334)
- Claude Code keeps a transcript per session in `~/.claude/projects/<project>/<session>.jsonl`,
  its subagents in `<session>/subagents/agent-*.jsonl`, and deletes them after `cleanupPeriodDays`
  (default 30): the oldest one on this machine is from 2026-11-02.
- A skill run starts with an assistant `tool_use` named `Skill` (`input.skill`, optional
  `input.args`) or with a prompt carrying `<command-name>/ali-…</command-name>`.
- A prompt a person typed carries `origin.kind: "human"`; tool results, task notifications, peer
  messages, local commands and compaction summaries carry another kind or none.
- One API response is split over several assistant records that share `message.id` and repeat its
  `usage`. `api-request-blob` records copy request payloads; the conversation is the `user` and
  `assistant` records with a `uuid`.
- Codex marks a skill run by injecting `<skill><name>ali-…</name>` into the turn input of
  `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`. Copilot has one local session: nothing to read yet.

## Decisions
- #85 is an epic; its parts are the sub-issues below.
- First part → the skill `ali-retro`. It takes in the issue's options A (data from transcripts) and
  C (retro), and answers "CLI or skill" with a skill.
- Reading → the bundled `scripts/digest.mjs` builds a digest; the model reads only the digest.
- Cursor → local `~/.ali-agent-kit/retro.json`, per skill, the time up to which runs were discussed.
  Logs are per machine, so the cursor is too. It moves only after the discussion.
- Run → from the skill's call to the user's third prompt after it, the next skill call or a typed
  slash command: an interactive skill works on after the user answers. Runs younger than a day wait
  for the next retro, since their replies may still be coming.
- Corrections in any language → the model judges the user's next prompts; no keyword lists.
- Output → findings go to the user one at a time; each confirmed one becomes an issue here with the
  evidence, `file:line` and a proposed edit.
- Claude Code first; Codex is its own part.
- Option E (evals with ablation) → #64. Option D (hooks) dropped: it writes to a `settings.json`
  the kit does not own, and the transcripts already hold the data. Option B's `last-reviewed`
  field dropped: the cursor is local, and `git log` dates a skill's last edit.

## Steps
- [x] 1. `ali-retro` for Claude Code — #86 — files: `skills/retro/SKILL.md`,
  `skills/retro/scripts/digest.mjs`, `test/retro-digest.test.js`, `README.md` — done when:
  `npm run check` is green and a real run prints this machine's digest.
- [ ] 2. Codex rollouts in the digest — #87.
- [ ] 3. Scheduled retro that files issues for the worst skills (option F) — #88.
- [ ] 4. Check the `gh` and `git` commands the skills name against the installed CLIs (the rest of
  option B) — #89.

## Parked
- Copilot CLI history: one local session; revisit when it has data.
