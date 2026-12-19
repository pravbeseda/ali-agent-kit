---
name: review-pr-duo
description: Review a pull request twice at once — Claude and Codex, each in its own clean context — then work through everything they posted, and review again whatever that pass fixed. Use when the user asks for a second opinion on a PR, a double review, runs /ali-review-pr-duo, or their instructions say to run it after opening a pull request.
agents: claude-code
---

# Review PR twice

Run `ali-review-pr` twice over the same pull request, on two models that cannot
see each other's reasoning, wait for both, and hand what they published to
`ali-process-pr-comments`. When that pass changes code, it runs another round on
the fixes. This skill reviews nothing itself: it resolves the PR,
answers the one question the reviewers cannot be asked, dispatches them, and gets
out of the way.

> **Not `ali-review-pr`:** that skill is the review. This one runs two copies of it.
> **Only on the user's request.** It spawns a process and publishes to a pull
> request, so it starts when the user asks for it — in the moment, or through a
> standing instruction such as "run it after opening a pull request" — and never
> on the agent's own initiative.

**Run it on pull requests you trust.** The Codex reviewer works unattended, with
the network open and this machine's `gh` credentials, over text somebody else
wrote — a diff, a description, existing comments. On a PR from a stranger's fork
that is content nobody has vetted driving an agent nobody is watching. Step 2
stops and asks before dispatching such a PR; `ali-review-pr` in your own session
is the answer that stays supervised.

## Step 1. Resolve the PR, and settle the one question for both

```sh
gh pr view --json number,headRefOid,headRefName,isCrossRepository --jq '{number: .number, sha: .headRefOid, branch: .headRefName, fork: .isCrossRepository}'
git rev-parse --abbrev-ref HEAD
git status --short
git rev-parse HEAD
```

`gh pr view` without an argument resolves the PR of the current branch; pass the
number explicitly when the user named one. **No PR, no run** — stop, and follow
`ali-review-pr` step 1's own rule about what to say.

**Then settle the checkout question here, before anything is dispatched.**
`ali-review-pr` step 1 stops and asks the user about a checkout that is not the
commit under review. Neither a subagent nor a `codex exec` process can hold that
conversation: one would guess, the other would sit there. So apply that skill's
rule against the output above, and where it says to ask, ask — in the shape it
defines, with the ways forward it offers — exactly once.

**If the user's answer is to stop and push first, the run ends here**; dispatching
anyway would review the state they just said not to review. Otherwise both dispatch
prompts below carry their answer verbatim: an answer settled here and not passed
down leaves each reviewer facing the question it was told not to ask.

## Step 2. Dispatch both reviewers

**A PR from a fork stops here for one question.** `fork` is true, so its branch,
its diff and its description were written by somebody outside this repository, and
the Codex side reads all three unsupervised with the network open. Say that, and
dispatch only if the user says to.

**Check the Claude side's tier before either dispatch.** One `Agent` call on the
top tier, its whole prompt `Reply with the single word OK.` If it comes back saying
the model's usage limit is reached, the Claude reviewer goes out on the next tier
from the start — in the normal order and with the normal round line. Any other
reply: the top tier. The late fallback below is for a limit that runs out during
the review; its forced full round is exactly what this check spares the usual case.

**Check Codex before either dispatch.** The order rule below leaves no room to find
out later: a Codex process that cannot start exits once the Claude side is already
running, and the round quietly ends with one review. Four checks, in this order:

1. **`codex` on the PATH.** If it is not, say so in one line and run the Claude
   side alone. One review is worth more than a stopped run.
2. **The review profile.** The Codex reviewer runs on the `ali-review` profile,
   which holds its reasoning effort and, when the user pinned one, its model:

   ```sh
   sed -n '/^[[:space:]]*\[/q; /^[[:space:]]*[^[:alnum:]_#-]\{0,1\}model[^[:alnum:]_#-]\{0,1\}[[:space:]]*=/p' "${CODEX_HOME:-$HOME/.codex}/ali-review.config.toml"
   ```

   It prints the pinned model — TOML lets the key be quoted, hence the optional
   character on each side — nothing when there is no pin, and an error when the
   file is absent. Never print the file itself: a profile may hold tokens, in the
   `env` of an MCP server for one. Codex runs a missing profile on the base config
   without a word, so this is the only way to know. If the file is absent, drop
   `-p ali-review` from both commands below and carry on.
3. **The model.** A `model` line from that check is the user's pin: drop
   `-m "{model}"` from both commands below, and the profile decides. Otherwise
   take the newest Sol this account is offered — the first one in the catalog by
   `priority`. Sol and not the stronger Astra, whose tokens cost four times as
   much: reviews run often, and on the limits of a subscription.

   ```sh
   codex debug models | node -e 'const { models } = JSON.parse(require("fs").readFileSync(0)); console.log(models.filter((m) => m.visibility === "list" && m.slug.endsWith("-sol")).sort((a, b) => a.priority - b.priority)[0].slug)' 2>/dev/null
   ```

   That slug is `{model}` below. Errors are silenced because Node prints the whole
   catalog, close to a megabyte, along with a parse error. `debug models` is a
   debugging command and its format may change: if this prints no slug, run it
   once more, and if there is still none, say in one line that Codex reviews on
   the top-level `model` of `config.toml`, and drop `-m "{model}"`. That key is the
   fallback and never the first choice, because the Codex app and TUI rewrite it
   to whatever they last picked.
4. **A preflight** on the same profile and model:

   ```sh
   echo "Reply with the single word OK." | codex exec -p ali-review -m "{model}" -s read-only -
   ```

   A non-zero exit — a model the CLI refuses, an expired login — is the failure
   the review itself would have hit: print the error it ended with in one line —
   `ERROR:` from the API, `Error:` from the CLI itself. If the model came from the
   catalog, run the preflight once more without `-m "{model}"`, and when that
   passes, dispatch without it too, saying so. Any other failure: run the Claude
   side alone. On success keep the `model:` and `reasoning effort:` lines of its
   header; they are what Codex actually resolved, and the reviewers line below
   and step 3 name them.

Both publish under the `gh` login of this machine, and each works in a context
that has never seen this conversation.

**Start the background Codex process first, then the Claude subagent — that order,
and no work in between.** A review published before the other reviewer has read the
PR's threads makes that second run a follow-up round with nothing new in it, which
`ali-review-pr` step 3 answers by publishing nothing at all. Both must have started
before either can publish.

**Background means the host's own background execution** — in Claude Code, the
shell tool's `run_in_background` — and not waiting on it here. Run that command in
the foreground and the Claude subagent is not dispatched until Codex has finished
and published, which is exactly the order this rule exists to prevent.

**Both prompts ask for one more thing: the plain-language summary `ali-review-pr`
already writes on every round that read code.** That skill owns when the summary
exists and what it says; the ask here is only to return it, so this run has it to
print. A reviewer whose own rules produced none returns none.

**Both prompts carry a round line of their own, and the same one.** If the user
asked for a full or final pass, it says to run a full round, in those words —
a request left inside free text is one a reviewer can take for an area to focus
on. Otherwise it says to choose the round from the PR's 🤖 threads as usual, and
that this is not a request for a full round. `ali-review-pr` takes a full pass
asked for in any words, so a prompt that leaves the round unsaid lets each
reviewer guess, and the two guess differently.

**No scope from the user means no scope line at all.** Not "the whole PR", not
"the entire diff": a placeholder like that reads as a request for a full round,
and a reviewer that takes it so runs one on every dispatch.

**Codex.** Write the prompt to a file exactly as `ali-review-pr` writes its own
request bodies — its rule for that file, temp dir and literal absolute path alike,
holds here unchanged — then:

```sh
codex exec -p ali-review -m "{model}" - -s workspace-write -c sandbox_workspace_write.network_access=true -c 'shell_environment_policy.set.pnpm_config_verify_deps_before_run="false"' < "{file}"
```

The prompt in that file: use the `$ali-review-pr` skill to review PR #{number},
the user's own scope if they gave one, the round line, the checkout answer from
step 1, and one line saying to ask nothing, to end with the verdict block, and to
return that summary with it.

**The prompt goes through a file, never on the command line.** The user's scope is
free text, and one apostrophe in it — `the parser's error paths` — closes the
quoting and hands the rest of the sentence to the shell.

**Call the file `codex-review-prompt.md`, and nothing derived from the PR.** The
path is the one thing still on that command line, and a branch name is the PR
author's to choose: `pr-$(...)` is a legal ref, and a file named after it puts a
command substitution back into the very command the file was meant to keep clean.
Quote it as above.

**The network flag is not optional.** Codex's `workspace-write` sandbox has no
network, and `ali-review-pr` publishes with `gh api` — without the flag the run
looks like a review that found nothing, and with it the process reaches the whole
network, which is what the fork question above is for.

**Nor is the pnpm one.** pnpm 12 installs before `run` and `exec` whenever it
finds `node_modules` out of date, and this sandbox cannot write to the global
store: pnpm falls back to a store of its own, relinks the user's `node_modules`
onto it, and leaves it without links when the install fails. `ali-review-pr`
already says to bypass pnpm; the flag covers a reviewer that follows the
project's own `pnpm test` instead.

**Claude.** The `Agent` tool on the tier the tier check settled — the top tier,
the strongest model it offers and `fable` as of this writing, unless its limit is
spent — told to invoke the `ali-review-pr` skill on PR
#{number}, carrying the same scope, round line and checkout answer, to ask
nothing, and to return the verdict block it ends with together with that summary.

**The next tier — the model below it, `opus` — only once the top tier's limit is
spent during the review.** A subagent that comes back saying the model's usage
limit is reached has reviewed nothing, so dispatch that same review again on the
next tier. That exhausted limit is the only failure this second dispatch answers
— an empty return, or an error out of the skill itself, is a failed review that
step 3 reports, not a reason to spend the other model on it.

**That second dispatch starts late, so its round line always says: run a full
round, whatever 🤖 threads are already on the PR.** The
order rule above cannot hold for a dispatch that exists only once the first has
come back, and by then Codex may well have published. Without the line the
fallback reads those threads as its own last round, returns nothing pushed since
it, and recovers no second opinion at all. A full round where a narrower one would
have done costs a repeated finding, which `ali-process-pr-comments` turns down as
a settled point; the review that never happened costs the second opinion itself.

Then say in one line which two reviewers are running and in which round, so the
wait is not silent.
For Claude, that line names its tier, and why when it is the next one. For
Codex, it carries the model and reasoning effort from the preflight and where the
model came from — picked from the catalog, pinned in the `ali-review` profile, or
the top-level default.

## Step 3. Wait for both

Do nothing while they work — no partial report, and above all no comment pass on
half the findings. When both are in, print the two verdicts side by side, each
labelled with the model that produced it — Codex's being the one its preflight
reported — the findings are on the PR, not here.

**When the user asked for a full round, say above the verdicts that it was one.**
Each verdict's header names the round its reviewer ran; if one names another round,
say which reviewer it was, since its findings cover less than was asked.

**Then the plain-language summary, whatever the verdicts say.** When the reviewers
disagree, what the change does is exactly the context the user needs to judge which
of them is right; when both say ready, it is the only word on what is being merged.
Print it after the verdicts, in the user's language and to the chat only, never
onto the PR, whose description already answers that question there.
Where both reviewers returned one, print one and add only what the other names and
it does not; two summaries of one change is noise. Where neither did — a round
that verified nothing writes none — print nothing, and go on to step 4 either way,
which is where the threads this run did not touch are dealt with.

**A verdict saying nothing was pushed since the last review is not always
agreement.** When both reviewers ran, the other verdict says which of its two
causes this is: both saying it means the head was already reviewed before this run
and nothing has been pushed since — they are right and the run had nothing to add
— while only one saying it means that one read the other's fresh comments as an
earlier round of its own and reviewed nothing. When one reviewer ran alone there is
no second review to have misread, so it is the first case. Say which, rather than
reporting it as a second opinion.

If one of them failed — a non-zero exit, a subagent that came back empty — say
which one and what it said, and carry on with the other's findings.

## Step 4. Hand over to `ali-process-pr-comments`

Run it straight away, and tell it one thing it cannot work out on its own: **two
independent reviews ran against the same commit, so the same line may carry two
🤖 comments that say the same thing.** Its own rule for several comments about one
topic applies — one decision, both threads.

Nothing else is passed down. The comment pass decides each finding on its merits,
as it always does, and it is the only thing in this run that edits code.

## Step 5. Review the fixes, then stop

The comment pass ends with its close block, and that block decides what happens next:

- **`PASS CLOSED — NOTHING TO VERIFY`** — the run is over.
- **`NEXT: VERIFY THE FIXES` with a SHA on the `Pushed:` line** — those fixes are
  the only code on the PR nobody has reviewed. Go back to step 2 for another round,
  without stopping to ask.
- **`NEXT: VERIFY THE FIXES` with no SHA** — the push failed or never happened.
  The reviewers read what GitHub holds, so another round would review the code
  as it was before the fixes. The run stops on the comment pass's own report.

**A new round asks nothing the first round already asked.** The fork question,
the checkout answer, the tier check and the four Codex checks all carry over
from round one; only the PR head moves, and the reviewers read that themselves.
The user's scope carries over unchanged. **The round line always says to choose
the round from the PR's 🤖 threads, even when round one ran a full pass.** That
full pass has been done, and the code that is new since then is only the fixes.
The late full-round fallback in step 2 still applies.

**After the third round, ask before each further round.** If the third comment
pass changed code again, the run stops before step 2 and asks one question: run
one more round, or stop with the latest fixes unreviewed. That question is asked
before every round after the third. When fixes keep producing findings round
after round, the user should look at what is happening rather than let the loop
spend more.

When the run ends, say in one line how many rounds ran and why it stopped:
a clean pass, a failed push, or the user's answer.

## Language

Conduct the run in the language the user writes in, or the chat language
configured by the user, if one is defined.

## Extra context

If the user passed anything along with the invocation — a PR number, an area to
focus on — treat it as the scope and pass it to both reviewers unchanged. A
request for a full or final pass picks step 2's round line instead. It
arrives below; an empty line there means no arguments were given.

$ARGUMENTS
