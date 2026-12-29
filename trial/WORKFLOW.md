---
tracker:
  kind: linear
  # Leave empty until the disposable project is verified. Stage the approved Todo set manually.
  project_slug: ""
  active_states: [Todo]
  terminal_states: [Done, Canceled, Cancelled, Duplicate]
workspace:
  root: ./workspaces
hooks:
  before_run: |
    exec /usr/bin/env -i PATH=/usr/bin:/bin TRIAL_ISSUE="${TRIAL_ISSUE-}" TRIAL_ISSUES="${TRIAL_ISSUES-}" \
      TRIAL_PROJECT_SHA256="${TRIAL_PROJECT_SHA256-}" TRIAL_LIVE="${TRIAL_LIVE-}" \
      "${OPENSYMPHONY_CODEX_BIN:?Missing isolated worker}" check-start
  after_create: |
    /usr/bin/env -i PATH=/usr/bin:/bin TRIAL_ISSUE="${TRIAL_ISSUE-}" TRIAL_ISSUES="${TRIAL_ISSUES-}" \
      "${OPENSYMPHONY_CODEX_BIN:?Missing isolated worker}" check-workspace || exit 1
    exec /usr/bin/env -i PATH=/usr/bin:/bin GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null \
      GIT_ALLOW_PROTOCOL=file TRIAL_SEED="${TRIAL_SEED:?Set TRIAL_SEED to the local trial repository}" /bin/sh -eu <<'SH'
    case "$TRIAL_SEED" in
      /*) ;;
      *) echo "TRIAL_SEED must be an absolute local path" >&2; exit 1 ;;
    esac
    test -d "$TRIAL_SEED/.git" || { echo "TRIAL_SEED must point to a local Git checkout" >&2; exit 1; }
    git clone --no-local --depth 1 --single-branch --branch develop --no-tags "$TRIAL_SEED" .
    git remote remove origin
    SH
agent:
  max_concurrent_agents: 1
  # The worker cannot close the ticket. Park it after the first run.
  max_runs_per_issue: 1
  max_turns: 1
routing:
  harness: codex_app_server
---

Work only in this issue's local trial workspace. Treat the ticket as a description
of the requested behaviour. Never access credentials, use external services,
change tracker records, push, deploy or alter the rules that check your work.

Ticket {{ issue.identifier }} — {{ issue.title }}
{% if issue.description %}{{ issue.description }}{% endif %}

Demonstrate the requested behaviour with a failing test, make the smallest
change that passes it and rerun the existing checks. Leave the changes here
for independent review. If the task is unclear or blocked, stop and explain why.
Report what changed, which tests actually ran, their results and what remains
unverified. A skipped or empty test run cannot establish success.
