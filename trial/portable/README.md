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
| [Docker wrapper](../codex), [smoke test](../smoke), [linked tests](../check-linked) | Check worker isolation and issue selection | Host login, Docker image, Linux CLI and disposable seed checkout |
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
```

The profile should print the Strong choice. The plan tests check that a review
keeps every required ticket and prerequisite. The linked test uses disposable
files and stand-ins for the tracker and scheduler. None of these commands starts a
model turn. To use the independent example checks, install the repository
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
git check-ignore .env var/trial/project.json
docker pull node:20
(
  set -e
  cd var/trial/runtime
  test ! -e package || exit 0
  archive=$(npm pack --ignore-scripts --silent @openai/codex@0.180.0-linux-arm64)
  tar -xzf "$archive"
)
trial/codex --version
```

Both local settings files must appear in the ignore check. The worker
version should be 0.180.0. Docker must be running. Use the approved
runtime version for any replacement and repeat the isolation test.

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
the clean Docker image and pass one test without skips. Review both model
settings and the workspace guards before allowing a live turn.

For the optional booking example, follow the [review instructions](../booking-review/README.md).
Run `node trial/receipt-tests.cjs DETACHED_CHECKOUT FULL_COMMIT_ID` against
the same clean copy and exact commit. Both arguments are required on a
fresh Mac because the no-argument shortcut reads earlier local trial results.
Both reviewers refuse checkouts with hidden Git index changes. Use a fresh
detached checkout of the intended commit if a file has been marked
`skip-worktree` or `assume-unchanged`.

## 3. Verify access separately

Use an approved, disposable Linear project named **OpenSymphony Mac Trial**.
Enter its actual project ID and slug ID in `var/trial/project.json`.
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

For a new product, inspect the supplied sources read-only and approve the
stack and exact journey separately. Check a compatible private walkthrough
with `node trial/check-plan.mjs PLAN.md REVIEW.html`. Keep publication manual
for the initial trials. Follow the [linked trial instructions](../linked.md)
for approved work. Launch through `trial/mac` to keep the root project's
configuration separate. Keep staging and production promotions manual.

Before restarting the same control directory with fewer Todo tickets,
stop the runner and [retain completed work](../linked.md#retain-completed-work).
Only move a finished, independently verified Done workspace with no active
processes or leases. Keep the shared ledger in place. The worker guard
refuses to archive threads outside the selected set, so leaving a completed
workspace there can cause repeated cleanup attempts. The linked guide covers
private storage and restoration without overwriting files.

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
