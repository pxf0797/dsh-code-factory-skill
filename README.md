# dsh-code-factory-skill

A monorepo of [DeepSeek Harness](https://github.com/deepseek-ai) (DSH) skills around one idea: **turn one-off scaffolding into a re-runnable code factory** — a product contract, layered gates that can actually fail, and stop conditions that keep you from automating a loop you don't trust yet.

> Factory = contract + gates + triggers. The template is just material.

## Layout

```
skills/
  code-factory/            ← the active skill (SKILL.md + references + scripts + templates)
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
