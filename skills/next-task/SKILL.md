---
name: next-task
description: Take the next task for the current repository from the user's `Work` GitHub Project — the one the user picks from the top five `Ready` issues by priority that nothing blocks, or the issue the user named — mark it `In progress`, set up a branch or worktree, work on it, and mark it `In review` when this session opens its pull request. Use when the user asks for the next task, what to work on, to take an issue from the board, or runs /ali-next-task.
---

# Take the next task

The `Work` GitHub Project, owned by the authenticated user, is the queue for all their repositories; `ali-triage` fills and orders it. This skill takes one item off it for the repository the session runs in and keeps the board honest about it: `Ready` → `In progress` when the work starts, `In review` when the pull request opens. The project's own workflows move it to `Done` on merge or close.

> **Not `ali-triage`:** that skill sorts the queue. This one consumes it and never reorders it.

**Invoking this skill grants nothing else.** Commits, pushes and pull requests follow the user's and the repository's usual rules; the skill only adds the two board moves.

## 1. Resolve the repository and the project

```sh
gh repo view --json name,nameWithOwner,defaultBranchRef --jq '{repo: .nameWithOwner, name: .name, base: .defaultBranchRef.name}'
gh api user --jq .login
gh project list --owner @me --limit 1000 --format json --jq '.projects[] | select(.title == "Work") | {number, id}'
gh project field-list {number} --owner @me --format json
```

Keep the project number and id and the ids of the `Status` field and its `In progress`, `In review`, `Ready` and `Inbox` options. No `project` scope on `gh` → stop and tell the user to run `gh auth refresh -h github.com -s project` in their own terminal. No `Work` project, a `Status` field without those four options, or a `Priority` field without `P0`–`P3` → stop, name what is missing and point at [Task queue setup](https://github.com/pravbeseda/ali-agent-kit#task-queue-setup).

## 2. Pick the item

Page through the whole board; a truncated list can hide the top item:

```sh
gh api graphql -f query='
query($login: String!, $number: Int!, $cursor: String) {
  user(login: $login) { projectV2(number: $number) { items(first: 100, after: $cursor) {
    pageInfo { hasNextPage endCursor }
    nodes { id
      status: fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
      priority: fieldValueByName(name: "Priority") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
      size: fieldValueByName(name: "Size") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
      content { ... on Issue { number title state url repository { nameWithOwner }
        parent { number repository { nameWithOwner } }
        subIssuesSummary { total }
        issueDependenciesSummary { blockedBy } } } } } } } }' \
  -F login={login} -F number={number}
```

While `pageInfo.hasNextPage`, repeat with `-F cursor={endCursor}`.

**The user named an issue** (`#N` or a URL) → take that one, whatever its `Status`. It must belong to the current repository — the branch and the work happen here; one from another repository stops the run with the name of the repository to start it in. If it is closed, say so and stop. If it is not on the board, add it with `gh project item-add {number} --owner @me --url {url} --format json --jq .id`. If it is `In progress` or `In review`, somebody already has it: say so and ask once whether to take it anyway. If it has open blockers or sub-issues, list them and ask once whether to go ahead anyway — the user may know something the board does not.

**Otherwise** the candidates are the items that are all of:

- `Status` is `Ready`,
- an open issue of the current repository,
- `issueDependenciesSummary.blockedBy` is `0` — it counts open blockers only, so a closed blocker no longer blocks,
- no sub-issues — an epic is a container; its parts are the tasks.

Order them by priority — P0 first, an empty priority last — and among equals by the lowest issue number, the oldest. Nothing left → say the queue for this repository is empty, name how many items of it wait in `Inbox` or are blocked, and stop; point at `ali-triage` when `Inbox` is not empty.

**The user picks, not the skill.** Show the first five candidates — fewer when fewer exist, even just one — as a numbered list, so the answer is one digit: the issue number, title, priority and size (where set), its parent epic's number (where it has one), and the link. Mark the first as the queue's recommendation, say how many more candidates wait beyond the list, and wait for the answer. An answer naming an issue outside the list (`#N` or a URL) is a named issue: handle it as above.

## 3. Claim it

For an item the user picked from the list, re-read its `Status` just before writing — one item, not the whole board:

```sh
gh api graphql -f query='query($id: ID!) { node(id: $id) { ... on ProjectV2Item { status: fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } } } } }' -F id={itemId}
```

Another agent may have taken it while the user was choosing: if it is no longer `Ready`, say so and go back to step 2 for a fresh list. A named issue skips this re-check — step 2 already settled its status with the user. Either way, note the `Status` the item had before this write; step 6 offers it back.

```sh
gh project item-edit --project-id {projectId} --id {itemId} --field-id {statusFieldId} --single-select-option-id {inProgressOptionId}
```

There is no lock behind this — two agents started in the same repository at the same moment can still collide. That is why the user passes `#N` explicitly when they start several at once.

## 4. Set up where the work happens

**The task may already have its place.** An earlier session that ended without a PR, or one whose task was dropped back into the queue, left its branch and maybe a worktree behind. Look first:

```sh
git worktree list
git branch --all --list '*{N}*'
```

Every branch name goes into its command single-quoted, as written here. The lookup can turn up a contributor's branch left by `gh pr checkout`, and git accepts shell syntax in a name: unquoted, `git switch fix;id` runs `id`. A name that starts with `-` (an option even in quotes) or holds any of `'` `"` `$` `` ` `` `;` `|` `&` `<` `>` `(` `)` `{` `}` `!` (`'` ends the quotes, and the rest act wherever the quotes are left off) goes into no command at all: a found branch with such a name is not used — say so, and go on as if it were not there — a fresh worktree's old branch with one is named without the command that deletes it, and a base with one stops the run, since every way below starts from it.

One worktree that plainly belongs to this issue → work in it. One such branch without a worktree → the rules below apply with that branch: `git switch '{branch}'` where they say to create the branch here — a clean tree on the base branch, or a fresh worktree — and `git worktree add '../{name}-{N}' '{branch}'` otherwise, so no other task's checkout is moved or carried along. Say which. Several candidates → ask the user which one. Only with nothing found does the issue get a new branch below.

```sh
git status --porcelain
git rev-parse --abbrev-ref HEAD
git fetch origin '{base}'
```

Either way the branch starts from `origin/{base}`, not from the local `{base}`: commits on the local base branch that were never pushed belong to other work and stay out of this task.

- **Clean tree on the base branch** → create the working branch here: `git switch --no-track -c '{branch}' 'origin/{base}'`.
- **A fresh worktree** — not the main checkout (`git rev-parse --show-toplevel` is not the first path `git worktree list` prints), a clean tree, and no commits of its own (`git rev-list --count 'origin/{base}..HEAD'` prints `0`) → it was opened for this task, by hand or by a terminal app's "new worktree": create the working branch here the same way. The branch it was on, if any, is left empty — name it with `git branch -d '{old}'` to drop it.
- **Anything else** — uncommitted changes, or another task's branch checked out — → this checkout belongs to other work. Leave it untouched and create a worktree next to it, then work in that directory from here on and tell the user its path:

  ```sh
  git worktree add --no-track -b '{branch}' '../{name}-{N}' 'origin/{base}'
  ```

Name the branch the way the repository already names them (look at `AGENTS.md`, `CONTRIBUTING.md` or recent branches), with the issue number always in it — `feat/{N}-{short-slug}`, not `feat/{short-slug}` — because the lookup above finds an earlier session's branch only by that number; with no convention, `{N}-{short-slug}`.

## 5. Brief, then work

Before touching code, show in a few lines: the issue's number, title and link; its parent epic and that epic's plan file, if the epic body or the repository's plan folder names one; where the work happens. Read the plan file when there is one — it carries the reasons the issue does not.

Then do the task the way the user and the repository normally work.

## 6. Hand it back to the board

- **This session opens the pull request** → its body carries `Closes #{N}`, and the item moves to `In review`:

  ```sh
  gh project item-edit --project-id {projectId} --id {itemId} --field-id {statusFieldId} --single-select-option-id {inReviewOptionId}
  ```

- **The user drops the task** → ask once where it goes — `Ready`, `Inbox` or `In review` — offering the `Status` noted in step 3 as the default (an empty one is `Inbox`), then set it. Dropping always happens with the user present, and only they know whether the task is still triaged, still under review, or neither.
- **The session ends without a PR** → leave it `In progress` and say that it is, so the board is not silently stale.

## Language

- Discussion with the user — the language they write in, or the chat language configured by the user, if one is defined.
- Anything that reaches GitHub or git — always English.

## Extra context

If the user passed an issue number or URL with the invocation, that is the task to take. It arrives below; an empty line there means no arguments were given.

$ARGUMENTS
