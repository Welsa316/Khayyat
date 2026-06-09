// Round-trips a tiny prompt through the configured provider and prints the
// streamed chunks. Run with: npm run smoke:llm -w server [-- <model>]
import { getProvider } from "../src/llm";
import { getSettings } from "../src/services/settingsService";

const llm = await getProvider();
const settings = await getSettings();
const model = process.argv[2] ?? settings.defaultModel;

console.log(`model: ${model}`);
if (!(await llm.isHealthy())) {
  console.error("Ollama is not reachable — start it with `ollama serve`.");
  process.exit(1);
}

let chunks = 0;
const text = await llm.generate({
  model,
  system: "You are a terse assistant.",
  prompt: "Reply with exactly: khayyat stream ok",
  temperature: 0,
  onChunk: (chunk) => {
    chunks += 1;
    process.stdout.write(chunk);
  },
});

console.log(`\n--- ${chunks} chunks, ${text.length} chars`);
process.exit(0);
