// The only LLM contract the rest of the app may depend on. Callers never import
// Ollama specifics; a future opt-in CloudProvider implements this same interface.

export interface GenerateOptions {
  model: string;
  system: string;
  prompt: string;
  /** Called per streamed text chunk. */
  onChunk?: (chunk: string) => void;
  /** Ask the backend for strict JSON output (Ollama: format: "json"). */
  format?: "json";
  temperature?: number;
  /** Abort the generation (e.g. client disconnected mid-stream). */
  signal?: AbortSignal;
}

export interface LLMProvider {
  listModels(): Promise<string[]>;
  isHealthy(): Promise<boolean>;
  /** Streams text chunks via onChunk; resolves with the full accumulated string. */
  generate(opts: GenerateOptions): Promise<string>;
}
