# AGENTS.md

For coding agents working on infrared itself. To install infrared rather than work on it, follow
[installing with a coding agent](docs/install-with-an-agent.md) instead.

- **Read [CONTRIBUTING.md](CONTRIBUTING.md) first:** getting started, the workflow, where the code
  lives, generated files and the definition of done.
- **Run `npm run check` before calling a change finished.** It runs formatting, linting,
  type-checking, the unit tests, the builds, the Wrangler dry run and the end-to-end tests. Never
  weaken or skip a check to make it pass.
- **Comments** follow CONTRIBUTING's [comment rule](CONTRIBUTING.md#comments): the why and doc
  comments on exports, nothing that restates the code, narrates or records history.
- **Writing:** short, plain statements in Australian English. "infrared" is always lower case.
  Interface text is terse; explanations, caveats and setup belong in the docs.
- **Docs:** `docs/` is the one source for the documentation site. Update it in the same change when
  behaviour, configuration or operations change. A new page needs an entry in
  [`site/src/data/docs.ts`](site/src/data/docs.ts).
- **Never edit generated files** (listed in CONTRIBUTING), and never commit secrets, `.dev.vars`,
  local databases or build output.
- **Cost:** a change that adds bindings, scheduled runs, subrequests, CPU or database writes says
  what it costs against Workers Paid, as CONTRIBUTING's [cost safeguards](CONTRIBUTING.md#cost-safeguards)
  describe.
