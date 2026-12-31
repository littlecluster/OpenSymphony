# Set up a private Mac trial from the public fork

Use a clean checkout of the reviewed fork on an Apple silicon Mac. Run the
commands from the repository root. Start with a trusted, disposable product
and fictional data. Keep reusable code in the fork and private product files
in a separate repository. Use a separate checkout per project.

**One trusted project per Mac account.** All trial checkouts in the same Mac
account mount the same writable Codex profile. It contains the worker login
and session history. A worker can read or change that profile and can reach
the network during live work. Use a different Mac account and a fresh login
for unrelated projects. Never use this setup for untrusted code or real
customer data.

## What travels with the fork

| Shared files | Purpose | Supply privately |
| --- | --- | --- |
| [Planning rules](../../AGENTS.md), [plan check](../check-plan.mjs) | Size tickets and check a walkthrough against its source | Prototype repositories, product plan, review HTML and approvals |
| [Launcher](../mac), [workflow](../WORKFLOW.md), [settings](../config.yaml), [model choices](../model-policy.yaml) | Start only approved work with a selected model and effort | Local Linear binding, key, model access and verified starting commit |
| [Docker wrapper](../codex), [runtime check](../runtime.rb), [smoke test](../smoke), [linked tests](../check-linked) | Check the exact worker software, isolation and issue selection | Host login, Docker image, Linux CLI, reviewed runtime.pin and disposable seed checkout |
| [Independent browser checks](../booking-review/README.md), [receipt tests](../receipt-tests.cjs) | Exercise the fictional booking contract on an exact copy | Product fixture creator, server, test data, headless browser and approval record |
| [Scheduler](../../docs/linear-and-tools.md) and its Rust tests | Require completed blockers before dispatch | Actual project links and proof the next checkout contains verified work |

The booking checks are examples for one product. Other products need their
own expected results and fixtures. Generated plans, readiness records,
screenshots, logs, local patches and test databases stay private. The
readiness workbook and trial history are local working documents.

## 1. Check the software before connecting accounts

Install Git, [Rust](../../docs/prerequisites.md), Ruby, Python 3.11 or newer
with SQLite, Node 20 with npm, Docker and the host Codex CLI. Use the
fork's locked build so the launcher gets its own scheduler. The stock
`opensymphony init` wizard fetches a product template. This trial uses
its own control directory and does not require that wizard.

```sh
cargo build --locked --bin opensymphony
trial/mac profile decompose_tickets
node --test trial/check-plan.test.mjs trial/booking-review/checkout.test.cjs
trial/check-linked
/usr/bin/ruby trial/check-runtime.rb
```

The profile should print the Strong choice. The plan tests check that a review
keeps every required ticket and prerequisite. The linked test uses disposable
files and stand-ins for the tracker and scheduler. The runtime test substitutes
a recorder for Docker. It checks a matching pair twice and rejects changed
files or images before launch. None of these commands starts a model turn.
To use the independent example checks, install the repository
dependencies with `npm ci` in the clean checkout and install the matching
Chromium with `npx playwright install chromium`.

## 2. Prepare disposable files

Keep the Mac awake. Use trusted tools and an approved network for the
downloads. These commands create private directories and skip existing
settings. Never overwrite another product's state.

```sh
umask 077
mkdir -p var/trial/tmp var/trial/runtime var/trial/control/workspaces
test -d var/trial/control/.git || git init -b develop var/trial/control
test -e .env || cp trial/portable/.env.example .env
test -e var/trial/project.json || cp trial/portable/project.example.json var/trial/project.json
git check-ignore .env var/trial/project.json var/trial/runtime.pin var/trial/approved-project.sha256
(
  if test -S "$HOME/.docker/run/docker.sock"; then
    export DOCKER_HOST="unix://$HOME/.docker/run/docker.sock"
    unset DOCKER_CONTEXT
  fi
  docker image inspect node:20 >/dev/null 2>&1 || docker pull node:20
)
(
  set -e
  cd var/trial/runtime
  test ! -e package || exit 0
  archive=$(npm pack --ignore-scripts --silent @openai/codex@0.180.0-linux-arm64)
  tar -xzf "$archive"
)
trial/codex inspect-runtime
```

All four private paths must appear in the ignore check. With Docker running,
`inspect-runtime` prints a candidate image ID and a fingerprint of all the
mounted Codex files. It cannot approve them or start a container.

On a trusted host compare the candidate with the reviewed installation.
For a new installation check the Linux ARM64 image ID against the official
Node image's platform manifest and the unpacked files against the published
npm archive and its integrity value. Keep the sources and results privately.
Tags can change. If the origin is uncertain, stop before using the worker.

Only after that review, save the exact output line with the first word
changed from `candidate-v1` to `reviewed-v1` in `var/trial/runtime.pin`. Use a
regular file owned by the operator with mode `0600` and one final newline.
Do not regenerate it automatically. Run `trial/codex --version` and expect
`0.180.0`. The wrapper checks the pair on every invocation, including
resuming a session, before mounting any login or project data. It runs the
checked image by ID with pulling disabled. A missing pin or a mismatch
stops launch. For upgrades, stop existing work, review the new
pair and repeat the isolation test. Keep the installation unchanged while
workers run. This check assumes a trusted Mac account and Docker service.

Never switch an active project back to an older launcher in place. Earlier
versions can ignore STOP or a withdrawn launch. Keep the stopped installation,
decisions, usage and evidence intact. For diagnosis, use a separate offline
copy without project settings, credentials or a signed-in worker. Require a
reviewed fix and a fresh approval before returning to live work.

Keep every workspace in the current launch in place through
`trial/mac finish COMMIT`. Before a restart with fewer tickets, follow
[Retain completed work](../linked.md#retain-completed-work).

On Macs with multiple accounts the wrapper prefers the current user's
Docker Desktop socket, including during tests with a temporary home.
The system socket can point to the last account that started Docker.
The wrapper does not change Docker settings or share the socket with workers.
Check the reviewed image in **each login** before connecting Linear. When
an account lacks the image, ask the operator for that exact version. On a
trusted Mac the operator can save the image by its full reviewed ID with
`docker image save` and no tag. Verify the archive and its source before
loading it in the other login. Never copy a home directory or runtime pin.
Repeat `inspect-runtime` there and stop on a mismatch. A matching image
alone cannot approve Codex files or a live run.

Set `APP_SOURCE` to an approved local Git checkout with the verified product
commit on `develop`. Clone only committed work and compare the printed
commit ID to the approved version. An existing seed stays untouched.

```sh
test -e var/trial/seed || git clone --no-local --single-branch --branch develop "$APP_SOURCE" var/trial/seed
git -C var/trial/seed rev-parse HEAD
trial/smoke
```

The offline smoke test runs the seed's `rooms.test.mjs` by default. For
another product supply its one-test Node probe with
`TRIAL_SMOKE_TEST=example.test.mjs trial/smoke`. The probe must run in
the clean Docker image and pass one test without skips. The smoke check
runs each profile with its own temporary home twice. On restart it checks
that each profile can read only its own marker, with no external address
or IPv4 route. It also checks that fake GitHub and deployment credentials stay
outside both workers. The check uses temporary profiles and no real keys.
Real logins and live service restrictions still need separate
checks. Review both model settings and the workspace guards before a live turn.
An offline app server without a launch record must use a disposable profile
created by the smoke check. The wrapper rejects the normal login and
redirected folders. A direct live comparison needs its own authorised route.

For the optional booking example, follow the [review instructions](../booking-review/README.md).
Run `node trial/receipt-tests.cjs DETACHED_CHECKOUT FULL_COMMIT_ID` against
the same clean copy and exact commit. Both arguments are required on a
fresh Mac because the no-argument shortcut reads earlier local trial results.
Both reviewers refuse checkouts with hidden Git index changes. Use a fresh
detached checkout of the intended commit if a file has been marked
`skip-worktree` or `assume-unchanged`.

## 3. Verify access separately

Give each product its own approved disposable Linear project and private
setup. Enter its ID, exact name and slug ID in `var/trial/project.json`.
Keep existing installations unchanged until the owner checks the project.
The following command displays the identity and a proposed fingerprint.

```sh
ruby -rjson -rdigest -e '
  project = JSON.parse(File.read("var/trial/project.json"))
  identity = JSON.generate(%w[id name slugId].map { |key| project.fetch(key) })
  puts identity, Digest::SHA256.hexdigest(identity)
'
```

Compare all three values with the approved project in Linear. If they
match, the operator saves just the second line, with one final newline,
in a new owner-only file `var/trial/approved-project.sha256` (mode 0600).
Never derive approval automatically. On repeat setup, leave the file alone.
If it is missing, unsafe or different, stop and check the project with
the owner. Keep this file and the settings outside worker access.
This choice only identifies the project. Each launch still needs approval.
Use an empty `dependencies` object only for independent work. For a dependent
ticket, record its approved links and required evidence using the
[linked trial instructions](../linked.md) before launching it.
Put one Linear key in `.env` with the minimum read access needed to see
the trial project and issues. Keep both [settings](project.example.json)
and [key](.env.example) examples unchanged. Never paste a key
into a command, public issue or review log. The host checks and scheduler
need it. The Docker worker uses its own Codex login.

```sh
TRIAL_CODEX_CLI="$(command -v codex)" trial/mac login
trial/mac check
```

Sign in with the intended account. The worker can access this dedicated
login and can reach the network during live runs. Treat product code and
hooks as trusted inputs. Keep release credentials and unrelated data away
from the worker. A missing login or a project mismatch must stop launch.
A matching project and the expected Todo list must be visible before work.

### Withdraw a running trial

From the repository root, create the host stop flag with
`touch var/trial/STOP`. Keep it in place. The host checks for this flag
during the worker process and again before accepting results. If the
reviewed launch file changes during work, the wrapper also asks Docker
to stop that attempt. Never edit a launch file to resume a stopped job.

A separate process watches for the launcher exiting unexpectedly. It stops
only the named container for this attempt. The host keeps its name in
`var/trial/active-worker` until shutdown. While that file remains, a new
start and verification are blocked. If the file survives a crash, confirm
that the process and named container have gone before archiving the file.
Keep STOP in place during recovery.

Check that the worker and its container actually exited. If Docker or the
host failed, keep the job on hold until you can account for both. Check
the tracker and any external effects separately. Stopping cannot reverse
earlier actions or establish the final cost. Keep partial edits separate.
Starting again needs a new review, the original usage record and explicit
permission. A stop flag in one checkout does not stop another checkout.

### Start with a read-only walkthrough

For a new product, record each supplied commit and the destination repository
and branch. Read the file list and source at those commits. Leave installs,
builds, prototype runs, product edits and ticket creation until separately
approved. Keep the walkthrough outside the product. Label what you read,
what you ran and what you inferred. Challenge a design assumption and add a
missing user path with its expected result and one thing that must never
happen. Recheck the sources and destination for changes. Note any help needed.

Record the exact language, framework and storage choices in the reviewed
plan together with the destination. Check both against the owner's decision.
If either is missing or different, stop. Approve the stack and journey
separately. An empty repository still needs permission to create the first
running version, branch, checks and private preview. Record and verify that
starting commit before approving a worker launch.

Before review and again before publication,
[check the planned tests](#plan-the-tests-for-a-new-journey) with
`node trial/check-plan.mjs PLAN.md REVIEW.html`. Keep publication manual
for the initial trials. Generate the private scope preview and record the
separate decision and launch permission using the [linked trial instructions](../linked.md)
for approved work. Launch through `trial/mac` to keep the root project's
configuration separate. Keep staging and production promotions manual.

Before restarting the same control directory with fewer Todo tickets,
stop the runner and [retain completed work](../linked.md#retain-completed-work).
Only move a finished, independently verified Done workspace with no active
processes or leases. Keep the shared ledger in place. The worker guard
refuses to archive threads outside the selected set, so leaving a completed
workspace there can cause repeated cleanup attempts. The linked guide covers
private storage and restoration without overwriting files.

### Plan the tests for a new journey

Give each user promise a stable ID, an existing ticket that owns it and an
observable result. Add this section to the approved plan format. Copy its
bullets into the walkthrough's `test-plan` section as the `points` array of
strings, in order, without the leading `- `. Keep the wording identical.

```md
## Test the journey

<!-- section: test-plan -->

- Promise · P1 · RB-01 · Search by date → Only free rooms appear.
- Unit · P1 · U1 · Give the filter a reserved room → The room is absent.
- Integration · P1 · I1 · Ask the server for rooms → Saved bookings are excluded.
- Promise · P2 · RB-02 · Confirm Oak → One booking is saved.
- Unit · P2 · N/A · The database alone enforces uniqueness.
- Integration · P2 · I2 · Submit two requests for Oak → The database holds one booking.
- Combined journey · P1, P2 · E1 · Independent reviewer · Find and book Oak → The receipt survives refresh.
- Failure and recovery · P2 · E2 · Independent reviewer · Lose the reply and retry → The original receipt returns.
```

Use **Unit** for a rule in isolation and **Integration** for parts working
together. The ticket owns both. For each promise, include both kinds or put
`N/A` in the relevant check ID position and explain why. Every promise needs
a check somewhere. Every ticket needs at least one check it can run on its
own. If neither level applies, add a focused check such as
`- Acceptance · P3 · A3 · Open the receipt → The date is readable.`

Give the combined product a successful end-to-end check and an important
failure and recovery check. Both belong to an independent reviewer. Refer
to one or more promise IDs, separated by commas. Use unique IDs for tickets,
promises and checks, even when comparing without regard to case. Start with
a letter and use only letters, digits, hyphens and underscores. Keep private
test inputs outside the walkthrough.

The default command refuses incomplete plans. For older locked drafts only,
use `node trial/check-plan.mjs --legacy PLAN.md REVIEW.html` to inspect the
old fields. This read-only mode cannot export a test plan.

### Give the host the planned checks

`node trial/check-plan.mjs --json PLAN.md REVIEW.html` prints one JSON object
after the same checks pass. Stop on a nonzero exit. The host must match
`sourceSHA256` and `revision` to the approved plan before using the result.

| Field | Contents |
| --- | --- |
| `schema` | `journey-tests.v1` |
| `sourceSHA256`, `revision` | SHA-256 of the Markdown and the draft number, both strings |
| `requires` | Every ticket ID mapped to its prerequisite ticket IDs, with an empty array for each starting ticket |
| `promises` | Array of objects with string fields `id`, `ticket`, `action` and `expected` |
| `checks` | Array with `id`, `level`, `owner`, `action`, `expected` and `promises` (array of promise IDs) |
| `omissions` | Array with `level`, `promise` (one ID) and `reason` |

The levels `unit`, `integration` and `acceptance` use the ticket ID as owner.
The levels `journey` and `recovery` use `Independent reviewer`. Only `unit` and
`integration` can have omissions. A person still needs to challenge reasons
and expected results. The checker reads data without executing product code.
The host must [verify actual evidence](../linked.md) separately, using the
ticket checks for each prerequisite. On the final build rerun every ticket
check as well as the journey and recovery tests. Exercise both
[verifier requests](../linked.md#verifier-contract) before starting a worker.

## 4. Check a proposed public change

[public-files.txt](public-files.txt) lists the exact paths reviewed for this
package. Review the manifest and checker independently before relying on them.
Use a trusted, up-to-date public base. The checker reads the existing local
Git reference and never fetches, stages, commits or pushes.

```sh
python3 -B trial/portable/check.py --self-test
python3 -B trial/portable/check.py
```

The first command must reject the synthetic private files and sample values.
The second checks all listed working files, any staged changes and every
proposed commit after `origin/main`. Use `--base COMMIT` for another verified
public ancestor. Keep unrelated work out of the proposed branch.

After staging only reviewed paths, run `python3 -B trial/portable/check.py --staged`
and `git diff --cached --check`. Inspect the full staged diff, proposed commit
history, authors and messages privately. Recheck after committing and before
publication. A blocked candidate needs review. Keep private material out of
the manifest even if it is ignored by Git.

This is a narrow path and text check. It cannot recognise every secret,
private note or identifier, assess access controls or attest to all public
history. A pass cannot authorise a push, a merge or a deployment.
