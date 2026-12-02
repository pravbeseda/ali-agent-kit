---
name: retro
description: Look back at how the ali-* skills ran on this machine since the last retro — runs, tool errors, interrupts, what the user typed next — trace the friction to the instructions that caused it, and file an issue for each finding the user confirms. Claude Code only, manual-only — use it only when the user runs /ali-retro or asks for a retro of the skills.
agents: claude-code
disable-model-invocation: true
---

# Retro

Answer one question per skill: **since the last retro, did its instructions cost the user something, and which edit would stop it?** The evidence is Claude Code's transcripts on this machine, read through a digest. The skills are maintained in `pravbeseda/ali-agent-kit`, so a confirmed finding becomes an issue there. The retro edits no skill.

`<skill>` below is the absolute path of the directory holding this file.

## 1. Build the digest

```bash
node <skill>/scripts/digest.mjs
```

It prints a summary — per skill with new runs: runs, runs with tool errors, interrupts, last run, median output tokens — and the installed `ali-*` skills that never ran. It writes one detail file per skill with the runs worth reading: the error texts, the interrupts and the user's next prompts. Its last line is the `--mark` command with the time the digest covers — a day back, since a younger run may still get its replies; keep it for step 5.

No new runs → show the never-ran line, say so, and stop.

## 2. Rank the skills

Order the skills by signal: the share of runs with errors or interrupts first, then the median output tokens against how small the skill's job is. Show the ranked table in a few lines. The installed skills that never ran are one finding of their own for step 4: a manual-only skill can simply be rare, and only the user knows whether it still earns its place.

## 3. Trace the evidence, one skill at a time

For each skill in ranked order, read its detail file, then its instructions: the installed copy `~/.claude/skills/<name>/SKILL.md` with the files it points to. Take the line numbers from the source, which carries no install notice: `gh api -H 'Accept: application/vnd.github.raw' repos/pravbeseda/ali-agent-kit/contents/skills/<name without ali->/SKILL.md`.

A **finding** is a pattern that traces to a rule:

- the same tool error in two or more runs, or one whose cause is a named step — a renamed flag, a wrong path, a step that assumes a state that is not there;
- a correction in the next prompts — "no", "not like that", the same request again, an interrupt — in whatever language the user wrote; an answer to a question the skill asked is the skill working;
- a step the agent works around instead of following;
- cost out of proportion to the job.

The user's project failing is the skill doing its job: a test it was asked to run, a pending check (`gh` exits 8), a merge conflict. When the digest's cut text does not settle a run, open the session: `~/.claude/projects/*/<session>.jsonl`.

Every finding carries the runs it rests on (time and session), one quote, the rule (`skills/<name>/SKILL.md:<line>` and its text) and the edit that would stop it.

## 4. Decide with the user, one finding at a time

Strongest finding first, in the format of `ali-one-by-one`: context, numbered options — file the issue with this edit, file it with another edit, drop it — and a recommendation. Show the issue body as part of the question: the repository is public, and transcripts hold private paths, other projects' names and sometimes secrets. Quote only what the finding needs.

Before filing, look for an open issue on the same rule:

```bash
gh issue list -R pravbeseda/ali-agent-kit --state open --search '<skill> in:title,body'
```

One that covers it gets a comment with the new evidence instead. Otherwise:

```bash
gh issue create -R pravbeseda/ali-agent-kit --title '<skill>: <what goes wrong>' --body-file <file>
```

The body: what happened (runs, quote), the rule with its `file:line`, the proposed edit, and a last line `Found by ali-retro.`

## 5. Move the cursors

Once the last finding is decided, run the `--mark` command from step 1 with the skills that were gone through. A retro stopped midway marks only the skills it finished, so the rest come back next time.

## 6. Report

One table: skill → issues filed or commented (links), findings dropped, or nothing found; then the never-ran skills and where the cursors now stand.

## Language

- Discussion with the user — the language they write in, or the chat language configured by the user, if one is defined.
- Issues and comments — always English.

## Extra context

If the user named skills along with the invocation, go through only those and mark only those. They arrive below; an empty line there means no arguments were given.

$ARGUMENTS
