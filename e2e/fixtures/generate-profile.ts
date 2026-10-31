// ─────────────────────────────────────────────────────────────────────────────
// Генератор фикстуры профиля для e2e (e2e/fixtures/profile.json).
//
// Использует РЕАЛЬНУЮ функцию приложения createProfileFromOnboarding, чтобы
// фикстура не расходилась с кодом. Запуск (из корня проекта):
//
//   npx vite-node e2e/fixtures/generate-profile.ts
//
// vite-node нужен, потому что цепочка импортов профиля тянет src/lib/db →
// migrate.ts с import.meta.glob (может только Vite). wdio.conf.ts onPrepare
// перегенерирует фикстуру автоматически перед каждым прогоном.
// ─────────────────────────────────────────────────────────────────────────────

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProfileFromOnboarding } from "../../src/contexts/StudentProfileContext";
import type { OnboardingResult, OnboardingSetup } from "../../src/types/onboarding";

const result: OnboardingResult = {
  finalTheta: 0.5,
  cefrLevel: "B1",
  cefrLevelName: "Intermediate",
  totalCorrect: 6,
  totalAsked: 10,
  skillBreakdown: {
    grammar: { correct: 4, total: 4 },
    vocabulary: { correct: 2, total: 3 },
    reading: { correct: 1, total: 3 },
  },
};

const setup: OnboardingSetup = {
  name: "E2E Student",
  gender: "unspecified",
  goals: ["general", "conversation"],
  lessonsPerWeek: 3,
};

const profile = createProfileFromOnboarding(result, setup);

if (!profile.onboardingCompleted) {
  throw new Error("createProfileFromOnboarding вернул профиль без onboardingCompleted");
}

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "profile.json");
fs.writeFileSync(out, JSON.stringify(profile, null, 2));
console.log(`profile.json записан: ${out} (${JSON.stringify(profile).length} байт)`);
