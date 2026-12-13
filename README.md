# dsh-code-factory-skill

A monorepo of [DeepSeek Harness](https://github.com/deepseek-ai) (DSH) skills around one idea: **turn one-off scaffolding into a re-runnable code factory** — a product contract, layered gates that can actually fail, and stop conditions that keep you from automating a loop you don't trust yet.

> Factory = contract + gates + triggers. The template is just material.
>
> Every manager run is an envelope (`run-start` → dispatch/record → `run-end` → `show --md`) that emits four lists: runs, dispatch briefs, issues, evidence. `run-end` refuses a "dispatched" round with no dispatch, `no-action` needs a reason, and `audit` fails on dangling runs, thin briefs or closure without evidence.
>
> One screen shows what is happening: `issues.mjs status --dir <project>` projects the ledger + last gate report into six lines — current run, in-flight issues with owner and age, counts, gate state, last six events, and exactly one next action. `--watch 2` redraws in a terminal; `--json` feeds a page.
>
> Concurrency: scans are read-only, claiming an issue is an atomic ledger write (`duplicate` = someone else took it), status changes are optimistic-locked (`--expect`), and code that moved past its `snapshot` is flagged stale.
>
> Three skills, one direction: **check** finds → **manager** dispatches and records → **code-factory** builds. No skill calls back upstream, so the loop cannot recurse; each problem class is routed at most once (unless its check is retired).

## Layout

```
skills/
  code-factory/            ← the factory itself: contract, gates, scaffolds, records
  code-factory-check/      ← read-only health scan: finds NEW problem classes, hands them to the manager
  code-factory-manager/    ← dispatch + issue ledger + status + evidence; does not do the work
  code-factory-intake/     ← normalizes one raw problem into a standard problem card (before dispatch)
  code-factory-report/     ← after a fix: standard problem report + repair ledger table
  _skeleton/               ← slot for the next sub-skill (never installed; copy it, rename it)
tools/
  install.sh               ← links skills/* into ~/.dsh/skills (or copies, with --copy)
README.md, LICENSE
```

`skills/_skeleton/` is a ready-to-copy skeleton: `SKILL.md.tmpl` with the section shape, plus a checklist in its README. Directories starting with `_` are skipped by the installer, so a half-finished skill never leaks into the catalog.

## Install

```bash
git clone https://github.com/pxf0797/dsh-code-factory-skill.git
cd dsh-code-factory-skill
./tools/install.sh            # symlink: edits in the repo are live immediately
# ./tools/install.sh --copy   # copy instead, if you don't want a symlink
```

That creates `~/.dsh/skills/code-factory -> <repo>/skills/code-factory`. DSH discovers the skill from that directory; no restart or registration step. Verified on the desktop build, 2026-12.

## Using the factory

```bash
S=~/.dsh/skills/code-factory/scripts

node $S/scaffold.mjs --template service-basic --out ../billing --var serviceName=billing
cd ../billing
node $S/gate.mjs --full        # L0-L5 + extraChecks; writes gate-report.json
node $S/gate.mjs --list-checks # what is active right now
node $S/record.mjs init --template service-basic
node $S/record.mjs stage --stage 5
node $S/record.mjs show --md   # reviewable evidence + findings table
```

## What is in `code-factory`

- **Contract first.** `factory.json` declares what "done" means (files, exports, required sections) — boolean, checkable, versioned with the template.
- **Gates that can go red.** `gate.mjs` runs L0–L5 with three states: `pass` / `fail` / `skip`. Missing tools are **skip + "not executed"**, never pass.
- **Extensible checks.** Add a hard check in `factory.json` → `extraChecks` (a command; exit 0 = pass). No skill code changes. Rules for adding/retiring checks: `references/extending.md`.
- **Evidence and findings.** `record.mjs` appends to `.dsh/factory/<runId>.jsonl`: gate stages, decisions, findings, verdicts. A `blocker` must carry a level-4+ proof (command + real output) or the script refuses it.
- **Sub-skill discipline.** `references/subskills.md` + `references/family-index.md` decide when a new skill is justified, how it is named, installed and deprecated.
- **Honest triggers.** A DSH skill cannot subscribe to events: the model loads it from `description`, or the user types `/code-factory`. `references/triggers.md` explains the three paths and how to measure the hit rate.

## The three roles

| skill | does | never does |
|---|---|---|
| `code-factory-check` | read-only scan of correction gaps, run-record findings, gate skips; budgets 3 routes per scan | fix, edit checks, write the ledger |
| `code-factory-manager` | route to the right skill, write the issue ledger (`~/.dsh/family/issues.jsonl`), track status + evidence | write code, run gates, decide technical approach |
| `code-factory` | add checks, render templates, run gates, produce evidence | call check or manager |
| `code-factory-intake` | normalize a raw problem (class/severity/level/evidence, dedupe probe) | write the ledger, fix, decide |
| `code-factory-report` | render a per-issue report and a repair-ledger table from the ledger + run records | repair, dispatch, change the ledger |

```bash
C=~/.dsh/skills/code-factory-check/scripts
M=~/.dsh/skills/code-factory-manager/scripts

node $C/scan.mjs --dir .                 # candidates, with budget and dedupe against the ledger
node $M add --class port-zero --title "port=0 未被拒绝" --evidence "scan: open-finding" --owner code-factory
node $M update --id iss-... --status routed --enforcedBy "extraChecks[name=port-guard]"
node $M show --md                        # ledger as a table
```

## Output budget

Human-facing output is capped: commands print the status, counts, failures and the single next action (1–6 lines). Details live in files — `--json` for machines, `--md` for PRs, `--verbose` for layer-by-layer. A terminal is not a log.

## Development workflow

1. Edit files in `skills/code-factory/` (the symlink means DSH sees them live).
2. Run `node skills/code-factory/scripts/selftest.mjs` — 10 checks, including "break the contract → gate must go red".
3. Commit and push. Tag releases (`v1.2.0`) if you want pinning.

## Adding a sub-skill

```bash
cp -R skills/_skeleton skills/<name>
mv skills/<name>/SKILL.md.tmpl skills/<name>/SKILL.md
# fill SKILL.md, then:
./tools/install.sh
node skills/code-factory/scripts/selftest.mjs
```

Then add a row to `skills/code-factory/references/family-index.md`. The eight-point checklist in `references/subskills.md` is the gate.

## Verified on

macOS, Node v25.6.1, 2026-12-13: `selftest.mjs` 10/10; scaffolded demo → `gate --full` = `pass_with_skips` (L1/L2 skipped because `tsc` and `eslint` were not installed — reported as "not executed", not as pass). L0 `node --check` works on `.ts` (Node ≥23 type stripping); `node --test` must be called without a path argument.

## License

MIT.
