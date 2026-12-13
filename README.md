# code-factory — a DSH skill for building code factories

A DeepSeek Harness (DSH) skill that turns "scaffolding a project once" into a **re-runnable factory**: a product contract, layered gates that can actually fail, and stop conditions that keep you from automating a loop you don't trust yet.

> Factory = contract + gates + triggers. The template is just material.

## What it is

- **Contract first.** `factory.json` declares what "done" means (files, exports, required sections). It is boolean, checkable, and versioned with the template.
- **Gates that can go red.** `gate.mjs` runs L0–L5 (syntax, type, lint, test, build, contract) with three states: `pass` / `fail` / `skip`. Missing tools are reported as **skip + "not executed"**, never as pass.
- **Stop conditions.** Seven signals that say "stop the factory" (gate loop ≥3, template unused 30 days, contract drift twice, …).
- **A learning file.** `correction-map.md` records every human correction and the layer it was pushed to, with `enforcedBy` (who runs it) and `provenBy` (which real past mistake proved it fires).

## Install

The skill is a plain directory. DSH discovers `~/.dsh/skills/<name>/SKILL.md`; a project-level copy at `<project>/.dsh/skills/` wins over the global one.

```bash
git clone https://github.com/pxf0797/dsh-code-factory-skill.git ~/.dsh/skills/code-factory
```

Or copy the directory into `~/.dsh/skills/code-factory`. No registration step, no restart; the skill catalog picks it up (verified on the desktop build, 2026-12).

> `README.md`, `LICENSE` and `.gitignore` exist for the repository only. DSH ignores them.

## Quickstart

```bash
S=~/.dsh/skills/code-factory/scripts

# 1) render a skeleton (single write entry; refuses a half-done job)
node $S/scaffold.mjs --template service-basic --out ../billing --var serviceName=billing

# 2) gate it
cd ../billing
node $S/gate.mjs --fast     # syntax + type + lint + tests
node $S/gate.mjs --full     # + build + contract

# 3) contract only
node $S/verify-artifact.mjs --dir . --factory factory.json

# 4) self-check the factory itself (run after editing any script)
node $S/selftest.mjs
```

`gate.mjs` writes `gate-report.json` into the target project and exits non-zero on any `fail`.

## Layout

```
SKILL.md                      entry: 4 admission criteria, 6 stages, hard rules, stop signals
references/gate-matrix.md     L0–L6 matrix, L6 verdict rules, 5-level evidence ladder
references/factory-contract.md factory.json schema, run record, drift example
references/correction-map.md  correction → layer map (with enforcedBy / provenBy)
references/anti-patterns.md   3 fatal + 6 common anti-patterns, stop conditions
references/template-catalog.md templates, how to add one, what must stay out
references/extending.md      how to add a hard check (3 questions, 5 steps), extraChecks, retirement
references/subskills.md      when to split a skill, naming, registry, repo shape, deprecation
references/family-index.md   the skill-family registry
templates/service-basic/      5-file zero-dependency Node/TS service
scripts/gate.mjs              layered gate runner (node --test / pytest aware)
scripts/scaffold.mjs          template renderer
scripts/verify-artifact.mjs   contract checker
scripts/selftest.mjs          9 checks, incl. "break the contract → gate must go red"
```

## Design notes

- **Three-state gates.** `skip` is not `pass`. A run with skips is `pass_with_skips` and the delivery text must repeat which checks did not run.
- **No test file is a failure, not a skip.** Covered by `selftest.mjs`.
- **The verifier never edits.** L6 (agent review) only reports; findings must carry a command and its real output. "I read the code, looks risky" is level 1 of 5 and is worthless as a blocker.
- **Green gates do not authorize delivery.** A run also needs one proof against the real entry point.
- **The skill owns judgment, scripts own determinism.** Anything that can be an `exit code` lives in a script, not in prose.
- **Checks grow one at a time.** Add project-specific hard checks via `factory.json` → `extraChecks` (a command whose exit 0 means pass), prove each one goes red on a real past mistake, then log it in `correction-map.md`. No skill code changes needed. `gate.mjs --list-checks` shows what is active.
- **Sub-skills have a registry.** `references/subskills.md` + `family-index.md` decide when a new skill is justified (different trigger / usable alone / more than a page), how it is named and installed, and how it is deprecated. Family size is capped at 5.

## Verified on

macOS, Node v25.6.1, 2026-12-13: `selftest.mjs` 9/9; scaffolded demo → `gate --full` = `pass_with_skips` (L1/L2 skipped because `tsc` and `eslint` were not installed — reported as "not executed", not as pass). L0 `node --check` works on `.ts` (Node ≥23 type stripping); `node --test` must be called without a path argument.

## Scope

Not an orchestrator, not CI, not a code reviewer, not a cross-stack scaffolder, not a daemon. It does not promise "run on every commit" — a skill has no event subscription surface.

## License

MIT.
