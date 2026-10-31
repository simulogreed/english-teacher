# Contributing to english-teacher

Thanks for taking the time to contribute! 🎉

## 🧭 Ways to help

- 🐛 [Report bugs](https://github.com/simulogreed/english-teacher/issues/new?template=bug_report.yml)
- 💡 [Suggest features](https://github.com/simulogreed/english-teacher/issues/new?template=feature_request.yml)
- 🔧 Fix issues, improve UI, add tests or docs
- 🌍 Help with translations/word lists for other source languages

> For large changes, please [open an issue](https://github.com/simulogreed/english-teacher/issues/new/choose)
> first so we can agree on the approach before you invest time.

## 🚀 Dev environment

Prerequisites: Node.js ≥ 26, a stable Rust toolchain, and the
[platform dependencies for Tauri 2](https://tauri.app/start/prerequisites/).

```bash
git clone https://github.com/simulogreed/english-teacher.git
cd english-teacher
npm install
npm run tauri dev   # first run downloads llama-server + STT (~90 MB)
```

The frontend alone (no Rust side) is enough for most UI work:

```bash
npm run dev         # Vite on http://localhost:1420
```

## ✅ Before you open a PR

`npm run validate` must be green — it is the project's definition of done:

```bash
npm run validate    # db:check + vitest run + build
```

Also:

- `npm run lint` and `npm run format:check` pass
- You added/updated tests for the behaviour you changed
- TypeScript stays strict — no `any` escapes, no unused locals

### Testing notes

- Unit/integration tests run fully offline; live-model tests are gated:
  `LIVE_LLM=1 npm run test:run -- tests/integration/app-chat-live.test.tsx`
  (requires the llama-server sidecar, started automatically by the dev app).
- `tests/unit/scripts/` tests that replay recorded vocabulary-seeder responses
  **skip** unless you populate `tests/unit/scripts/fixtures/langeek-cache/`
  (scraped web pages are not redistributed for copyright reasons — run
  `scripts/seed-vocab.mjs` once to fill `.seed-cache/`, then copy the files).

## 🧵 Code style

- TypeScript strict; React 19 function components; hooks and contexts for state
- Tailwind CSS 4 utilities; shared `cn()` helper for class merging
- LLM output is always validated with Zod schemas — never trust raw model text
- No `console.log` in committed code — use the shared logger
- Rust commands return `Result<T, String>` with actionable messages

## 📝 Commit convention

Format: `<emoji> <type>(<scope>): <imperative description>` (English, ≤72 chars).

Examples: `✨ feat(vocab): add practice session with mastery tracking`,
`🐛 fix(chat): render ChatMessages instead of EmptyState`.

Types: ✨ feat · 🐛 fix · ♻️ refactor · 🎨 style · ⚡️ perf · 📝 docs ·
🧪 test · 🔧 chore · 🗃️ db · 🏗️ build · 🧵 types

## 🔄 Pull request process

1. Fork the repo and create a branch from `main`
2. Make your changes with tests
3. Ensure `npm run validate`, `lint` and `format:check` are green
4. Open a PR against `main` and fill in the template
5. CI must pass; a maintainer will review and merge

## 🐛 Found a security issue?

Please do **not** open a public issue — see [SECURITY.md](SECURITY.md).
