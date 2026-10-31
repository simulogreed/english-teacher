<div align="center">

<img src="public/icon.png" width="110" alt="english-teacher logo" />

# english-teacher

**A local-first desktop English tutor powered by an on-device LLM.**

Chat with an AI teacher, play roleplay scenarios, follow a structured study plan,
practice with quizzes and TOEFL-style exams, grow your vocabulary — and read
graded books the app writes _for you_. Everything runs on your machine:
no accounts, no cloud, no telemetry.

[![CI](https://github.com/simulogreed/english-teacher/actions/workflows/ci.yml/badge.svg)](https://github.com/simulogreed/english-teacher/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/simulogreed/english-teacher?display_name=tag&include_prereleases)](https://github.com/simulogreed/english-teacher/releases)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey.svg)](#installation)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

</div>

---

| Study plan                                     | Vocabulary lesson                                            |
| ---------------------------------------------- | ------------------------------------------------------------ |
| ![Study plan](docs/screenshots/study-plan.png) | ![Vocabulary lesson](docs/screenshots/vocabulary-lesson.png) |

| Lesson intro                                       | Final quiz                                     |
| -------------------------------------------------- | ---------------------------------------------- |
| ![Lesson intro](docs/screenshots/lesson-intro.png) | ![Final quiz](docs/screenshots/final-quiz.png) |

## ✨ Features

- 💬 **AI tutor chat** — streaming conversations with a tool-calling agent that
  adapts to your level and goals. Attach PDF / DOCX / Markdown files and discuss them.
- 🎭 **Roleplay scenarios** — practice real-life dialogues (café, interview, airport…)
  with instant feedback.
- 🗺️ **Personal study plan** — a CEFR-graded roadmap of units and lessons the tutor
  builds for you and updates as you progress.
- 📝 **Quizzes & TOEFL-style practice** — lesson checks, final tests and exam training
  generated on the fly.
- 🃏 **Vocabulary tracker** — CEFR word lists (A1–C2) with pronunciation, examples,
  spaced practice and mastery tracking.
- 📖 **Graded reader** — the app generates leveled chapter books matched to your
  vocabulary, with a library, reading progress and a chapter-by-chapter quality gate.
- 🎤 **Voice input** — dictation via a local speech-to-text model (sherpa-onnx).
- 🔒 **100% local & private** — the LLM is a bundled [llama.cpp](https://github.com/ggml-org/llama.cpp)
  sidecar; your data lives in a local SQLite file. Nothing ever leaves your computer.

## 🧠 How it works

```
┌────────────────────────── Tauri 2 shell (Rust) ──────────────────────────┐
│  SQLite (Drizzle migrations)      llama.cpp sidecar      sherpa-onnx STT │
│         ▲                              ▲ 127.0.0.1:8081        ▲        │
└─────────┼──────────────────────────────┼─────────────────────────┼────────┘
          │            Tauri IPC         │      OpenAI-compatible │
┌─────────┴──────────────────────────────┴─────────────────────────┴────────┐
│                 React 19 + TypeScript + Tailwind 4 (Vite)                  │
│        chat · roleplay · lessons · exams · vocabulary · graded reader      │
└─────────────────────────────────────────────────────────────────────────────┘
```

- **Frontend** — React 19, TypeScript (strict), Vite 7, Tailwind CSS 4,
  [AI SDK](https://ai-sdk.dev) pointed at the local OpenAI-compatible endpoint,
  Zod-validated structured outputs.
- **Backend** — a Rust/Tauri shell that owns SQLite, spawns and supervises the
  `llama-server` sidecar (idle-sleeps after 60 s to free RAM) and the STT engine.
- **Models** — pick one in Settings: `qwen3-4b` (default), `qwen35-4b`,
  `gemma4-e4b` or `llama-3.2-3b` — quantized GGUF weights that download on demand.

## 📥 Installation

### macOS (Apple Silicon)

Grab the latest `.dmg` from [**Releases**](https://github.com/simulogreed/english-teacher/releases),
drag **english-teacher** to _Applications_ and open it.

> The app is not signed with an Apple Developer certificate yet, so the first
> launch needs one extra step: **right-click the app → Open → Open**
> (or run `xattr -d com.apple.quarantine /Applications/english-teacher.app`).

### Windows / Linux / Intel Macs

No prebuilt binaries yet — [build from source](#-build-from-source); it takes
one command and a cup of coffee.

## 🛠️ Build from source

Prerequisites: [Node.js](https://nodejs.org) ≥ 26, a stable [Rust toolchain](https://rustup.rs),
plus the [platform dependencies for Tauri 2](https://tauri.app/start/prerequisites/).

```bash
git clone https://github.com/simulogreed/english-teacher.git
cd english-teacher
npm install
npm run tauri dev     # run in dev mode
npm run tauri build   # produce a bundled app for your OS
```

> The first `tauri dev` / `tauri build` downloads the `llama-server` and
> sherpa-onnx binaries (~90 MB) into `src-tauri/resources/` — network required once.

## 🧪 Development

```bash
npm run dev           # frontend only (Vite, port 1420)
npm run tauri dev     # full desktop app with sidecars
npm run test:run      # unit + integration tests (Vitest)
npm run test:e2e      # WebdriverIO end-to-end (needs the built app)
npm run lint          # ESLint
npm run format        # Prettier
npm run db:check      # Drizzle schema drift check
npm run validate      # db:check + tests + build — the green gate
```

Integration tests that talk to the real local model are gated:

```bash
LIVE_LLM=1 npm run test:run -- tests/integration/app-chat-live.test.tsx
```

<details>
<summary><b>Project structure</b></summary>

```
src/
  agents/        tutor choreographer + shared LLM model config
  components/    UI: chat, lesson, exam, roleplay, reader, vocabulary, …
  contexts/      model / roleplay / student-profile providers
  hooks/         chat, practice & reader generation, voice input, …
  lib/           db schema & queries, LLM stream helpers, reader engine
  data/ngsl/     New General Service List (CC BY-SA 4.0, see NOTICE)
src-tauri/       Rust shell: SQLite + llama.cpp sidecar + STT commands
drizzle/         SQL migrations
scripts/         vocab seeder, sidecar downloaders, schema checks
tests/           Vitest unit + integration suites
e2e/             WebdriverIO specs & fixtures
```

</details>

## 🤝 Contributing

Contributions are very welcome — bug reports, feature ideas, UI polish,
new word lists, tests, docs. See [CONTRIBUTING.md](CONTRIBUTING.md) to get started,
and [open an issue](https://github.com/simulogreed/english-teacher/issues/new/choose)
before large changes.

## 📄 License & acknowledgements

Code is licensed under [Apache-2.0](LICENSE). This project builds on:

- [llama.cpp](https://github.com/ggml-org/llama.cpp) — local LLM inference (MIT)
- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) — on-device speech recognition (Apache-2.0)
- [Tauri](https://tauri.app) · [React](https://react.dev) · [Vite](https://vite.dev) ·
  [Tailwind CSS](https://tailwindcss.com) · [Drizzle ORM](https://orm.drizzle.team) · [AI SDK](https://ai-sdk.dev)

Vocabulary content notices (Oxford word lists, NGSL, langeek.co) — see [NOTICE](NOTICE).

---

<div align="center">
Made with 🦀 and a very patient local LLM.
</div>
