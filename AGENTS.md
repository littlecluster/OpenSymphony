# AGENTS.md

## Mission

Build OpenSymphony as a Rust implementation of the Symphony service specification using OpenHands agent-server for execution and FrankenTUI for the optional terminal UI.

This repository is an orchestrator. It is not a chat app, not a general workflow engine, and not a thin wrapper around OpenHands.

## Explaining work

Write for a junior developer turning prototypes into production code. Keep explanations short and use plain English. Define unfamiliar terms when they first matter.

- Start with what the user will see and why it matters. Use an example from the product when helpful.
- When a decision is needed, recommend an option, explain its main trade-off and say who needs to decide.
- When reporting results, say what you actually tested, what happened and what remains unverified. Show how to check the result and explain any remaining risk.

## Planning a product from prototypes

- Start with the repositories the developer supplies. Discover user paths across them before asking the developer to choose a stack or write a brief. Distinguish what you ran, what you found in code and what you inferred. Flag gaps and conflicting evidence.
- Size the work using the ticket rules below before generating or revising the walkthrough. The developer approves a journey. Codex proposes the ticket boundaries and dependencies.
- Give each path a stable ID. Generate a local HTML walkthrough with the steps, sources, proposed changes, tests, open questions and a feedback box under each path. Let the developer copy one planning prompt containing the product, draft revision and comments by path ID.
- Keep each question, choice and test in the versioned plan so the HTML and any future pen workbook can use the same source. Give each workbook page a visible reference that maps back to the project, journey, revision, source SHA-256, section ID and original page. A single annotated page must be identifiable even if the page order changes.
- Treat typed and handwritten feedback as proposed edits only. Match it to the original, check the current draft, skip duplicates and flag stale or unclear notes. Show how you interpreted handwriting. Preserve unrelated decisions and rebuild the review with a new revision and a change summary. Keep approval and agent controls separate from feedback. Ticket publication and execution require explicit approval of a named journey and revision.
- Use [the Mac trial model policy](trial/model-policy.yaml) for the disposable trial. Use **Strong** with high effort for discovery, stack choices, conflicting evidence, independent verification and changes affecting several paths, permissions or data integrity. Use **Standard** with medium effort for clear, isolated changes. Rebuild HTML without a model call where possible. Record usage. The trial starts without a model allowlist or AI spending cap. Respect any configured limits and stop if a required profile is unavailable.
- Use [the isolated launcher](trial/portable/README.md) for the Mac trial. Keep workflow changes separate from product tickets. Test the running journey against the approved plan in a fresh session. Record expected and observed results, test counts, skipped checks and an exact version. Missing, empty or stale evidence blocks completion. Compare the owner's time spent finding and explaining mistakes with similar work done directly in Codex.

### Test every product journey by default

Plan and run the checks without waiting for a reminder. Use the same standard for direct work and scheduled work. Before building, create the [test plan](trial/portable/README.md#plan-the-tests-for-a-new-journey) alongside each walkthrough and run `node trial/check-plan.mjs PLAN.md REVIEW.html`. Link each promise to a ticket, action and expected result. Include the following where the behaviour lives.

- Test individual rules with normal, invalid and boundary inputs. Test real connections such as the API and database together using disposable data. Give a specific reason in the plan for each layer that does not apply. Include at least one focused check per ticket.
- Independently replay the whole journey on the combined build through the actual browser, command or API. Cover success and the most important failure and recovery. Confirm lasting effects and forbidden outcomes separately, such as a duplicate booking or someone else's details becoming visible. Test user-facing screens in a browser. Use realistic storage for persistence, concurrency and permissions.
- Have an independent verifier prepare the trusted checks outside the product before implementation. Keep extra examples private. Prove a meaningful failure before fixing it, retain the regression and rerun affected existing paths. A worker may add tests. Changes that weaken a test or change trusted checks need separate review.
- Use [the host verification steps](trial/linked.md#verify-each-build) automatically. Require fresh ticket results before releasing dependencies. Run `trial/mac finish COMMIT` on the assembled candidate before claiming the journey works. If any evidence is missing, skipped, stale, disputed or failed, keep the work open and explain the failed example plainly. Never infer success from a worker summary, a green build or a silent checker.

### Size product tickets before review

Use **Strong with high reasoning effort** for ticket planning (`decompose_tickets`). Use the fewest tickets that each deliver one observable outcome a worker can reasonably build and prove in its allowed run. There is no target count. Apply Ponytail twice.

1. **Simplify the journey.** Check what already works in the supplied version. Reuse existing code and platform features. Remove speculative work. Expose missing prerequisites and their cost. Never drop agreed behaviour or safety checks to fit a ticket.
2. **Challenge the breakdown.** Split distinct outcomes, unrelated risks, work that cannot reasonably fit one run or failures that would be hard to isolate. Merge pieces that need each other to demonstrate anything or add a handoff without a useful result. A screen, server and database change can belong together. Keep tests, authorisation, data protection, accessible interaction, error handling and recovery with the behaviour they protect. A fresh reviewer verifies each result and the combined journey as conditions of completion.

In the HTML show the count, scope of this run and the reason for each dependency. Link only genuine prerequisites. List order alone creates no dependency. Give each proposed ticket a stable ID and answer these questions in plain English.

1. What will work, starting from which verified inputs?
2. How can someone demonstrate it before a later ticket exists?
3. What becomes harder to prove or diagnose if we combine it with its neighbour?
4. Why keep its parts together, and why should they fit a single run?
5. What might break, and which check would catch it?

Check all agreed paths and failure cases have an owner and an expected result. Redraw weak boundaries before review. Recheck before publication. Hold affected work if prerequisites, scope or evidence are unclear. Only verified prerequisite results present in the starting version count. Cancellation never unlocks a successor. Revise the plan for approval if a split changes the approved work.

After each journey record rework, runs that could not finish, tickets that needed later work to be testable, needless dependencies and time spent waiting. Compare owner diagnosis minutes and send-backs with direct Codex work. Use these results to improve the next breakdown.

## Authority order

When sources disagree, use this order:

1. upstream `openai/symphony` `SPEC.md`
2. pinned OpenHands SDK agent-server docs and the wire-contract notes in `docs/websocket-runtime.md`
3. this repository's `docs/`
4. the task file currently being implemented
5. local code comments and tests

Do not silently invent behavior when the upstream spec or chosen integration contract is explicit.

## Hard invariants

### Orchestration

- The Rust orchestrator is the sole authority over scheduling state.
- Workers report events and outcomes to the orchestrator.
- No background task may mutate scheduling state except through orchestrator-owned commands or messages.
- Tracker polling remains required even though agent runtime updates use WebSockets.

### Workspace safety

- Every issue maps to exactly one sanitized workspace key.
- Workspace paths must remain inside the configured workspace root.
- The agent runtime must execute with `cwd == issue_workspace_path`.
- Never run agent code in the orchestrator repository root, temp root, or an unsanitized path.

### OpenHands integration

- Target the SDK agent-server HTTP and WebSocket contract.
- Do not implement against `openhands serve`.
- Do not implement against the web-app Socket.IO protocol.
- Operations are REST. Runtime streaming is WebSocket.
- The WebSocket readiness barrier is the first `ConversationStateUpdateEvent`.
- Always reconcile events after WebSocket readiness and after reconnect.
- Harness interrupts for OpenHands-backed runs use
  `POST /api/conversations/{conversation_id}/interrupt` as the primary
  mid-turn stop request. Use `POST /api/conversations/{conversation_id}/pause`
  only as an older-server fallback when `/interrupt` is unavailable, and record
  that fallback in diagnostics. Report acknowledgement only after
  attach/reconcile observes a stopped state such as `paused`, or after the
  configured timeout path records a timeout diagnostic.
- One OpenHands conversation is reused per issue by default.
- A fresh conversation gets the full workflow prompt. A resumed conversation gets continuation guidance only.
- Local MVP uses one local agent-server subprocess shared across issues, not one server per issue.
- Local MVP does not require Docker per workspace.
- OpenHands subscription credentials are feature-gated behind
  `openhands-subscription-credentials`. In `openai_subscription` mode, workflow
  config stores environment-variable names and credential-bootstrap metadata
  (`auth_directory_env`, `auth_method`, `open_browser`, `force_login`), while the
  conversation request resolves only the short-lived access token reference and
  optional account identity header. Do not persist raw OAuth tokens, refresh
  material, or resolved account identifiers in manifests or debug output.

### Tracker contract

- The orchestrator reads Linear directly.
- Tracker writes are done by agent-side GraphQL helpers and checked-in query assets unless a future operator API explicitly documents otherwise.
- Scheduler correctness must not depend on agent-side tracker writes succeeding.

### UI separation

- FrankenTUI is optional.
- The daemon must remain correct without any UI attached.
- The UI consumes the control-plane snapshot and event stream only.
- UI code must not reach into orchestrator internals directly.
- Graph-visualization work (knowledge graph, task graph arrows) iterates
  against the shared fixtures and desktop `?fixtures` workbench described in
  `docs/graph-view.md` ("Graph visualization workbench"). Do not recreate
  ad-hoc demo data; extend `packages/graph/src/viz-fixture.ts` and
  `packages/api-client/src/graph-viz-demo.ts` instead, and keep the scene
  math covered by `packages/ui-core/__tests__/knowledge-graph-scene.test.ts`
  (including the THREE.js projection-parity test).

### CLI surface

- `opensymphony run` is the real local orchestrator entrypoint.
- `opensymphony daemon` is demo-only and exists for smoke tests or UI-focused development.
- When documenting, validating, or operating the system, prefer `opensymphony run` unless the task is specifically about the demo control-plane publisher.
- `opensymphony app` and the visible alias `opensymphony desktop` are the
  lazy desktop bundle installer/launcher path. They must remain separate from
  the execution-plane `opensymphony run` entrypoint.
- The desktop launcher caches verified bundles under
  `~/.opensymphony/desktop/<version>/` and uses a bundle manifest containing
  version, platform, architecture, relative executable path, and executable
  SHA-256 checksum. Local materialization must not add Tauri, npm, or platform
  desktop build dependencies to the default Cargo install.
- `opensymphony memory export-okf --visibility public|private [--output DIR]`
  exports a directory OKF bundle. Public export skips private concepts, runs
  public redaction checks through OKF lint, stages output before promotion, and
  requires the output directory to be new or empty.
- `opensymphony memory import-okf <bundle-root> [--force]` imports a
  repo-contained, non-overlapping directory OKF bundle into the configured
  memory root while preserving unknown concept types and frontmatter fields. It
  preflights target conflicts before copying and does not overwrite existing
  Markdown files unless `--force` is supplied. Import is not transactional after
  preflight: a write or reindex failure can leave already-copied Markdown files,
  so document recovery guidance in `docs/memory.md` when changing this path.

## Design rules

### Keep boundaries explicit

Preferred crate and trait boundaries:

- `opensymphony-domain`
- `opensymphony-workflow`
- `opensymphony-workspace`
- `opensymphony-linear`
- `opensymphony-openhands`
- `opensymphony-codex`
- `opensymphony-acp`
- `opensymphony-orchestrator`
- `opensymphony-control`
- `opensymphony-cli`
- `opensymphony-tui`
- `opensymphony-testkit`

Add new crates only when there is a clear ownership boundary.

OpenSymphony publishes as a single `opensymphony` crate. The `crates/opensymphony-*`
directories are internal source-module boundaries, not independently packaged
Cargo crates. They should be included from the root crate with `#[path = ...]`
module declarations and should not have their own `Cargo.toml` files or appear
as `[workspace].members` unless the user explicitly approves splitting the
project into multiple published packages.

### Prefer actor ownership over shared locks

The orchestrator should own mutable runtime state in one async task.

Use channels and message passing for worker reports, retries, and control-plane publication.

Avoid spreading `Arc<Mutex<...>>` through the daemon.

### Keep the WebSocket client resilient

The runtime client must:

- connect after conversation creation
- wait for readiness
- reconcile the REST event backlog
- deduplicate by event ID
- preserve timestamp order
- reconnect with bounded exponential backoff
- refresh cached state after reconnect

### Keep harness capability discovery public

- Public harness metadata belongs in `opensymphony-gateway-schema::capability::HarnessCapability` and the `/api/v1/capabilities` response.
- Use stable harness kind strings such as `openhands_agent_server`, `codex_app_server`, `acp`, and `rust_native`; do not expose private adapter type names to clients.
- Concrete harness adapters should implement the domain `HarnessAdapter` capability boundary and keep OpenHands, Codex, or future in-process protocol details inside their adapter modules.
- Future or experimental harnesses may be advertised as unavailable capability entries, but their feature gaps must be explicit.
- When changing harness capability discovery, update gateway schema round-trip tests, the gateway capabilities endpoint test, adapter-boundary tests, and `docs/harness-adapter-compatibility.md`.

The ACP harness uses named profiles through the production `opensymphony run`
worker backend and the retained `opensymphony_acp::SessionHost`. Keep protocol
ownership inside that module and scheduling decisions in the orchestrator.
Persist the selected profile and route for recovery; never replay an uncertain
submission. ACP-only execution must not start an OpenHands server. Public ACP
capabilities distinguish adapter support, profile preflight and negotiated run
support; see `docs/harness-adapter-compatibility.md`.

The local Codex app-server harness uses the `opensymphony_codex` internal module
boundary and is advertised as an available local stdio capability. Keep Codex
app-server launch, JSON-RPC lifecycle, event-normalization, generated-contract,
and benchmark evidence documented in `docs/codex-app-server-harness.md`. The old
`codex-app-server-prototype` Cargo feature has been removed; local stdio harness
capability must stay available in normal builds. Do not advertise hosted worker
pools, remote routing, or loopback WebSocket as production-ready until those
paths have their own hardening evidence.

### Preserve forward compatibility

OpenHands event schemas can evolve. Implement:

- typed decoding for known high-value events
- raw JSON retention for unknown events
- compatibility tests against the pinned version
- version notes in `docs/sources.md`

### Keep OKF memory compatibility local to memory

OKF bundle parsing, legacy capsule mapping, bundle-relative path validation, and
unknown frontmatter preservation belong in `opensymphony-memory`. Keep the
logical bundle layout and migration model documented in `docs/memory.md` and
`docs/specs/okf-memory-spec.md`. Do not move the durable `.opensymphony/memory/` store
to the final OKF layout unless a task explicitly includes that migration.

### Keep memory code intelligence AST-first and fallback-safe

`memory.context --include-code-intel` uses the Tree-sitter provider first for
supported requested Rust paths, then falls back to `CodebaseAnalyzer` for
unsupported languages, parser diagnostics, oversized files, and empty-path
repository summaries. Mixed supported and unsupported requests should keep both
AST evidence and fallback trace visibility without changing the public
`memory.context` contract. The memory MCP server may expose read-only
`code.ast.status`, `code.ast.outline`, `code.ast.symbols`,
`code.ast.references`, `code.ast.query`, `code.ast.context`, and
`code.ast.diagnostics` tools only when `code_intel.enabled` and
`code_intel.ast.enabled` are true. These tools are evidence APIs, not edit APIs:
keep path containment, file/match/capture limits, parser/query-pack/source
citations, and trace output intact. `code.ast.query` is local read-only by
default and becomes admin-gated whenever a memory admin token is configured.
The rendered code-intelligence provider trait and provider artifact types live in
`opensymphony_code_intel`; memory keeps its legacy `CodeIntelIndex` and
`CodeIntelArtifact` compatibility surface as an adapter around the provider
contract and converts provider errors for `memory.context`, but AST/composite
providers must not import memory internals.

### Separate Symphony hooks from OpenHands hooks

Symphony workspace hooks:

- `after_create`
- `before_run`
- `after_run`
- `before_remove`

These are owned by OpenSymphony.

OpenHands hook configuration such as `pre_tool_use` is a separate, optional agent runtime feature. Do not conflate them.

## Local safety posture

The local MVP is a trusted-environment mode.

- Expect host filesystem access.
- Expect host process execution.
- Do not overstate isolation.
- Harden later for hosted mode with remote or container-backed workspaces.
- Document risky defaults clearly in `README.md` and `docs/operations.md`.

## Coding standards

- Rust 1.97.1 toolchain
- `cargo fmt` clean
- `clippy` clean under repo lints
- explicit error enums with context
- structured logs, not ad hoc print-only debugging
- `tokio` cancellation handled deliberately
- serde models for all external payloads
- integration code isolated inside `opensymphony-openhands`
- no direct OpenHands protocol types leaking into orchestrator core types

### Validation before pushing

Keep OpenSymphony-specific checks here. `opensymphony update` refreshes the
shared push skill from `OpenSymphony-template`.

- Always run `git diff --check`.
- For Rust changes, run `cargo check --locked`, the relevant
  `cargo test --locked` cases and `cargo clippy --locked --all-targets -- -D warnings`.
- For frontend or TypeScript changes, run `npm run type-check` and the focused
  Jest tests and builds for the affected packages.
- For documentation-only changes, run the relevant parser or linter, or
  explain why `git diff --check` is sufficient.

### Developer build acceleration

The Rust bindings and native LadybugDB library must use the same release.
The workspace pins `LBUG_VERSION=0.23.1`. Use `cargo check`, `cargo test`
and `cargo clippy --all-targets -- -D warnings`. For reproducible offline
builds set `LBUG_LIBRARY_DIR` and `LBUG_INCLUDE_DIR` to the verified static
library and headers. Keep the offline v3 extractor outside the product package.
For any release version bump, keep the root crate and desktop app metadata in
lock-step before tagging or publishing, including `apps/desktop/package.json`,
`apps/desktop/src-tauri/Cargo.toml`, `apps/desktop/src-tauri/Cargo.lock`, and
`apps/desktop/src-tauri/tauri.conf.json`; verify the parity guard with
`npm run package:release --workspace=@opensymphony/desktop -- --dry-run`.

## Required tests by subsystem

### Workflow and config

- front matter parsing
- strict template rendering failure modes
- env indirection
- extension namespace validation
- path normalization

### Workspace

- identifier sanitization
- containment checks
- hook timeout handling
- create and reuse semantics
- terminal cleanup behavior

### OpenHands runtime

- conversation create payload
- event send and run trigger
- WebSocket readiness
- event reconciliation
- out-of-order event ordering
- reconnect and replay
- terminal `execution_status` detection
- conversation reuse and reset paths

### Orchestrator

- candidate sorting
- active vs terminal reconciliation
- bounded concurrency
- normal continuation retry
- failure backoff
- stall detection
- restart recovery

### Control plane and TUI

- snapshot derivation
- control-plane API serialization
- no daemon mutation from UI
- pane layout state
- log and event rendering

## Change-management rules

When changing behavior in any of these files, update the corresponding docs in the same change:

- `docs/architecture.md`
- `docs/configuration.md`
- `docs/openhands-agent-server.md`
- `docs/websocket-runtime.md`
- `docs/workspace-and-lifecycle.md`
- `docs/linear-and-tools.md`
- `docs/operations.md`
- `docs/testing-and-operations.md`

When changing milestones or task sequencing, update `docs/implementation-plan.md`.

When changing the pinned OpenHands assumptions, update `docs/sources.md`.

## File map

- `README.md`: project summary and implementation path
- `docs/architecture.md`: runtime architecture
- `docs/specs/symphony-spec-alignment.md`: upstream spec mapping
- `docs/openhands-agent-server.md`: agent-server integration choices
- `docs/codex-app-server-harness.md`: local Codex app-server stdio harness,
  launch contract, JSON-RPC lifecycle evidence, and benchmark results
- `docs/websocket-runtime.md`: wire contract and recovery behavior
- `docs/workspace-and-lifecycle.md`: workspace ownership and hooks
- `docs/linear-and-tools.md`: Linear integration and GraphQL helper assets
- `docs/memory.md`: project memory capture, LadybugDB indexing, documentation sync,
  and archive guard design
- `docs/code-intelligence.md`: agent and operator workflow for AST-backed code
  intelligence
- `docs/ui-frankentui.md`: operator UI design
- `docs/repository-layout.md`: crate ownership
- `docs/deployment-modes.md`: local MVP and hosted follow-on
- `docs/installer-and-distribution.md`: future signed installer, component
  selection, update, and LadybugDB runtime packaging strategy
- `docs/configuration.md`: target repo bootstrap and runtime config
- `docs/waiting-and-service-tiers.md`: when model-backed runs start, Codex service
  tiers, usage accounting and limits
- `docs/operations.md`: doctor, rehydration, diagnostics, packaging, and local ops
- `docs/testing-and-operations.md`: test strategy and validation layers
- `docs/tasks/`: issue-ready implementation work items

---

## AI PR Review Overlay

This repository uses an automated AI PR review system. The active provider is
recorded under `Automated AI PR review` in `WORKFLOW.md`: the OpenHands PR
Review plugin, Codex code review (see `docs/codex-code-review-setup.md`) or
Claude Code review (see `docs/claude-code-review-setup.md`).

### How it works

- OpenHands provider: the `.github/workflows/ai-pr-review.yml` workflow runs
  on PR events using the OpenHands PR review plugin with repository-specific
  guidance
- Codex provider: the Codex GitHub integration reviews PRs on open and on an
  exact `@codex review` comment, applying the `## Review guidelines` guidance
  in the closest `AGENTS.md`
- Claude provider: `.github/workflows/claude-code-review.yml`, installed in
  target repositories by `init` or `update --code-review claude`, reviews PRs
  on open and on the `review-this` label with a Claude subscription token. Its
  source is `crates/opensymphony-cli/src/claude_code_review.yml`
- Every PR receives one clean full-PR scan for the current head and at most eight
  scans total when automated review is active. Stop on a clean no-issues or 👍
  result for that head. A new head after CI or review remediation needs
  a new scan within the limit. After scan 8, use
  exact-commit local review instead of scan 9.
- Reviews focus on correctness, security, and maintainability
- Automated review never counts as a human approval. Manual landing is the
  default. On opted-in projects the trusted workflow may squash eligible
  same-repository PRs into `develop` after a clean, verified Codex review
  and required checks for the same SHA. Follow the
  [operator guide](docs/review-gated-auto-merge.md) and the readiness procedure
  in `WORKFLOW.md`. Preserve human holds and keep promotion manual.

### Repository-specific review guidance

The `.agents/skills/custom-codereview-guide.md` file contains project-specific rules:

- Async/concurrency safety (locks, cancellation, blocking operations)
- Error handling patterns (explicit enums, context-rich errors)
- Workspace safety (path containment, sanitization)
- WebSocket resilience (reconnect, reconciliation)
- State machine correctness
- Forward compatibility (serde patterns)
- Testing requirements

### Evidence requirements

Substantive PRs should include an `Evidence` section showing:
- Test output for behavior changes
- Benchmarks for performance changes
- Usage examples for new features
- Reproduction case and verification for bug fixes

### Triggering review

With the OpenHands or Claude provider, the AI review runs automatically on:
- PR opened (non-draft, same-repo)
- PR marked ready for review
- `review-this` label added

When remediation changes the head after a non-clean scan, an additional scan
(up to scan 8) is explicit: remove any existing `review-this` label and add it
again. Ordinary pushes do not trigger another scan, and a clean scan is not
re-triggered.

With the Codex provider, the initial review runs automatically on PR open;
request a needed post-remediation scan, up to scan 8, by posting a comment that
is exactly `@codex review`. Do not re-trigger a clean scan.
Never mention
`@codex` with any other text (it starts a cloud task billed to general Codex
usage, outside the orchestration), and never ask Codex to fix or push changes.
