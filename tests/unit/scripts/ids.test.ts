// @vitest-environment node
import { describe, expect, it } from "vitest";
// Чистый .mjs-модуль без side effects — импортируется напрямую (.ts-обёртка,
// потому что vitest не подбирает *.mjs как тесты). F4: детерминированные id.
import { entryId, groupId, slug } from "../../../scripts/lib/store.mjs";

describe("slug", () => {
  it("нижний регистр, любые разделители → один дефис, края подрезаны", () => {
    expect(slug("Hello and Goodbye")).toBe("hello-and-goodbye");
    expect(slug("  Don't   Stop  ")).toBe("don-t-stop");
    expect(slug("A2---Level")).toBe("a2-level");
    expect(slug("unit_tests/vocab 2")).toBe("unit-tests-vocab-2");
  });

  it("буквы вне латиницы и цифры сохраняются", () => {
    expect(slug("Урок 1")).toBe("урок-1");
    expect(slug("Café42")).toBe("café42");
  });

  it("пустой ввод → пустой slug (вызывающий подставляет запасной id)", () => {
    expect(slug("")).toBe("");
    expect(slug(" ")).toBe("");
    expect(slug(null)).toBe("");
    expect(slug(undefined)).toBe("");
  });
});

describe("groupId (коллизии слага уроков одного уровня)", () => {
  it("уровень + slug(title): a1-hello-and-goodbye", () => {
    expect(groupId("A1", "Hello and Goodbye", 1)).toBe("a1-hello-and-goodbye");
    expect(groupId("A2", "Hello and Goodbye", 1)).toBe("a2-hello-and-goodbye");
    expect(groupId("A1", "hello-and-goodbye", 3)).toBe("a1-hello-and-goodbye");
  });

  it("коллизия в рамках уровня → суффикс -{subId}, третий урок не страдает", () => {
    const used = new Set<string>();
    expect(groupId("A1", "Hello and Goodbye", 1, used)).toBe("a1-hello-and-goodbye");
    expect(groupId("A1", "Hello and Goodbye", 7, used)).toBe("a1-hello-and-goodbye-7");
    expect(groupId("A1", "Daily Life", 9, used)).toBe("a1-daily-life");
    expect([...used]).toEqual(["a1-hello-and-goodbye", "a1-hello-and-goodbye-7", "a1-daily-life"]);
  });

  it("чистая функция: без общего used порядок вызовов не влияет на id", () => {
    expect(groupId("A1", "Hello and Goodbye", 7)).toBe("a1-hello-and-goodbye");
    expect(groupId("A1", "Hello and Goodbye", 7)).toBe(groupId("A1", "Hello and Goodbye", 7));
  });

  it("пустой title → запасной id по subId", () => {
    expect(groupId("A1", "", 4)).toBe("a1-lesson-4");
  });
});

describe("entryId", () => {
  it("уровень + slug(word)", () => {
    expect(entryId("A1", "hello")).toBe("a1-hello");
    expect(entryId("A2", "hello")).toBe("a2-hello");
    expect(entryId("A1", "ice cream")).toBe("a1-ice-cream");
    expect(entryId("A1", "DON'T")).toBe("a1-don-t");
  });

  it("одно слово в двух уроках одного уровня → один и тот же id (FK-стабильность)", () => {
    expect(entryId("A1", "hello")).toBe(entryId("A1", "Hello"));
    expect(entryId("A1", "  hello ")).toBe("a1-hello");
  });
});
