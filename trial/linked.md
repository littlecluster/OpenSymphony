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

## Launch an approved trial

1. Agree the exact journey revision and stack. Manually stage only the approved
   issues in the disposable Linear project. Check the blocking relationships
   and the verified starting commit. Keep other issues out of Todo.
2. Run `trial/mac check`. Compare the displayed Todo list with the approved
   IDs. Do not copy an unexpected ID into the launch command. Use only a
   single approved model profile for the whole run.
3. Use the existing single-issue command for one ticket, or name the complete
   current Todo set for linked work. Replace the examples below with actual
   approved identifiers. Keep blocked tickets in the list if still in Todo.

   ```sh
   trial/mac run permissions_or_data_integrity DEMO-1
   trial/mac run-linked permissions_or_data_integrity DEMO-1 DEMO-2 DEMO-10
   ```

4. The launch list is fixed until shutdown. Stop with Ctrl-C before changing
   it. On restart after a cancellation, name only the remaining Todo issues.
   Keep the cancelled blocker linked. A successful cancellation test requires
   evidence that independent work ran while the dependent issue stayed
   blocked, including after restart. A rejected launch proves neither.

## Release a blocked ticket

1. Stop the launcher. Independently test the prerequisite on the exact commit
   that will start the next ticket. Record the results and commit ID. A Done
   label alone cannot establish that the code works.
2. Put that verified commit on the seed's checked-out `develop` branch.
   Compare `git -C var/trial/seed rev-parse HEAD` with the verification record.
   Replace `null` in the relevant entry with the full 40-character commit ID
   in quotes. Mark the prerequisite Done and retain the blocking link.
3. Check the current Todo set and restart with the remaining IDs. If a
   workspace still has the old version or has local edits, stop and preserve
   it for review. Prepare a clean checkout before retrying. The launcher
   never resets an existing workspace to make the check pass.

The scheduler decides when to try the ticket. Before the run and again
before the model starts, the host rechecks the private settings, the current
Linear project, the ticket's Todo status, the blocking link and its Done
state. It requires the exact verified commit in the seed and the dependent
checkout, including clean product files. Only OpenSymphony's run records
under `.opensymphony/` and `.opensymphony.after_create.json` are excluded
from the file comparison. Changing the private settings requires a restart.
The model never receives the Linear key or the private settings file.

## Host tools

The login command accepts an absolute host executable via `TRIAL_CODEX_CLI`.
The default is `~/.local/bin/codex`. The worker uses Docker from
`/usr/local/bin` or `/opt/homebrew/bin`. For a different disposable seed,
run `TRIAL_SMOKE_TEST=product.test.mjs trial/smoke` with that seed’s single
offline Node test. The default probe is `rooms.test.mjs`.
