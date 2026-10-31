// ESLint flat config (ESLint 9). Project-local, does not touch global config.
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "coverage/**",
      "node_modules/**",
      "src-tauri/**",
      "e2e/reports/**",
      "logs/**",
      "**/*.config.js",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    plugins: {
      "react-hooks": reactHooks,
      "jsx-a11y": jsxA11y,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.flatConfigs.recommended.rules,
      // Project conventions: no stray console in app code, log via src/lib/logger.ts
      "no-console": ["warn", { allow: ["error", "warn"] }],
      "no-debugger": "error",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      // New React Compiler-based checks (react-hooks v7): the codebase predates
      // them. Kept visible as warnings so they can be tightened over time.
      "react-hooks/refs": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
      "react-hooks/error-boundaries": "warn",
      // Known UI patterns (dialog autofocus, clickable card overlays) — tracked
      // as warnings instead of hard errors; see a11y notes in CONTRIBUTING.md.
      "jsx-a11y/no-autofocus": "warn",
      "jsx-a11y/click-events-have-key-events": "warn",
      "jsx-a11y/no-static-element-interactions": "warn",
      "jsx-a11y/no-noninteractive-element-interactions": "warn",
      "jsx-a11y/label-has-associated-control": "warn",
    },
  },
  {
    // LLM SDK / driver boundary code leans on untyped SDK payloads.
    files: ["src/agents/**", "src/lib/db/driver.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
  {
    // Node CLI scripts: process/console are the interface.
    files: ["scripts/**/*.mjs", "tests/**/*.mjs"],
    languageOptions: { globals: globals.node },
    rules: {
      "no-console": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    // WebdriverIO suites: wdio + mocha globals ($, $$, browser, describe…).
    files: ["e2e/**/*.ts"],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.mocha,
        browser: "readonly",
        driver: "readonly",
        $: "readonly",
        $$: "readonly",
      },
    },
    rules: {
      "no-console": "off",
    },
  },
  {
    // Tests may reach for console and looser typing.
    files: ["tests/**/*.{ts,tsx}", "**/*.test.{ts,tsx}"],
    rules: {
      "no-console": "off",
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
);
