# Security Policy

## Reporting a vulnerability

english-teacher is a local-first application — by design it makes **no network
calls to third-party services**; all AI inference happens on your machine via a
local llama.cpp sidecar bound to `127.0.0.1`.

If you discover a security vulnerability, please report it privately:

- via [GitHub security advisories](https://github.com/simulogreed/english-teacher/security/advisories/new)
- or open a draft security advisory and we will respond there

Please do **not** open public issues for vulnerabilities. We aim to respond
within 72 hours.

## Scope

- The Rust/Tauri shell (IPC commands, sidecar lifecycle, file/DB access)
- The webview frontend (XSS, CSP, unsafe data flows)
- Local network exposure of the llama.cpp sidecar or STT engine
- Build/download scripts (`scripts/fetch-*.mjs`)

## Supported versions

Only the latest release line is supported.

| Version | Supported |
| ------- | --------- |
| latest  | ✅        |
| older   | ❌        |
