import { afterEach, describe, expect, it, vi } from "vitest";
import { OllamaProvider } from "./ollama";

function ndjsonStream(lines: object[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const line of lines) {
        controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
      }
      controller.close();
    },
  });
}

const provider = new OllamaProvider("http://localhost:11434");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("listModels", () => {
  it("returns model names from /api/tags", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ models: [{ name: "qwen2.5:14b" }, { name: "gemma2:9b" }] })),
      ),
    );
    await expect(provider.listModels()).resolves.toEqual(["qwen2.5:14b", "gemma2:9b"]);
  });

  it("throws on a non-OK response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("nope", { status: 500 })));
    await expect(provider.listModels()).rejects.toThrow("responded 500");
  });
});

describe("isHealthy", () => {
  it("is false when the server is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));
    await expect(provider.isHealthy()).resolves.toBe(false);
  });

  it("is true when /api/tags responds", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ models: [] }))),
    );
    await expect(provider.isHealthy()).resolves.toBe(true);
  });
});

describe("generate", () => {
  it("accumulates streamed chunks and calls onChunk per token", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          ndjsonStream([
            { response: "Hel" },
            { response: "lo " },
            { response: "world" },
            { done: true },
          ]),
        ),
      ),
    );
    const chunks: string[] = [];
    const result = await provider.generate({
      model: "test",
      system: "sys",
      prompt: "say hello",
      onChunk: (c) => chunks.push(c),
    });
    expect(result).toBe("Hello world");
    expect(chunks).toEqual(["Hel", "lo ", "world"]);
  });

  it("handles chunks split across network frames", async () => {
    const encoder = new TextEncoder();
    const payload = `${JSON.stringify({ response: "split" })}\n${JSON.stringify({ done: true })}\n`;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        // Split mid-JSON to prove buffering works.
        controller.enqueue(encoder.encode(payload.slice(0, 12)));
        controller.enqueue(encoder.encode(payload.slice(12)));
        controller.close();
      },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream)));
    await expect(
      provider.generate({ model: "m", system: "s", prompt: "p" }),
    ).resolves.toBe("split");
  });

  it("passes format and temperature through to Ollama", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(ndjsonStream([{ response: "{}" }, { done: true }])));
    vi.stubGlobal("fetch", fetchMock);
    await provider.generate({
      model: "m",
      system: "s",
      prompt: "p",
      format: "json",
      temperature: 0,
    });
    const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(body.format).toBe("json");
    expect(body.options.temperature).toBe(0);
    expect(body.stream).toBe(true);
  });

  it("surfaces in-stream Ollama errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(ndjsonStream([{ error: "model not found" }]))),
    );
    await expect(provider.generate({ model: "m", system: "s", prompt: "p" })).rejects.toThrow(
      "model not found",
    );
  });

  it("surfaces HTTP-level failures with the response body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response('{"error":"out of memory"}', { status: 500 })),
    );
    await expect(provider.generate({ model: "m", system: "s", prompt: "p" })).rejects.toThrow(
      "out of memory",
    );
  });
});
