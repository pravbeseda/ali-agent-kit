---
name: review-pr
description: Review a pull request and post new findings as inline comments. Use when the user asks to review or comment on a PR, asks for a full or final review pass, asks whether a PR is ready to merge, or runs /ali-review-pr.
---

# Review PR

Answer one question about a pull request: **does this change leave the codebase healthier than it found it?** If it does, recommend the merge — a change does not have to be perfect to be ready. If it does not, publish the findings as inline comments on the exact line, through `gh api`, the way a human reviewer works: point at the problem or the doubt, do not fix the code and do not hand over a finished solution.

> **Not `ali-process-pr-comments`:** that skill triages existing threads and settles them. This one posts NEW comments on the PR diff.
> **Not a summary review:** the findings are published together as one review, but each one is still its own inline comment anchored to a line. Do not collapse them into a single prose comment, and do not apply fixes.

## Step 1. PR context, then the local state only if it belongs to this PR

**Start with the PR itself.** Fetch in parallel:

```sh
gh pr view --json number,headRefOid,headRefName,body --jq '{number: .number, sha: .headRefOid, branch: .headRefName, description: .body}'
gh repo view --json nameWithOwner --jq '.nameWithOwner'
git rev-parse --abbrev-ref HEAD
```

`gh pr view` without an argument resolves the PR of the current branch. Pass the number explicitly (`gh pr view {number} --json ...`) when the user named one. If the command fails because the branch has no open PR, **stop**: say there is no PR to review and ask for a number — do not review the branch instead, that is `ali-review-branch`.

`headRefOid` — the SHA of the PR's latest commit — is required; without it GitHub rejects inline comments. The description is what step 2 holds the code's claims against.

Then read the diff, which is what the review is actually about:

```sh
gh pr diff {number}
```

### The local checkout matters only when it is the PR's branch

This skill reviews what GitHub holds, not what is on disk, and it writes nothing into the working tree — the request body of step 4 goes to a temp dir. So no state of the checkout can hold up a review or corrupt what gets published **unless this checkout is the PR's own branch**, where uncommitted or unpushed work would be work belonging to the PR that `gh pr diff` cannot see.

Let the branch names decide that, not how the skill was invoked:

- **`headRefName` differs from the current branch** → the local head has nothing to do with the PR. Reviewing PR #42 from an unrelated feature branch, or from a checkout with half-finished work in it, is ordinary and costs the review nothing. Check nothing and ask nothing — skip the two checks below, and go on from **Where the files being reviewed are read from**, which still applies to this path and decides where the review reads its files.
- **They match** → run the two checks below.

`/ali-review-pr {number}` typed while standing on that very branch is the ordinary way to name a PR, so keying this off "the user passed a number" would skip the checks exactly where they are needed.

```sh
git status --short
git rev-parse HEAD
```

**Either a changed path or a head that differs from `headRefOid` means the checkout and the PR are not the same code.** Modified, staged and untracked count alike. Whichever side is stale, a review of the other is not obviously the review being asked for — but it is a review the user may well want, so this is a question, not a stop.

Put it to them with the question tool, naming the dirty paths or printing both SHAs, and offer exactly two ways on:

- **Review the pushed state** — proceed with everything below, unchanged. The verdict then covers what GitHub holds and nothing else, and the closing block says so.
- **Stop** — they commit and push first, then re-run.

Nothing is published before that answer. `ali-process-pr-comments` commits and pushes its fixes before handing over here for exactly this reason: local divergence at this point usually means something never reached the PR.

### Where the files being reviewed are read from

Everything above decides one thing: **is this checkout provably the commit under review?** It is only when all three hold — the branch names matched, `git status` came back empty, and `HEAD` equals `headRefOid`. Then read files from disk as usual.

**Otherwise every project file this run reads comes from the PR's head** — the whole-file context around a hunk and the repository's own `CLAUDE.md` / `AGENTS.md` alike:

```sh
gh api "repos/{owner}/{repo}/contents/{path}?ref={sha}" --jq '.content' | base64 -d
```

**A 404 is an answer, not a failure**, and which answer it is comes from the diff already in hand:

- **The path appears in `gh pr diff` as deleted** → the PR removes it, and the diff carries every line of it. Read it from there and carry on.
- **The path is nowhere in the diff** → the repository simply does not have that file at `{sha}`. For `CLAUDE.md` / `AGENTS.md` this is the ordinary case: the repository wrote no rules down for itself, so step 2 has none to judge against and the review proceeds without them.

Neither is a reason to stop, and neither is a finding: a 404 says nothing about the code until the diff says which of the two it was.

That covers a differing branch, and equally a matching branch the user chose to go on from: a dirty or diverging checkout is a different state of this repository just as an unrelated branch is. A file read from it can differ from the PR's version in content and in line numbers, and the rule the review is about to judge against may be one the PR never saw. That is how a review publishes a finding about code the author did not write, or misses one because the local copy already fixed it. Reading from `{sha}` costs one call per file and makes every finding provably about the reviewed commit.

**Do not work out which side is ahead.** It takes a fetch of a commit that may live in a fork, a remote whose name means different things in a maintainer's checkout and a contributor's, and an ancestry check that has an error state distinct from its two answers — several ways to be wrong, in service of an instruction the user did not need. The divergence is the whole finding.

Do not read ahead/behind off `git status` either: the tracking half of the branch line, `[ahead N]` included, appears only when the branch has an upstream configured, so a branch pushed with `git push origin HEAD` or checked out without tracking prints nothing at all and unpushed commits pass unseen. The SHAs are the fact itself and need no upstream to be configured.

Then read the review history, **resolved threads included**:

```sh
gh api graphql -F owner='{owner}' -F repo='{repo}' -f query='
query($owner: String!, $repo: String!) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: {number}) {
      reviewThreads(first: 100) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id
          isResolved
          path
          line
          raised: comments(first: 1) { nodes { databaseId body originalCommit { oid } } }
          outcome: comments(last: 10) { totalCount nodes { body } }
        }
      }
    }
  }
}'
```

Keep `-F owner='{owner}' -F repo='{repo}'` exactly as written: `gh` fills both from the current directory's repository. Typed by hand they tend to take the checkout's folder name, which is not always the repository's. Only `-F` fills them; `-f` passes the braces through.

**Page through.** While `pageInfo.hasNextPage`, repeat the query with `reviewThreads(first: 100, after: "{endCursor}")` — a truncated list looks exactly like a complete one. All three uses below need the full list: the pages come back oldest first, so on a long PR the newest 🤖 thread — the one whose `originalCommit.oid` is `{reviewed_sha}` — is precisely what the first page drops.

Three things come out of it.

**The decision ledger.** Every thread is a finding that has already been weighed, and a resolved one that ends in "no, we are not doing this" is a decision, not an oversight. Do not raise it again. The single exception is a finding whose worth has visibly risen since — the code around it changed, or the case it predicted became reachable — and then the comment opens by saying what changed. Re-litigating a settled point is what turns a review into a treadmill, and the author cannot tell a fresh finding from a repeat one as cheaply as you can. A rejection settles the concern it was about, not the lines it sat on: a new finding on the same code about a different concern — latency where the thread was about a hang, coupling where it was about correctness — is not a repeat, and its comment names how it differs from the earlier thread.

**The threads to audit.** A resolved thread that ends in a claimed change is the opposite case: nothing was settled there, something was promised. Collect every resolved thread whose opening comment starts with 🤖 and whose closing state says the code was changed — step 3 checks each against the code and reopens the ones the change did not cover. A 🤖 thread closed by a rejection stays in the ledger above and is not audited: there is no fix to compare it to. Keep the thread `id` and the `databaseId` of its opening comment for both operations. The tail counts back from the end of the whole thread, so `raised` and `outcome` meet while `outcome.totalCount` is at most one more than the number of comments `outcome` returned — with `last: 10`, anything up to 11. Above that the middle of the discussion is missing — read that thread in full with `node(id: "{thread_id}")` before ruling on it, because a partial fix is usually agreed in exactly that middle.

**Which round this is.** A thread whose opening comment starts with 🤖 is one of this skill's earlier findings. If any exists, this is a follow-up round and step 3 fixes its scope; the newest such thread carries `{reviewed_sha}` in its `originalCommit.oid` — the commit those findings were written against. If none exists, this is the first round and the whole diff is in scope. Both answers come from these threads and from nothing else: a finding posted on its own by the fallback in step 4 leaves a 🤖 thread but no review, so any second source would disagree with this one on exactly that path.

**A full round, when the user asks for one.** If the user asks for a full or final pass — in any words, however this run was started, another skill's prompt included — this is a full round whatever threads exist: the whole diff is in scope at first-round depth, all of step 2 applies, the structure pass included, and step 3 narrows nothing. A follow-up round reads only what changed since `{reviewed_sha}`, so a bar raised after a round never reaches the code that round read; a full round is how the user gets it there before a merge. It still keeps the ledger above — reading the whole diff again is not a reason to raise a settled point — and it still owes step 3's report on every earlier finding and runs its audit. A question about whether the PR is ready to merge is not, on its own, a request for one.

## Step 2. The bar a finding has to clear

A review is worth running only if it can make the change smaller, simpler or safer. Exactly two kinds of finding do that, and nothing else gets published.

**`blocking` — the change leaves the codebase worse than it found it.** One of:

- a wrong result, a crash or a lost error on an input you can name
- a security hole or lost data on a path you can name — outside input reaching a query, a shell command or a file path unchecked, a secret logged or committed, randomness too weak for what it guards, writes that can land half-done or out of order
- fragility: the code works only while some unstated condition holds, and nothing here holds it
- structure degraded: a responsibility placed where it does not belong, a seam broken, one decision now edited in two places
- complexity this change's own goal does not justify — a branch, a parameter, a layer, an option or a guard that nothing in the PR's purpose asks for
- a rule the repository wrote down for itself is broken — read its CLAUDE.md / AGENTS.md, and the documents they link to, before ruling on this one

**`suggestion` — applying it removes code or removes a concept.** A guard for a case that cannot occur, an abstraction with one caller, a parameter no caller varies, a branch that cannot be taken, logic the diff already has elsewhere, logic the repository, the standard library or the platform already provides — name where. A suggestion never holds up a merge; it is the author's call.

**Assertions in a new test that cannot fail.** Two shapes, and both are `suggestion`:

- **The asserted value never passes through the subject.** It is read straight back off the stub, or a fixture constant is checked against itself, so the line stands or falls with the test's own setup and no change to the code under test can make it fail. A stubbed value returned *through* the subject is not this case: a subject that starts discarding, filtering or transforming it breaks that expectation, which is the test doing its job.
- **The subject belongs to somebody else.** The assertion is about what a library, a framework or another component does, not about this change. That component has its own tests, and this one now fails when it is upgraded, in a file whose name points at the wrong code.

Look for both only in the tests this change adds or rewrites — an existing test is not this change's to prune. And do not mistake a working assertion for one of these: checking that the code under test called a mock with the right arguments is the test doing its job. Where a shallow assertion is the only thing standing in for a path nobody exercises, the untested path is its own finding and is judged by the bar above like any other.

**Structure is read past the hunk.** A broken seam has no failing input and often no wrong line in the diff, so look for it on purpose:

- **Ownership.** Does a module now encode another module's internal decision — how it stores, caches or retries its data, how it handles its errors, when it starts and stops? Would the next change inside that module force an edit here?
- **Contracts.** Where a public or cross-module interface widened, does each new member mean the same whatever state the provider is in internally, does it match the style of the rest of the interface, and is every copy or declaration of the contract kept in step?
- **Critical paths.** Against the code before the change: does something that was synchronous or independent now wait on I/O or on another module, and does a part of the result that does not need the new dependency wait for it anyway?
- **Callees.** Follow each new call into another module far enough to see what it does, even where that code is outside the diff: global state mutated on every call, a remote request repeated by an unrelated reactive source.
- **Callers.** Where the result, signature, cost, timing, side effects or failure modes of an existing function changed — a return value that now means something else, a synchronous read that now waits on I/O, a new remote request, a new way to fail — list its callers outside the diff and check each, hot paths first: loops, per-item and per-keystroke paths, background work. A finding names the caller and what it now does. The reverse is a finding too: a fix made in one caller while the shared function it works around stays broken for the others.
- **Claims.** Do the change's own description, comments and metrics say what the code actually does?
- **Purpose.** Read what the change says it is for — its own description, a linked ticket. Does any path in the code work against that purpose?

Judge all of it against general clean-architecture principles and against the rules the repository documents for itself — CLAUDE.md, AGENTS.md, CONTRIBUTING, architecture docs, and the documents those files link to, one level deep, a review checklist among them — read before this pass, not only before ruling on a broken rule. A rule written in a linked document counts the same as one written in AGENTS.md itself. Design documents the change itself adds or edits state the author's intent: they are under review, not the yardstick. A design decision is a valid subject for a finding whether it is documented or not, and "as designed" settles nothing.

Two gates decide what survives:

- **Evidence.** Name the file, the line, and either the input or path where the code goes wrong today, or the code that would disappear. A finding that can only be phrased as "what if, one day" has no evidence and is not published — say it in the chat if it matters. A structural finding has its evidence when it names both locations — the code that now holds the decision and the module the decision belongs to — and the concrete next change that would have to edit both. "One day" excludes speculative inputs and unreachable cases, not a seam that is already broken.
- **Growth.** If acting on the finding would make the code bigger, it must be `blocking`, or it is dropped. Hardening against a case nobody can reach is the single change that most reliably leaves a PR longer and more brittle than it was, and asking for it does more damage than the case ever would. Restoring a broken boundary often does add code, and a `blocking` structural finding passes this gate like any other blocking one.

Not looked for at all: anything a linter or type checker catches, formatting, naming taste, and preferences with no consequence behind them.

**A review leaves the checkout as it found it, installed dependencies included.** To check a claim by running something, call the tool's installed binary — `node_modules/.bin/vitest` — rather than a package manager that may install first: pnpm 12 does before `run` and `exec` whenever it finds `node_modules` out of date, and so does `uv run` with its environment. In a sandbox that cannot write to the global store, that install can strip `node_modules` of its links, and `git status` shows nothing. What the installed tools cannot answer goes on the `Not checked:` line.

**Forbidden:**

- proposing a fix, ready-made code, or a specific solution
- editing project files
- phrasing a finding as a verdict ("X must be done") — write it as a question or a doubt instead ("I am not sure case X is handled here — would that lead to Y?")

A comment must read like a human reviewer who is unsure and asks, not like a linter report or a task description for a fix.

## Step 3. A follow-up round reviews what changed since, nothing else

When step 1 found earlier 🤖 threads, this round reads only what has changed since the commit they were written against.

**A full round skips the narrowing.** It reads the whole diff even when `reviewed_sha` equals `{sha}`, so the compare below does not apply to it, and of the three items only the first does — the report on every earlier finding. Items 2 and 3 confine new findings to the fixes and new work; a full round's may land anywhere in the diff. The same-disagreement rule and the audit apply unchanged.

```sh
gh api repos/{owner}/{repo}/compare/{reviewed_sha}...{sha} --jq '.files[] | {filename, patch}'
```

If `reviewed_sha` equals `{sha}`, nothing has been pushed since the last review: there is no new code to verify, so publish no new finding and say so — but still run the audit below. A thread resolved as fixed with nothing pushed is exactly what it catches.

**Otherwise, tell a fix from new work before narrowing.** A change that answers an earlier thread is a fix. One that cannot be traced to any thread is new work, even when it is pushed among fixes: a new file, a new or changed public or exported contract, code moved between modules, a changed data flow. A redesign pushed after the last round was never in scope for that round, and the narrow lens below would be the only one that ever reads it. So new work gets a first-round review: read those files in full, the way step 1 says to read them, and apply all of step 2 to them, the structure pass included.

Then the round covers three things and stops:

1. **Each earlier finding: addressed or not addressed.** Attempted is not addressed. This is a report to the user in the chat, not new comments — those findings are already on the PR, and repeating them just doubles the thread. The audit below is the single exception: a thread closed on a fix that does not hold gets one comment, in the thread it already belongs to.
2. **Defects the fixes introduced, and findings in new work**, judged by the same bar as step 2. These are the only new inline comments a follow-up round may post.
3. **Everything else is out of scope.** Whatever you notice in code that has not changed since `{reviewed_sha}` goes to the user in the chat and stays off the PR. It was in scope for the round that read it and was not worth a comment then; it does not get to extend the review now.

**The same disagreement twice is not a defect.** If a finding lands on code that was written to satisfy the previous round's finding, and it is the same objection in new clothes, publish nothing there. Put it to the user as a design disagreement to settle in one decision. Each round objecting to the answer the last round forced is the loop this scope exists to break, and it never resolves by running one more round.

### A thread closed on a fix that does not hold is reopened

Resolved says the concern is gone. Nothing checks that, and the thread stops being read the moment it is closed — so a fix that misses half of what was raised looks exactly like one that covers it. Take each thread step 1 collected for the audit and put three things side by side: the finding the thread opened with, the reply that closed it, and the code at that path as it stands at `{sha}`, read the way step 1 says to read files.

It fails in two ways:

- **The change is not the one the reply claims.** The code at that path does something else, or nothing changed there at all.
- **The change is real but the finding is only half closed.** One of two named cases handled, one call site of three, the symptom fixed where the finding was about the cause.

Either way the concern still stands and the thread must not read as closed. When the change does cover the finding, leave the thread resolved and post nothing in it — an audit that comments on the threads it approves of is a treadmill of its own.

Reply first, then unresolve. A reopened thread with no explanation in it tells the author only that a machine disagreed; if the order breaks halfway, a comment on a still-resolved thread is the readable half of the two.

```sh
gh api repos/{owner}/{repo}/pulls/{number}/comments/{root_databaseId}/replies -F body=@{file}
gh api graphql -f query='mutation { unresolveReviewThread(input: {threadId: "{thread_id}"}) { thread { isResolved } } }'
```

Write that body with the file-creation tool into a temp dir and name the file by its literal absolute path — the same rule, and for the same reasons, as the review body in step 4.

The reply opens with `🤖 reopened at {sha}` — the commit it was written against, and the only baseline a later round has for this thread, since a reply inherits its root's `originalCommit` however long after it was posted. It then says what the change did and what of the finding it leaves standing, and asks about the gap the way any other comment here does — no fix, no ready-made code. It carries no `blocking:` / `suggestion:` label of its own: the thread already has one from the finding it belongs to, and that label is what counts in step 5. A reopened `blocking` thread is a blocking finding that stands; a reopened `suggestion` never holds up the merge.

**Reopen a thread once per change.** If it already carries a `🤖 reopened at {oid}` reply, that `{oid}` is the baseline: ask `compare/{oid}...{sha}` whether the thread's path has changed since, and reopen again only if it has. When it has not, the disagreement is real and neither side is going to move by repeating itself — leave the thread as it is and put it to the user, the same way the paragraph above puts a repeated objection.

## Step 4. Publish

**When nothing blocking came up, recheck before believing it.** Walk the files this round covered once more asking only the blocking question, and write one line per file naming the degradation or `none`. A bare "nothing found" without that line is a guess, and the recheck is cheap next to a merge recommendation that turns out wrong. Whatever it surfaces is an ordinary finding and goes out in the batch below — which is why it happens here and not after the review is sent, where it could only produce a second one.

**With nothing above the bar, publish nothing.** Not an empty review, not a summary-only one, not an approval — make no call at all. A review carrying a summary sentence and an empty `comments` array is a perfectly valid request, so nothing stops it but this rule, and once submitted it cannot be deleted, only dismissed. Go straight to step 5.

With findings — of either label — publish them straight away: no questions, no confirmations, and as **one** review, because a human reviewer leaves a single review, not eight loose comments. One call, so the author gets one notification and a half-published review is impossible.

**Write the request body to a file with the file-creation tool and pass it with `--input` — never build it inline in the shell.** Put the file in a temp dir, never in the working tree: this is the branch under review, and a stray file there shows up in `git status` and can be committed with the work. A heredoc or a long quoted argument makes the command multi-line, and the integrated terminal echoes such a command back with soft wrapping and `>` continuation prompts until the run looks hung, at which point nobody can tell whether the review was published. With a file the command is one short line whatever the findings say, and backticks, quotes, `$` and code blocks in a body never reach the shell at all.

```json
{
  "commit_id": "{sha}",
  "event": "COMMENT",
  "body": "🤖 {one line: what was reviewed, and how many blocking findings and suggestions follow}",
  "comments": [
    { "path": "{path}", "line": {line}, "side": "RIGHT", "body": "🤖 blocking: {the finding, in English}" }
  ]
}
```

Each comment body opens with its label — `blocking:` or `suggestion:` — right after the 🤖, so the author can tell at a glance what holds the merge and what does not.

```sh
gh api repos/{owner}/{repo}/pulls/{number}/reviews -X POST --input {file}
```

**Name the file by the literal absolute path it was written to — never `$TMPDIR`, `~` or any other shell variable.** The shell expands those in the terminal's environment, which is not the one the file-creation tool wrote in: `$TMPDIR` in an editor terminal commonly points somewhere else entirely, so the command names a file that does not exist and fails with `no such file or directory`. Give the file-creation tool an absolute path, then paste that same string into the command.

**Every body published by this skill opens with 🤖.** The summary and each finding alike, including the ones sent one at a time in the 422 fallback below. A reader who meets a single inline comment on a line should be able to tell at a glance that a machine wrote it, without having to find the review it belongs to. Nothing else is added — no name, no tool, no signature.

The top-level `body` is required by the API whenever `event` is `COMMENT` or `REQUEST_CHANGES` — without it the call fails with 422 before any line is even looked at. Keep it to a single sentence; the findings live in `comments`, not in the summary.

Use `"side": "LEFT"` for deleted lines. A comment can only be anchored to a line that appears in the diff — an added or context line on the RIGHT, a deleted line on the LEFT — and any other line is rejected with 422.

**On 422 the review was not created.** One line the API will not accept takes the whole batch down, and the error names the field rather than the entry at fault. If it does identify the finding (`line must be part of the diff`), drop that one and repost once — but if dropping it empties `comments`, post nothing at all and say so. If the repost fails too, or the offender is unknown, post the findings one at a time with `gh api repos/{owner}/{repo}/pulls/{number}/comments -X POST --input {file}` (`commit_id`, `path`, `line`, `side`, `body`, each body in its own file): a 201 is published for good and must never be resent, a 422 published nothing and that finding is skipped.

Do not reply to your own comments, do not resolve them, do not edit the code — publishing findings is the whole job. The audit in step 3 is the one place this skill writes into an existing thread, and it only ever reopens one; nothing here resolves a thread.

## Step 5. The verdict

End every run with one verdict, and make it the last thing printed.

**Blocking findings stand** → not ready. Name them and stop; the next move is the author's. A thread step 3 reopened counts here under the label it already carried: a reopened `blocking` finding is one of them.

**No blocking findings** → ready, and the recheck from step 4 is what says so.

### Every round that read code says what the PR does

A verdict says whether to merge, not what is being merged — and when findings stand, whoever weighs them needs to know what the change is for just as much. So every round that read code prints a plain-language summary of the PR directly above the verdict block, whatever it published.

Two things bound that:

- **In addition to whatever else the round prints, never instead of it.** A follow-up or full round still owes its addressed / not-addressed report on every earlier finding, and a follow-up round whatever it ruled out of scope — the summary goes below those and above the block.
- **A round that verified nothing writes no summary.** That is step 3's `reviewed_sha == sha` branch of a follow-up round: nothing was pushed since the last review, so the round read no new code and says exactly that. A full round reads the whole diff whatever the SHAs say, so it always writes one. Summarizing the whole PR there answers a question nobody asked and is the scope step 3 spent its own rule narrowing away from.

Plain language means the reader is not looking at the diff: what the change makes the code do differently, and what that means for whoever uses or runs it. Not which functions moved, not file names, not identifiers, not counts of lines. Three to five sentences, or the same as bullets. If the PR does something the description does not mention, that is the part worth writing down.

It goes to the chat only, in the language of the discussion — never to the PR. Posting it there is the summary-only review step 4 refuses to publish.

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
{First round | Follow-up round | Full round} — {b} blocking, {s} suggestions, {x} dropped below the bar, {r} threads reopened
Recheck: {one line per changed file, or "clean"}
Not checked: {one line, only when something that matters could not be verified}

## ✅ VERDICT: READY TO MERGE
{one or two sentences: what the change does for the codebase, and
which suggestions stay open — the author's call, not a condition}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

When blocking findings stand, the block is the same with the recheck line dropped and the verdict replaced by:

```
## 🛑 VERDICT: NOT READY
{one or two sentences: which blocking findings stand in the way,
and which area they cluster in}
```

Rules for the verdict:

- Exactly one of the two lines, never both, never a hedged "maybe one more round".
- **Ready means the change leaves the codebase better than it found it — not that it is perfect.** There is no perfect code, only better code, and holding a PR for the difference costs more than it buys. Open `suggestion` threads never block a merge.
- A round that found only suggestions is a ready verdict. So is a round that found nothing.
- Never recommend "another full review" on your own. After the author acts, what is unreviewed is the fix, and that is step 3; a full round is the user's to ask for.
- **Name what the round could not check.** A caller in another repository, a path only a running service exercises, a file the API would not serve — when something the verdict leans on went unverified, the `Not checked:` line says so, in both verdicts. When everything that mattered was read, leave the line out; it is not a place for routine disclaimers.
- Report a 422, a dropped finding or a one-at-a-time fallback only if it actually happened. Silence is the normal case.
- If step 1 asked about a diverging checkout and the user chose to go on, add one line above the verdict saying the review covers the pushed state only, and name what was left out — the dirty paths, or the local SHA. A merge verdict is worth less to a reader who cannot tell it was given without the newest local work.

## Language

- Discussion with the user — the language they write in, or the chat language configured by the user, if one is defined.
- Comments posted to the PR — always English.

## Extra context

If the user passed anything along with the invocation — a PR number, an area to focus on, a specific worry — treat it as the scope of the review. A request for a full or final pass is the exception: it picks the round, as step 1 says, and narrows nothing. It arrives below; an empty line there means no arguments were given, not that something went missing.

$ARGUMENTS
