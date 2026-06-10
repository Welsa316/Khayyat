import type { GenerateOptions, LLMProvider } from "./provider";

interface OllamaTagsResponse {
  models?: Array<{ name: string }>;
}

interface OllamaGenerateEvent {
  response?: string;
  done?: boolean;
  error?: string;
}

export class OllamaProvider implements LLMProvider {
  constructor(private readonly baseUrl: string) {}

  async listModels(): Promise<string[]> {
    const res = await fetch(`${this.baseUrl}/api/tags`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) throw new Error(`Ollama /api/tags responded ${res.status}`);
    const data = (await res.json()) as OllamaTagsResponse;
    return (data.models ?? []).map((m) => m.name);
  }

  async isHealthy(): Promise<boolean> {
    try {
      await this.listModels();
      return true;
    } catch {
      return false;
    }
  }

  async generate(opts: GenerateOptions): Promise<string> {
    const res = await fetch(`${this.baseUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: opts.signal,
      body: JSON.stringify({
        model: opts.model,
        system: opts.system,
        prompt: opts.prompt,
        stream: true,
        ...(opts.format ? { format: opts.format } : {}),
        ...(opts.temperature !== undefined ? { options: { temperature: opts.temperature } } : {}),
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Ollama generate failed (${res.status}): ${body.slice(0, 300)}`);
    }
    if (!res.body) throw new Error("Ollama returned no response body");

    // Ollama streams NDJSON: one JSON event per line.
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      const event = JSON.parse(trimmed) as OllamaGenerateEvent;
      if (event.error) throw new Error(`Ollama error: ${event.error}`);
      if (event.response) {
        full += event.response;
        if (!opts.signal?.aborted) opts.onChunk?.(event.response);
      }
    };

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        handleLine(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
      }
    }
    handleLine(buffer);

    return full;
  }
}
