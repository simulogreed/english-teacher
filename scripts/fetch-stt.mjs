#!/usr/bin/env node
/**
 * Скачивает sherpa-onnx (локальный STT-распознаватель) под текущую
 * платформу и английскую zipformer-модель в src-tauri/resources/stt/ —
 * оттуда Rust-команда stt_transcribe запускает sherpa-onnx-offline
 * для распознавания речи ученика (раздел Speaking). Всё локально,
 * без облака.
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

const SHERPA_TAG = "v1.13.8";
const RELEASE_BASE = `https://github.com/k2-fsa/sherpa-onnx/releases/download/${SHERPA_TAG}`;
// Модель одна для всех платформ (ONNX + tokens.txt).
const MODEL_URL =
  "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-zipformer-small-en-2023-06-26.tar.bz2";
const MODEL_NAME = "sherpa-onnx-zipformer-small-en-2023-06-26";

const ASSETS = {
  "darwin-arm64": `sherpa-onnx-${SHERPA_TAG}-osx-arm64-shared.tar.bz2`,
  "darwin-x64": `sherpa-onnx-${SHERPA_TAG}-osx-x64-shared.tar.bz2`,
  "linux-x64": `sherpa-onnx-${SHERPA_TAG}-linux-x64-shared.tar.bz2`,
  "linux-arm64": `sherpa-onnx-${SHERPA_TAG}-linux-aarch64-shared.tar.bz2`,
  "win32-x64": `sherpa-onnx-${SHERPA_TAG}-win-x64-shared-MT-Release.tar.bz2`,
};

// Берём только int8-варианты (~27 MB вместо ~150 MB с fp32).
const MODEL_FILES = [
  "encoder-epoch-99-avg-1.int8.onnx",
  "decoder-epoch-99-avg-1.int8.onnx",
  "joiner-epoch-99-avg-1.int8.onnx",
  "tokens.txt",
];

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DEST = path.join(ROOT, "..", "src-tauri", "resources", "stt");
const MARKER = path.join(DEST, ".fetch.json");

const exeName = (p) => (p === "win32" ? "sherpa-onnx-offline.exe" : "sherpa-onnx-offline");

function log(msg) {
  process.stdout.write(`[fetch-stt] ${msg}\n`);
}

async function download(url, dest) {
  log(`GET ${url}`);
  const res = await fetch(url, {
    headers: { "User-Agent": `english-teacher-fetch-stt/1.0` },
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

function findFile(dir, name) {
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
      if (marker.tag === SHERPA_TAG && marker.platform === key && marker.model === MODEL_NAME) {
        log(`already present (${SHERPA_TAG} / ${key}), skipping`);
        return;
      }
    } catch {
      /* повреждённый маркер — перекачиваем */
    }
  }

  const tmp = mkdtempSync(path.join(os.tmpdir(), "fetch-stt-"));
  try {
    // 1. Бинарник sherpa-onnx (bin/ + lib/, rpath ищет библиотеки рядом).
    const archive = path.join(tmp, asset);
    await download(`${RELEASE_BASE}/${asset}`, archive);

    const extractDir = path.join(tmp, "extract");
    mkdirSync(extractDir, { recursive: true });
    log("extracting binary…");
    execFileSync("tar", ["-xf", archive, "-C", extractDir], { stdio: "inherit" });

    const binary = findFile(extractDir, exeName(process.platform));
    if (!binary) throw new Error(`${exeName(process.platform)} not found in archive`);
    // Обычно это <dist>/bin/exe — копируем весь <dist> (bin/ + lib/).
    let distRoot = path.dirname(binary);
    if (path.basename(distRoot) === "bin") distRoot = path.dirname(distRoot);

    // 2. Модель: качаем архив целиком, забираем только int8 + tokens.
    const modelArchive = path.join(tmp, "model.tar.bz2");
    await download(MODEL_URL, modelArchive);
    const modelExtract = path.join(tmp, "model");
    mkdirSync(modelExtract, { recursive: true });
    log("extracting model…");
    execFileSync("tar", ["-xf", modelArchive, "-C", modelExtract], { stdio: "inherit" });

    const modelDir = MODEL_FILES.map((f) => findFile(modelExtract, f));
    if (modelDir.some((p) => !p)) {
      const missing = MODEL_FILES.filter((_, i) => !modelDir[i]).join(", ");
      throw new Error(`model files not found in archive: ${missing}`);
    }

    // 3. Укладываем в DEST: bin/, lib/, model/, .fetch.json.
    rmSync(DEST, { recursive: true, force: true });
    mkdirSync(path.dirname(DEST), { recursive: true });
    cpSync(distRoot, DEST, { recursive: true });
    mkdirSync(path.join(DEST, "model"), { recursive: true });
    MODEL_FILES.forEach((f, i) => {
      cpSync(modelDir[i], path.join(DEST, "model", f));
    });

    // Приложению нужен только sherpa-onnx-offline: заголовки и прочие
    // CLI-утилиты (~40 MB) выкидываем. Файлы, не начинающиеся с
    // "sherpa-onnx" (DLL в bin/ под Windows), не трогаем.
    rmSync(path.join(DEST, "include"), { recursive: true, force: true });
    const binDir = path.join(DEST, "bin");
    for (const entry of readdirSync(binDir)) {
      if (entry.startsWith("sherpa-onnx") && entry !== exeName(process.platform)) {
        rmSync(path.join(binDir, entry), { recursive: true, force: true });
      }
    }

    if (process.platform !== "win32") {
      try {
        chmodSync(path.join(DEST, "bin", exeName(process.platform)), 0o755);
      } catch {
        /* ignore */
      }
    }

    writeFileSync(
      MARKER,
      JSON.stringify(
        {
          tag: SHERPA_TAG,
          platform: key,
          model: MODEL_NAME,
          asset,
          installedAt: new Date().toISOString(),
        },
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
  process.stderr.write(`[fetch-stt] ERROR: ${err?.message ?? err}\n`);
  process.exit(1);
});
