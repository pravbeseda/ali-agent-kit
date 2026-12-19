# ali-agent-kit

[![npm](https://img.shields.io/npm/v/ali-agent-kit)](https://www.npmjs.com/package/ali-agent-kit)
[![CI](https://github.com/pravbeseda/ali-agent-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/pravbeseda/ali-agent-kit/actions/workflows/ci.yml)

Shared agent skills, distributed over npm, installed into **Claude Code**, **GitHub Copilot CLI** and **Codex CLI** at once.

Every skill is published with an `ali-` prefix: `skills/review-branch.md` in this repo becomes the skill `ali-review-branch` in each agent.

## Skills

| Skill                            | What it does                                                                                                                                                                                      |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ali-autopilot`                  | Claude Code only, manual-only. Implements a feature on its own — plans it, then runs a step → independent review → fix loop with subagents that never saw the reasoning behind the code, answers every finding with a written ruling, and stops only for a choice that changes how the application behaves or where it goes next. Ends with a branch, a pull request and the list of decisions it took for you. |
| `ali-audit`                      | Claude Code only, manual-only. Audits a whole repository, or one folder of it, as it stands — security, architecture, correctness, duplication, dead code, stale docs and finished plans — with one finder and one independent verifier per lens, against the evidence and growth gates of `ali-review-branch`. Writes the ranked result to `docs/audit/{date}/`: the state of the project in plain words, what to fix first, a ledger of the `shortcut:` markers with the ones that name no upgrade trigger flagged, one file per lens and a `rejected.md` the next audit reads as its ledger. Changes no code. |
| `ali-retro`                      | Claude Code only, manual-only. Looks back at how the `ali-*` skills ran on this machine since the last retro: a bundled script reads Claude Code's transcripts into a digest — runs, tool errors, interrupts, the prompts that followed, cost — and names the installed skills that never ran. Traces each pattern to the rule that caused it and, one finding at a time, files the ones you confirm as issues in this repository with the proposed edit. Edits no skill. Its cursor lives in `~/.ali-agent-kit/retro.json`, per machine, like the transcripts. |
| `ali-review-branch`              | Reviews the current branch against the repository's base branch — committed, staged, unstaged and untracked alike — against the same bar as `ali-review-pr`, then walks you through the findings one at a time and ends with a ready-for-a-PR verdict. |
| `ali-review-pr`                  | Reviews a pull request against one bar — does the change leave the codebase healthier — posts what fails it as inline `blocking` / `suggestion` comments, and ends with a ready-to-merge verdict. On a follow-up round it gives work pushed since the last round that answers no thread a full review, and reopens its own threads that were resolved on a fix that does not cover what they raised. Asked for a full or final pass, it reviews the whole diff at first-round depth instead, without raising settled points again. Every round that read new code also explains the PR in plain language. |
| `ali-review-pr-duo`              | Claude Code only. Reviews a pull request twice at once — `ali-review-pr` on Claude and on Codex, each in its own clean context — waits for both, then hands everything they posted to `ali-process-pr-comments`. When that pass pushes fixes, it runs another round on them, and asks before any round after the third. A request for a full pass goes to both reviewers. Runs only when you ask — directly or by a standing instruction: it publishes to the PR. |
| `ali-process-pr-comments`        | Takes the unresolved review comments on a pull request one by one — inline threads and general comments alike, a general comment with several questions one question at a time: verifies the claim, decides with you, applies the change, replies, and resolves the thread — a person's only when the fix is exactly what they asked for or you say so. |
| `ali-merge-pr`                   | Merges a finished pull request — and refuses to while a review thread is unresolved or a check failed, waiting out the pending ones — then switches the checkout to the base branch and pulls; run from a worktree, it updates the base branch without switching and leaves the worktree for you to delete. |
| `ali-one-by-one`                 | Resolves the open questions in a plan one at a time — context, rated options, a recommendation, then records the decision in the plan file.                                                       |
| `ali-generate-pr-description`    | Diffs the current branch against its base branch and writes a ready-to-paste PR description, laid out in the repository's own `.github/pull_request_template.md` — checklists included, untouched — or in a neutral fallback when there is none. |
| `ali-instructions-global`        | Manual-only. Audits and tidies the user-level agent instruction files on this machine — one master `~/.agent-instructions/global.md` rendered to Claude Code, Codex and Copilot, Karpathy guidelines as a managed block, optional curated Ponytail rules per machine, auto memory curated, every write backed up and approved first. |
| `ali-instructions-project`       | Manual-only. Audits and tidies one repository's agent instruction files — canonical `AGENTS.md`, Claude shim `.claude/CLAUDE.md`, optional Copilot copy — promotes stable auto-memory notes into it, and refuses team repositories unless authorized for the run. |
| `ali-triage`                     | Sorts the cross-repo task queue on the user's `Work` GitHub Project — puts every open issue of their repositories into `Inbox`, then sets priority, kind, size, "blocked by" links across repositories and epic groupings on its own and reports them as one table per group of repositories; closing an issue, taking it off the board or removing a link waits for the user's word. `manual` applies only the rows the user confirmed. Renovate updates waiting for approval in a Dependency Dashboard become one approval task per repository. |
| `ali-next-task`                  | Takes the next task for the current repository from the `Work` GitHub Project — the one you pick from the top five `Ready` issues by priority with no open blocker and no sub-issues, or the one named — marks it `In progress`, works in a branch — right in a fresh worktree you opened for it, or in a separate one when the checkout is busy — and marks it `In review` when the session opens its pull request. |
| `ali-crashlytics-issues`         | Imports Firebase Crashlytics crashes into the repository's GitHub issues — checks every candidate against the code as it stands, files only the rows a human picked, and never files the same crash twice. Android apps and GitHub trackers only; needs the Firebase MCP plugin. |
| `ali-android-emulator`           | Boots and shares Android emulators between agents without leaving them running: every command goes through `with-emulator <avd> -- <command>`, which boots the AVD headless if needed and holds a lease on it while the command runs, and a launchd reaper registered once per machine shuts a headless emulator down after 20 minutes with no lease. Windowed emulators are never touched. macOS only. |
| `ali-cypress-burn-changed`       | Burns the Cypress tests the current branch added or edited — each one N times headless, retries off — and reports how many runs passed with a screenshot of every `(Results)` table. Carries the burn script itself and puts it into the project's `testing/Cypress/scripts/` only for the length of a run, so there is nothing to commit or ignore. |

### Codex model for `ali-review-pr-duo`

The Codex reviewer picks the newest Sol model your account is offered, from the catalog `codex debug models` prints, so a new release is used without touching any setting. Sol rather than the stronger Astra, whose tokens cost four times as much. The line that announces the reviewers names the model. Set the reasoning effort in the `ali-review` profile, `~/.codex/ali-review.config.toml` (`$CODEX_HOME` if set):

```toml
model_reasoning_effort = "medium"
```

Add a `model` line to the same file to pin one — a stronger or a cheaper model, or one that should not change on its own. Without the file the effort comes from `config.toml`.

A minimal Codex run checks the model before anything is dispatched. When the catalog cannot be read, lists no Sol, or the picked model is refused, the review falls back to the top-level `model` in `config.toml` and says so; a refused pin, or a refused fallback, leaves the Claude review running alone.

### Task queue setup

`ali-triage` and `ali-next-task` work on one user-level GitHub Project titled `Work`, and refuse to run until it exists with the fields below (`ali-next-task` checks only the `Status` and `Priority` it uses). Create it once:

```sh
gh auth refresh -h github.com -s project
gh project create --owner @me --title Work --format json --jq '{number, id}'
gh project field-create {number} --owner @me --name Priority --data-type SINGLE_SELECT --single-select-options "P0,P1,P2,P3"
gh project field-create {number} --owner @me --name Kind --data-type SINGLE_SELECT --single-select-options "bug,feature,chore"
gh project field-create {number} --owner @me --name Size --data-type SINGLE_SELECT --single-select-options "S,M,L"
gh project field-list {number} --owner @me --format json --jq '.fields[] | select(.name == "Status") | .id'
gh api graphql -f query='mutation { updateProjectV2Field(input: {fieldId: "{statusFieldId}", singleSelectOptions: [
  {name: "Inbox", color: GRAY, description: ""}, {name: "Ready", color: BLUE, description: ""},
  {name: "In progress", color: YELLOW, description: ""}, {name: "In review", color: PURPLE, description: ""},
  {name: "Done", color: GREEN, description: ""}]}) { projectV2Field { ... on ProjectV2SingleSelectField { name } } } }'
```

Both skills run on your own machine only: Claude Code cloud sessions block GitHub's GraphQL API, which Projects needs. Hand a cloud session a specific issue instead — mark its card `In progress` first (or run `ali-next-task #N` locally), and the pull request's `Closes #N` plus the project's workflows move it to `Done`.

`gh auth refresh` is interactive, so run it in your own terminal. The field is `Kind` because GitHub reserves `Type`. A view can be created through the API with its name, layout and filter — for the queue:

```sh
gh api graphql -f query='mutation { createProjectV2View(input: {projectId: "{projectId}", name: "Queue", layout: TABLE_LAYOUT}) { projectV2View { id } } }'
gh api graphql -f query='mutation { updateProjectV2View(input: {viewId: "{viewId}", filter: "status:Ready"}) { projectV2View { name } } }'
```

Sorting, grouping and workflows have no API, so finish in the project's web UI: sort `Queue` by Priority and save the view, then turn on the *Item added*, *Item closed* and *Pull request merged* workflows, pointed at `Inbox`, `Done` and `Done` — a new project has them all switched off.

## Install / update

```sh
npx ali-agent-kit@latest install
```

Same command for both — `install` and `update` are aliases. Each run:

1. writes every skill from the package into every **detected** agent — bar the few that name the agents they belong to,
2. replaces the previously installed copies **atomically** (staging dir + `rename`, rolled back on failure — an interrupted run never leaves a half-written skill),
3. deletes the skills it installed that the package no longer sends to this agent,
4. never touches skills it did not install (an ownership marker decides), and exits with code `2` if it had to leave any such path alone.

Global install if you prefer a stable binary:

```sh
npm i -g ali-agent-kit && ali-agent-kit install
npm update -g ali-agent-kit && ali-agent-kit install   # later updates
```

If your npm points at a private registry that does not mirror this package — or whose TLS chain your Node cannot verify (`UNABLE_TO_VERIFY_LEAF_SIGNATURE`) — fetch it straight from the public registry:

```sh
npx --registry=https://registry.npmjs.org/ ali-agent-kit@latest install
```

## Commands

| Command                                    | What it does                                    |
| ------------------------------------------ | ----------------------------------------------- |
| `ali-agent-kit install` (`update`, `sync`) | install/update all skills into detected agents  |
| `ali-agent-kit validate`                   | check the skills in this package, write nothing |
| `ali-agent-kit list`                       | source skills + what is installed where         |
| `ali-agent-kit agents`                     | which agents were detected, and where           |
| `ali-agent-kit uninstall`                  | remove everything this package installed        |

Options: `--agent <id[,id]>` (repeatable, accepts aliases and `all`), `--dry-run`, `--no-prune`, `-h`, `-v`.

```sh
ali-agent-kit install --agent claude,codex --dry-run
```

Exit codes: `0` ok, `1` error, `2` finished but left unmanaged paths alone.

## Supported agents

| id (aliases)             | Agent              | Skills go to         | Override             |
| ------------------------ | ------------------ | -------------------- | -------------------- |
| `claude-code` (`claude`) | Claude Code        | `~/.claude/skills/`  | `CLAUDE_CONFIG_DIR`  |
| `copilot`                | GitHub Copilot CLI | `~/.copilot/skills/` | `COPILOT_CONFIG_DIR` |
| `codex`                  | Codex CLI          | `~/.codex/skills/`   | `CODEX_HOME`         |

An agent counts as installed when its config dir exists. Missing agents are skipped, never created. Codex also reads the shared `~/.agents/skills/` directory; we deliberately do not write there, because that directory is usually owned by another skill manager and Codex would then see every `ali-*` skill twice.

## Adding a skill

Two layouts, both work:

```
skills/my-skill.md               # single file
skills/my-other-skill/SKILL.md   # directory, may carry references/, scripts/, agents/
```

```markdown
---
name: my-skill
description: One line on what the skill does. Use when the user asks for ... — this is what makes an agent trigger it.
---

# My Skill

...
```

`npm run validate` (also run by CI and by `prepublishOnly`, so a broken skill cannot be published) enforces:

- name is lowercase kebab-case, matches the file/directory name, and carries no `ali-` prefix — the prefix is added on install;
- frontmatter exists and has a non-empty `description` (that is what makes an agent trigger the skill);
- the same skill is not defined twice (`foo.md` **and** `foo/`);
- no symlinks and no `.ali-agent-kit.json` inside the source;
- no managed-file notice in the source — install adds it;
- `agents`, when present, names agents this package knows — a typo there would install the skill nowhere.

On install, the `SKILL.md` written to an agent gets that notice inserted under the frontmatter: the copy belongs to the package, and editing it in place loses the change on the next update. Sources in `skills/` stay free of it, so it is never duplicated.

### What belongs in the frontmatter

`name` and `description`, and nothing else by default. `name` is rewritten with the `ali-` prefix on install; `description` is what an agent matches to decide whether to trigger the skill.

`agents` is the one further key this package reads: `agents: claude-code, codex` — ids or aliases from the table above — installs the skill into those agents only, for a skill built on something the others cannot do. It is validated when the skills are loaded, stripped from the installed copy, and a copy sitting somewhere now out of scope is removed on the next update. Leave it out and the skill goes everywhere, which is the ordinary case.

Any other key is passed through to the installed copy untouched — the loader neither reads nor validates it — so an agent-specific key can be added when an agent documents one, and `allowed-tools` is the usual example.

`user-invocable: true` used to sit in one skill and was removed. It is not what makes a skill available as `/ali-<name>`: in Claude Code the slash command comes from the skill being installed under that name, verified by invoking a skill whose frontmatter has only `name` and `description`. Four of the five skills never carried the field, so it cannot have been gating invocation for them either. Unverified for Copilot CLI and Codex CLI, where it was equally unverified while it was still there — if a slash command ever fails to appear in one of those, this is the first thing to test.

Deleting a skill file is enough to have it removed from every consumer on their next update.

Agent-specific extras live in the skill: Codex reads `agents/openai.yaml` for its display name and starter prompt, other agents ignore it.

## Adding an agent

Agents are plugins in `src/adapters/` — one file, three fields. See [docs/agent-plugins.md](docs/agent-plugins.md).

```js
export default {
  id: "cursor",
  label: "Cursor",
  locations: ({ env, home }) => [
    {
      configDir: join(home, ".cursor"),
      skillsDir: join(home, ".cursor", "skills"),
    },
  ],
};
```

Register it in the `adapters` array in `src/adapters/index.js`; the loader validates the contract and rejects duplicate ids or aliases.

## Releasing

GitHub Actions → **Publish to npm** → Run workflow → pick `patch` / `minor` / `major`.

The workflow runs `npm run check`, reads the currently published version from the registry, applies the bump **in the working copy only**, publishes with provenance, and records the release as a tag plus a GitHub release. It publishes through npm [trusted publishing](https://docs.npmjs.com/trusted-publishers): the package's npm settings name this repository and `publish.yml` as its trusted publisher, and no token is stored. Only runs on `main`.

Nothing is ever committed to `main`, so the branch stays protected and every change reaches it through a pull request. The consequence: **`version` in `package.json` is a placeholder** (`0.0.0`) and is not the released version. The real one lives in the registry, in the tags, and in the badge above; published tarballs always carry the correct version.

## Checking an install

`ali-agent-kit list` shows the source skills and where each one is installed; `ali-agent-kit agents` shows which agents were detected.

Both answer from this side of the fence: the files are on disk, in a directory we own. Whether the agent actually picked a skill up is a separate question — a skill can sit in the right place with a valid marker and still be invisible (a directory that agent's version does not read, frontmatter it does not accept, a shared `~/.agents/skills/` shadowing it). Nothing here verifies that; ask the agent itself — _"list your skills"_ — or invoke one of the `ali-*` skills and see whether it triggers.
