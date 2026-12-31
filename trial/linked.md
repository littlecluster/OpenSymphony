# Manual linked-ticket trial

The launcher has two modes. Both use the same disposable project, one worker
at a time, one run per issue and one turn per run. Neither creates tickets.

## Check the guard offline

Run `trial/check-linked` on the Mac from the repository root. It copies the
launcher to a temporary directory, substitutes a fictional tracker and a
scheduler stub, then exercises the real Git clone hook, reuse hook and worker
guard. No Linear account, Docker container or model session is used.

The check must accept the named set in either order. It must reject missing
or extra issues, an incomplete tracker response, a changed project, unsafe
paths and changed worker limits. In particular, permission for DEMO-10 must
never allow DEMO-1. Rejected checkouts must contain no clone.

The test also simulates a cancelled and a restored prerequisite. It checks
that a missing link, the wrong link, Done without evidence, stale code and
local edits all stop the dependent worker. A clean checkout must pass twice,
once after creation and once on reuse.

## Tell the launcher which work depends on what

Before starting any trial, add a `dependencies` field to the existing private
`var/trial/project.json`. Keep the project ID, name and slug unchanged.
[Confirm the project](portable/README.md#3-verify-access-separately) in
the intended Mac login first. Changing a dependency needs a fresh launch
review and leaves the separate project fingerprint unchanged.
Use `"dependencies": {}` for independent work. The example below is a fragment
for one dependent ticket. Substitute the approved identifiers.

```json
{
  "dependencies": {
    "DEMO-2": { "requires": "DEMO-1", "verified_commit": null }
  }
}
```

DEMO-2 moves the booking. It needs the slot check in DEMO-1. The filter
in DEMO-10 is independent. This trial supports one prerequisite per dependent.
Keep this entry even if DEMO-2 is the only remaining ticket. The private
file records the intended link so losing the link in Linear stops the run.
Only a trusted host operator should edit it.

## Review the exact ticket wording

Keep a private `var/trial/decision.json` on the host. Record the owner's
actual decision, never an example or a feedback note. Use a relative path
under `var/trial/` for both the source plan and the target repository.
The target's `develop` commit must match the seed at preview and launch.
For a new project, leave the target empty until work is authorised. Never
substitute the previous project's seed. The file hash must match the
approved revision. For example, an unapproved record might look like this.

```json
{
  "status": "pending",
  "journey": "Review the list",
  "task_by_issue": {
    "DEMO-1": "permissions_or_data_integrity",
    "DEMO-2": "permissions_or_data_integrity",
    "DEMO-10": "permissions_or_data_integrity"
  },
  "questions": [],
  "target": "seed",
  "revision": "1",
  "source": "planning/list.md",
  "walkthrough": "planning/list-review.html",
  "ticket_by_issue": {"DEMO-1": "JOB-1", "DEMO-2": "JOB-2", "DEMO-10": "JOB-10"},
  "checker_sha256": "<SHA-256 of the reviewed private verifier>",
  "source_sha256": "<the approved file's SHA-256>",
  "approved_by": "<decision maker>",
  "approved_on": "<date>"
}
```

Record `approved` only after a separate journey decision. Keep private
records outside the worker checkout. Changing the status to `withdrawn`
blocks future starts. Stop the scheduler and confirm any active worker
has stopped separately. A file edit cannot recall work already running.

Record each task from the reviewed scope in `task_by_issue` after the
tracker assigns the real identifiers. Use the highest relevant risk when
a task covers several areas. A simple screen can use `routine_implementation`.
If the same screen also saves a slot that two people could claim, record both
parts as `["routine_implementation", "permissions_or_data_integrity"]`.
Select `permissions_or_data_integrity` for preview and launch. The decision
keeps both parts and the launcher refuses the routine choice in either order.

For mixed builder tasks, permissions or data integrity take precedence over
`cross_path_change`, which takes precedence over routine work. Both higher
risk categories require Strong at high effort. The host checks the selection
again on restart. A missing profile, an unrecognised combination or a change
after approval stops the work. The planner still needs to identify the risks
when reviewing the scope. The launcher cannot infer them from the title.

The selected set must share the same resolved task type. A legacy decision without that mapping cannot launch. Reconcile
the decision first. Independent verification needs its own trusted host
or login and cannot run as a task on the builder account.

## Verify each build

The host prepares these checks as part of planning. The owner reviews the behaviour
in the walkthrough. No extra testing request is needed. The [test plan](portable/README.md#plan-the-tests-for-a-new-journey)
links each promise to an actual check. Map each tracker identifier to exactly one
planned ticket in `ticket_by_issue`. At preview and start the launcher checks the
source, review, planned dependencies, verifier and ticket mapping. It gives each
worker only its own public checks and examples. Its first brief includes the
journey, draft, plan fingerprint, planned ticket, any prerequisite and the exact
starting commit. Use that reference to find the reviewed design on the host.
The host checks the checkout independently before the worker starts.
Reconcile older plans before a new launch.
A historical review cannot authorise work.

**Before a build** the independent reviewer prepares a project-specific executable
at `var/trial/verifier`, owned by the operator with mode 0700. Review it and pin its
SHA-256 in the decision. Keep private cases there. Pin and verify any helper files
and tools it uses as well. This is trusted host code. Never copy a verifier from the
worker checkout, execute product code on the host or take commands from a ticket.
Run the product on an isolated fresh copy of the input, without service keys or
real data. Use read-only mounts or a disposable copy and remove temporary services
on exit. Check the baseline and a deliberately broken copy for the intended reason.
Independence and good coverage depend on this review. A file hash alone cannot
establish either.

**After a worker stops** the scheduler calls the verifier through the `after_run`
hook for the current ticket. The hook has a three-minute timeout. A human wait,
a failed worker, changed controls or a failed check leaves the ticket without a new
pass. Starting another attempt invalidates the last result. The scheduler can keep
polling after a hook fails. The host checks the latest saved result separately
before accepting prerequisite evidence or the final journey.

Before using a saved pass for another ticket or the combined journey, the
host checks the stopped worker, successful verification hook, run count,
finish time and token allowance. A blank wait or a request for review is
insufficient. Pending, failed or cancelled work stays blocked. Repeated
fields in a worker's decision file also block the ticket check.

A ticket can still be in Todo when the next poll finds it has used its one
run (two for an approved continuation). The scheduler can record a normal
queued continuation as `preparation_failed`. The host accepts that specific
record only with a matching, settled result. It grants no additional run.

**Before a dependent start** the host follows the whole approved chain.
For A → B → C, C needs current passing results and settled workers for
both A and B. Keep each blocking rule and its separate exact-commit
report. B must have started on the verified commit of A and still refer to
the same passing run. A new question for A or a missing or changed report
holds C until the chain is checked again.

**When a turn ends** the scheduler closes the worker connection and asks
for verification once. The ticket check waits up to five seconds for the
supervisor to confirm Docker has stopped. If it cannot confirm shutdown,
the result stays open. Do not retry the worker or remove the marker to
clear this hold. Check the [recovery steps](portable/README.md) first.

**At assembly** the host stops the scheduler, prepares a clean Git checkout in
`var/trial/candidate` and runs `trial/mac finish COMMIT` with its exact full commit
ID. This command requires every ticket's current proof and reruns the planned
checks including success and recovery on the assembled product. It checks the
approved starting history, current decisions and product files before and after
testing. Both scans also recheck each prerequisite report against the exact
commit used to start the next ticket. A lost or changed report holds the
whole journey even if the application tests passed. The host checks for STOP and rechecks the exact launch approval
again after the final scan, just before saving either completed report.
A failed command keeps the journey open. Save the actual command, outcome
and report. This local result grants no tracker update, approval, merge or deployment.
Read back current tracker state separately before publishing or releasing.

### Verifier contract

The host supplies a JSON object on standard input, including a fresh `run_id`,
`path`, `product_sha256`, `base`, `issue`, `commit` and `checks`. Each check gives an
ID, level and action. The verifier derives the observation independently.
For a worker checkout the commit field is null. At assembly the issue is null.
The working directory is private host state and the environment is cleared.
Use explicit trusted tool paths. Never pass host state or identifying details into
the product. Return one JSON object on standard output, for example

```json
{
  "run_id": "<current run ID>",
  "product_sha256": "<current product fingerprint>",
  "results": [
    {"id": "U1", "status": "pass", "tests": 3, "skipped": 0, "observed": "Only free rooms appear."}
  ]
}
```

Include every requested ID exactly once. Before using a new verifier with a
worker, exercise both request shapes on disposable examples. A ticket request
might ask for `select` and `print`. The final request asks for those **again**
alongside `journey` and `retry`. Rerun all four against the assembled code.
Check that a report with only the last two results is refused, even if both pass.
If the verifier omits a result, keep the product on hold and fix the reporting
problem separately. A broken report alone should never launch a product repair.

Derive counts from the runner. Do not
return a pass on an incomplete or failed test. Use a nonzero exit for a checker
outage. Keep diagnostics private. The host compares exact observations with the
plan and retains `verification-<run_id>.json` outside worker control. A ticket's
`<issue>.latest.json` points to the current passing report. A pending record
blocks progress. When the host reads a saved report for a dependent ticket or
the final build, it checks the plan and each result again. A passing summary
cannot override a failed test, a skip, an empty run or an unexpected observation.
Keep the existing separate prerequisite receipt for the exact
committed version and its ancestry. The planned IDs and checker must match both.

The host compares each ticket's files with its clean starting copy. It records
additions, deletions, content fingerprints and executable permissions in the
private report. At assembly it combines those changes with the approved starting
files and compares the result with the actual candidate, before and after the
tests. A dependent ticket may revise the file it received from a verified
prerequisite. An independent edit to the same file with a different result
requires a reviewed resolution and fresh verification. Changing the prerequisite
run invalidates the dependent result.

Keep the seed clean and leave worker metadata out of the product. If assembly
fails, compare the affected changes with the private reports and rebuild the
candidate from verified files. If the intended result changed, repeat the
affected checks. Older reports without file changes need fresh verification.
Never copy a pass from another run. A file ending in `.pending` is incomplete.
After a stop or withdrawal, preserve it for diagnosis and check the current
authority before trying again.

## When a decision is missing

Run `trial/mac questions` when returning to the Mac. It reads the local
decision without an account, network or worker and shows open questions
first. A check failure or comment can wake the scheduler. Only a recorded
decision can clear the host check for an affected issue.

The host operator records questions manually. Start each approved revision
with a `questions` list in `decision.json`. Check for unresolved decisions
before carrying work to a new revision. Ask once, state what is blocked and
give the recommended choice and trade-off. Keep one entry for all affected
Linear identifiers. Each must appear in `ticket_by_issue`, even when only
one of them is running. Correct a typo before continuing. Use each JSON key
only once in both decision and launch files. A repeated key blocks the
operation, even inside a question. Here is an example

```json
{
  "id": "Q-1",
  "asked_on": "2026-01-02",
  "issues": ["DEMO-1", "DEMO-2"],
  "question": "Which date should both screens use?"
}
```

Keep the affected issues out of Todo while the answer is missing. To run
independent work, preview only the remaining, approved Todo set. When the
owner decides, keep the question and add its `resolution` object with
`answer`, `reason`, `by` and `on` (YYYY-MM-DD). Record the same decision on
the affected issues when approved to do so. Never infer it from a comment
or a test result. Keep new scope outside the launch. Recheck the plan and
acceptance tests, then review a new preview for affected work. Each linked
prompt receives that answer. Other prompts do not.

These are checks before a start. They do not send alerts, stop an active
turn, release a worker budget or move an issue in Linear.

### Resume one cleanly paused issue

The normal limit is one run. If a worker stopped to ask a question before
editing files, keep the same checkout and conversation. Verify the first
run, its question, and the answer recorded by the host. A resumed Codex
conversation receives short continuation instructions. The wrapper also
mounts just this ticket's question, answer and reason read-only at
`/opt/trial-decisions.json`. The host's full records stay outside Docker.

After permission for one continuation, add `"resume_once": "DEMO-1"` to
the host decision with the real ID. Stage **only that issue** in Todo,
then use the normal preview and launch procedure below. Check the
conversation ID in the preview against the recorded first run. A new
launch approval is required. The launcher checks the persisted count
and conversation before each start. The scheduler still owns both.
Neither the launcher nor the operator should edit the run history.

The host saves the original brief in `var/trial/first-ISSUE.json` at the
first start. A continuation can add an answer. Changing the ticket, an
earlier answer, the plan, checks, model, controls or starting version
requires fresh work. If the original is missing, keep the conversation
paused. Never recreate the record from today's ticket.

This allows a second run of the same ticket. It does not allow a third
run, a second simultaneous worker or any extra run for a different issue.
Keep the grant and exact launch approval until the ticket check, saving
any run for retention and final verification under this launch finish. Then archive the launch
record privately, remove `resume_once`, retain the answer, and check the
next preview. The temporary grant applies only to its launch. Changing it
does not invalidate a different ticket's evidence. Changing a relevant
answer makes earlier evidence for that ticket stale. If the checkout has
unverified edits or the original session is missing, stop and investigate.

## Launch an approved trial

1. Agree the exact journey revision and stack. Manually stage only the approved
   issues in the disposable Linear project. Check the blocking relationships
   and the verified starting commit. Keep other issues out of Todo.
2. Run `trial/mac check`. Compare the displayed Todo list with the approved
   IDs. Do not copy an unexpected ID into the launch command. Use only a
   single approved model profile for the whole run.
3. Generate a private preview for the exact Todo set. Use one task profile.
   For a single ticket include just its identifier. Keep blocked work in the
   set while it remains in Todo.

   ```sh
   umask 077
   trial/mac preview permissions_or_data_integrity DEMO-1 DEMO-2 DEMO-10 > var/trial/preview.json
   ```

   Review the title, full text, labels, blockers, estimates, project, commit,
   model, effort and controls against the decision. Check that the selected
   tickets match the approved outcomes. The preview has `authorised` set to
   false. It grants no permissions. After explicit launch permission, the
   trusted host operator saves that exact reviewed snapshot as
   `var/trial/launch.json`, changing only `authorised` to true. Never
   refresh this file automatically from Linear. A mismatch needs review.

4. Use the single-issue command or the linked command for the reviewed set.
   Replace the example identifiers with the actual approved identifiers.

   ```sh
   trial/mac run permissions_or_data_integrity DEMO-1
   trial/mac run-linked permissions_or_data_integrity DEMO-1 DEMO-2 DEMO-10
   ```

5. The launch list is fixed until shutdown. Stop with Ctrl-C before changing
   it. [Retain completed work](#retain-completed-work) before restarting with
   a smaller list. After a cancellation, name only the remaining Todo issues.
   Keep the cancelled blocker linked. A successful cancellation test requires
   evidence that independent work ran while the dependent issue stayed
   blocked, including after restart. A rejected launch proves neither.

## Release a blocked ticket

1. Stop the launcher. Independently test the prerequisite on the exact commit
   that will start the next ticket. Record the results and commit ID. A Done
   label alone cannot establish that the code works.
2. Keep the independent verifier's result on the host as
   `var/trial/DEMO-1.verified.json`, replacing DEMO-1 with the prerequisite ID.
   The checker must produce the report from an actual passing run. Never
   fill it in from the worker's summary. If the checker cannot produce a
   supported report, leave the dependent ticket blocked.
3. Put that verified commit on the seed's checked-out `develop` branch.
   Compare `git -C var/trial/seed rev-parse HEAD` with the verification record.
   Replace `null` in the relevant entry with the full 40-character commit ID
   in quotes. In the same rule, add the reviewed `proof` fields described
   below. Mark the prerequisite Done and retain the blocking link.
4. [Retain the completed workspace](#retain-completed-work) before restarting.
5. Review a fresh preview for the remaining IDs and verified commit before
   restarting. If a
   workspace still has the old version or has local edits, stop and preserve
   it for review. Prepare a clean checkout before retrying. The launcher
   never resets an existing workspace to make the check pass.

### What the trusted checker supplies

The private rule's `proof` contains the original `base_commit`, the
independently reviewed `checker_sha256`, a unique `run_id`, the nonempty
list of required `checks` and the exact `report_sha256`. Agree the cases
before the run. The report cannot change that list. Compare the base, run
and checker against the original host record before approving the preview.
The host also checks that the original base precedes the tested commit
in the seed's Git history. Keep that history available in the seed.

The report is compact UTF-8 JSON with one trailing newline, as written by
Ruby's `JSON.generate`. It includes the same base, checker and run fields,
`format` set to `trial.v1`, the Linear project ID in `project`, and the tested
`commit`. Its `ticket` contains the predecessor's permanent `id`, `identifier`,
`title` and `description`. Its `plan` has the approved `journey`, `revision`,
`source_sha256` and `target`. Include only the resolved `decisions` that
affect the predecessor, in order, or an empty array. The `checks` object
maps every required ID to `pass`. See the disposable example in
`trial/check-linked`. The current gate checks the host record at preview
and again before work. It trusts the host verifier and the approved private
rule. A hash cannot establish that an untrusted author ran the checks.

The scheduler decides when to try the ticket. Before the run and again
before the model starts, the host checks the launch file, decision, source
plan, model, active settings, project, ticket contents and blocking link.
The approved text supplies the worker prompt. The selected ticket must
still be in Todo. Its prerequisite must be Done and independently verified.
Every checkout must have the approved seed commit and clean product files. Only OpenSymphony's run records
under `.opensymphony/` and `.opensymphony.after_create.json` are excluded
from the file comparison. Changing the private settings requires a restart.
The model never receives the Linear key or the private settings file.

## Retain completed work

Keep every ticket still listed in `launch.json` in its original workspace
through `trial/mac finish COMMIT`. Saving a result records what the scheduler
observed. It does not let the final check use a moved current workspace.
If you are starting a smaller launch instead, use the steps below for the
completed tickets that will be left out. A failed save stops the move.

The worker guard refuses to archive a Codex thread once its ticket leaves
the selected Todo set. A completed workspace left in the shared folder can
cause repeated cleanup attempts. Keep the guard and the Todo list intact.
This manual move preserves the files and leaves the thread unarchived.

Stop the runner before changing the approved launch. Confirm the ticket
is Done, the run finished successfully and the checkout matches the
independently verified commit and evidence. Check no process, container or
active lease still uses it. A stopped worker may have a queued continuation
in its record. The command below checks the scheduler finished recording
that run before accepting the continuation. Leave failed, cancelled or
unfinished work in place. Never edit the scheduler record to make it pass.

Before restarting, save the scheduler result while the exact launch is
still approved. This works for a prerequisite, an independent ticket or
the last ticket in a chain. The host writes a private record for that
verification in `var/trial/settled-*.json`. A repeat must match. This
command cannot approve a launch, move a ticket or start a worker.

From the repository root, replace `DEMO-1` with that single completed ID.
Move only its folder, including hidden files, into ignored private storage.
Leave the shared ledger, other tickets and seed in place.

```sh
(
  set -eu
  umask 077
  issue=DEMO-1
  case "$issue" in ''|*[!A-Z0-9_-]*) exit 1 ;; esac
  live=var/trial/control/workspaces
  saved=var/trial/retained
  for part in var var/trial var/trial/control "$live" "$saved"; do
    test ! -L "$part"
  done
  mkdir -p "$saved"
  src="$live/$issue"
  dst="$saved/$issue"
  test -d "$src"
  test ! -L "$src"
  test ! -e "$dst"
  test ! -L "$dst"
  trial/mac save-run "$issue"
  /bin/mv -n "$src" "$dst"
  test ! -e "$src"
  test -d "$dst"
)
```

Check the saved copy against the evidence and record its location privately.
The folder must exist in only one place. The scheduler may remove the
entry for a Done ticket during cleanup. Only a retained folder with the
matching worker and ticket proof can then use the saved result. Current
entries always take precedence. A live folder needs a current entry.
Missing evidence stops the check.
If any step fails or either path is unexpected, stop and inspect both paths.
For inspection read the saved folder in place. Never copy a saved result
into the scheduler ledger or replace an existing workspace. To restore
for inspection, stop the runner and use the same path checks with
`src="$saved/$issue"` and `dst="$live/$issue"`, omitting the save command.
Return the unchanged folder to storage before restarting.

## Host tools

The login command accepts an absolute host executable via `TRIAL_CODEX_CLI`.
The default is `~/.local/bin/codex`. The worker uses Docker from
`/usr/local/bin` or `/opt/homebrew/bin`. For a different disposable seed,
run `TRIAL_SMOKE_TEST=product.test.mjs trial/smoke` with that seed’s single
offline Node test. The default probe is `rooms.test.mjs`.
