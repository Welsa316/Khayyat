import { describe, expect, it } from "vitest";
import { extractJson, parseLlmJson, stripCodeFences } from "./jsonExtract";

describe("stripCodeFences", () => {
  it("removes ```json fences", () => {
    expect(stripCodeFences('```json\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it("removes bare ``` fences", () => {
    expect(stripCodeFences('```\n[1,2]\n```')).toBe("[1,2]");
  });

  it("leaves unfenced text untouched", () => {
    expect(stripCodeFences('{"a":1}')).toBe('{"a":1}');
  });
});

describe("extractJson", () => {
  it("extracts an object surrounded by prose", () => {
    expect(extractJson('Here is the JSON you asked for: {"a":1} Hope that helps!')).toBe(
      '{"a":1}',
    );
  });

  it("extracts arrays", () => {
    expect(extractJson('Result: [1, 2, 3] done')).toBe("[1, 2, 3]");
  });

  it("handles nested braces", () => {
    expect(extractJson('{"a":{"b":{"c":1}}}')).toBe('{"a":{"b":{"c":1}}}');
  });

  it("ignores braces inside strings", () => {
    const json = '{"text":"a } tricky { string"}';
    expect(extractJson(json)).toBe(json);
  });

  it("ignores escaped quotes inside strings", () => {
    const json = '{"text":"she said \\"hi}\\""}';
    expect(extractJson(json)).toBe(json);
  });
});

describe("parseLlmJson", () => {
  it("parses fenced JSON with prose around it", () => {
    expect(parseLlmJson('Sure!\n```json\n{"score": 80}\n```')).toEqual({ score: 80 });
  });

  it("throws on hopeless input", () => {
    expect(() => parseLlmJson("no json here at all")).toThrow();
  });
});
