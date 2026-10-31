import { expect, afterEach } from "vitest";
import { cleanup } from "@testing-library/react";
import * as matchers from "@testing-library/jest-dom/matchers";

// Extend Vitest's expect with jest-dom matchers
expect.extend(matchers);

// Node 22+ объявляет собственный экспериментальный localStorage, который без
// флага --localstorage-file отдаёт undefined и перекрывает jsdom-овский
// (см. ExperimentalWarning "localStorage is not available"). Аппаратный код
// читает localStorage на старте (ModelContext, хуки чатов/профили) — даём
// рабочую in-memory реализацию.
if (typeof globalThis.localStorage === "undefined") {
  function createMemoryStorage(): Storage {
    const store = new Map<string, string>();
    return {
      get length() {
        return store.size;
      },
      clear() {
        store.clear();
      },
      getItem(key: string) {
        return store.has(key) ? (store.get(key) as string) : null;
      },
      key(index: number) {
        return [...store.keys()][index] ?? null;
      },
      removeItem(key: string) {
        store.delete(key);
      },
      setItem(key: string, value: string) {
        store.set(key, String(value));
      },
    };
  }

  Object.defineProperty(globalThis, "localStorage", {
    value: createMemoryStorage(),
    configurable: true,
    writable: true,
  });
}

// jsdom не предоставляет Element.prototype.scrollTo — добавляем noop shim,
// иначе компоненты, вызывающие scrollTo (ChatMessages, RoleplayChat), падают в тестах.
// В Node environment Element не определен — проверяем наличие.
if (
  typeof globalThis.Element !== "undefined" &&
  typeof Element.prototype.scrollTo === "undefined"
) {
  Element.prototype.scrollTo = () => {};
}

if (typeof globalThis.Element !== "undefined" && typeof Element.prototype.scroll === "undefined") {
  Element.prototype.scroll = () => {};
}

// Cleanup after each test
afterEach(() => {
  cleanup();
});
