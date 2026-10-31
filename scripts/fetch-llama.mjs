#!/usr/bin/env node
/**
 * Скачивает llama-server (llama.cpp) под текущую платформу и раскладывает
 * в src-tauri/resources/llama/ — оттуда приложение запускает его как
 * локальный LLM-сервер (фаза 2, sidecar-подход без tauri externalBin:
 * бинарник динамически линкуется на соседние dylib/so/dll, поэтому
 * копируется целый каталог дистрибутива).
 *
 * Идемпотентно: при совпадении версии в маркере ничего не делает.
 */
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  createWriteStream,
} from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const LLAMA_TAG = "b11292";
const RELEASE_BASE = `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_TAG}`;

const ASSETS = {
  "darwin-arm64": `llama-${LLAMA_TAG}-bin-macos-arm64.tar.gz`,
  "darwin-x64": `llama-${LLAMA_TAG}-bin-macos-x64.tar.gz`,
  "linux-x64": `llama-${LLAMA_TAG}-bin-ubuntu-x64.tar.gz`,
  "linux-arm64": `llama-${LLAMA_TAG}-bin-ubuntu-arm64.tar.gz`,
  "win32-x64": `llama-${LLAMA_TAG}-bin-win-cpu-x64.zip`,
  "win32-arm64": `llama-${LLAMA_TAG}-bin-win-cpu-arm64.zip`,
};

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DEST = path.join(ROOT, "..", "src-tauri", "resources", "llama");
const MARKER = path.join(DEST, ".fetch.json");

const exeName = (p) => (p === "win32" ? "llama-server.exe" : "llama-server");

function log(msg) {
  process.stdout.write(`[fetch-llama] ${msg}\n`);
}

async function download(url, dest) {
  log(`GET ${url}`);
  const res = await fetch(url, {
    headers: { "User-Agent": `english-teacher-fetch-llama/1.0` },
    redirect: "follow",
  });
  if (!res.ok || !res.body) {
    throw new Error(`download failed: HTTP ${res.status} ${res.statusText}`);
  }
  const total = Number(res.headers.get("content-length") ?? 0);
  const file = createWriteStream(dest);
  let received = 0;
  let lastLogged = 0;
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      await new Promise((resolve, reject) => {
        file.write(value, (err) => (err ? reject(err) : resolve()));
      });
      if (total && received - lastLogged > 32 * 1024 * 1024) {
        lastLogged = received;
        log(`  ${(received / 1048576).toFixed(0)}/${(total / 1048576).toFixed(0)} MB`);
      }
    }
  } finally {
    await new Promise((resolve, reject) => file.close((err) => (err ? reject(err) : resolve())));
  }
  if (total && received !== total) {
    throw new Error(`incomplete download: ${received} of ${total} bytes`);
  }
  log(`  downloaded ${(received / 1048576).toFixed(1)} MB`);
}

function findServerBinary(dir, name) {
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name === name) return full;
    }
  }
  return null;
}

async function main() {
  const key = `${process.platform}-${process.arch}`;
  const asset = ASSETS[key];
  if (!asset) {
    throw new Error(`unsupported platform ${key}; known: ${Object.keys(ASSETS).join(", ")}`);
  }

  if (existsSync(MARKER)) {
    try {
      const marker = JSON.parse(readFileSync(MARKER, "utf8"));
      if (marker.tag === LLAMA_TAG && marker.platform === key) {
        log(`already present (${LLAMA_TAG} / ${key}), skipping`);
        return;
      }
    } catch {
      /* повреждённый маркер — перекачиваем */
    }
  }

  const tmp = mkdtempSync(path.join(os.tmpdir(), "fetch-llama-"));
  try {
    const archive = path.join(tmp, asset);
    await download(`${RELEASE_BASE}/${asset}`, archive);

    const extractDir = path.join(tmp, "extract");
    mkdirSync(extractDir, { recursive: true });
    log("extracting…");
    execFileSync("tar", ["-xf", archive, "-C", extractDir], { stdio: "inherit" });

    const server = findServerBinary(extractDir, exeName(process.platform));
    if (!server) throw new Error(`${exeName(process.platform)} not found in archive`);
    const distDir = path.dirname(server);

    rmSync(DEST, { recursive: true, force: true });
    mkdirSync(path.dirname(DEST), { recursive: true });
    cpSync(distDir, DEST, { recursive: true });

    // В архивах llama.cpp симлинки абсолютные (ведут в каталог сборки CI) —
    // переписываем каждый в относительный хоп на реальный файл внутри DEST.
    const { lstatSync, realpathSync, symlinkSync, unlinkSync, copyFileSync } =
      await import("node:fs");
    for (const entry of readdirSync(DEST)) {
      const full = path.join(DEST, entry);
      let st;
      try {
        st = lstatSync(full);
      } catch {
        continue;
      }
      if (!st.isSymbolicLink()) continue;
      let real;
      try {
        real = realpathSync(full);
      } catch {
        real = null;
      }
      unlinkSync(full);
      if (!real || !existsSync(real)) continue;
      const targetName = path.basename(real);
      const targetDest = path.join(DEST, targetName);
      if (!existsSync(targetDest)) copyFileSync(real, targetDest);
      symlinkSync(targetName, full);
    }

    if (process.platform !== "win32") {
      for (const entry of readdirSync(DEST)) {
        if (
          entry.startsWith("lib") ||
          entry.startsWith("llama-") ||
          entry.endsWith(".so") ||
          entry.includes(".so.")
        ) {
          try {
            chmodSync(path.join(DEST, entry), 0o755);
          } catch {
            /* ignore */
          }
        }
      }
    }

    writeFileSync(
      MARKER,
      JSON.stringify(
        { tag: LLAMA_TAG, platform: key, asset, installedAt: new Date().toISOString() },
        null,
        2,
      ),
    );
    log(`installed to ${path.relative(process.cwd(), DEST)}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((err) => {
  process.stderr.write(`[fetch-llama] ERROR: ${err?.message ?? err}\n`);
  process.exit(1);
});
