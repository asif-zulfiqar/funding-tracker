// npm run test:ai
// For every model in AI_MODELS: one tiny call with search and thinking off ("Reply with OK").
// Prints OK or FAILED, the time, the tokens and the reason of a failure; never the key.
// Tokens are added to db_ai_usage. Exit code 1 if any model fails.

import { askModel, loadAiConfig } from "../shared/lib/collect/ai.ts";
import { resolveModel } from "../shared/lib/collect/dashscope.ts";
import { FREE_SEARCH_CUTOFF, isPastFreeCutoff } from "../shared/lib/collect/guards.ts";
import { ModelRunner } from "../shared/lib/collect/model-runner.ts";
import { TEST_PROMPT, testModel } from "./lib/collect/test-ai.ts";
import { DEFAULT_MAX_TOKENS, modelBlockReason } from "../shared/lib/collect/usage.ts";
import { loadLocalEnv, missingVars, redactSecrets } from "../shared/lib/env.ts";
import { createScriptClient } from "./lib/supabase.ts";

const MAX_OUTPUT = 16;
const VARS = ["AI_API_KEY", "AI_BASE_URL", "AI_MODELS", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"] as const;

async function main(): Promise<void> {
  if (process.argv.length > 2) throw new Error(`unknown option "${process.argv[2]}". test:ai takes no options.`);
  if (isPastFreeCutoff(new Date())) {
    throw new Error(`refusing to run: free use ends 10 January 2027 (UTC+8); scripts stop from ${FREE_SEARCH_CUTOFF.toISOString()}.`);
  }
  loadLocalEnv();
  const missing = missingVars(VARS);
  if (missing.length > 0) throw new Error(`missing in .env.local: ${missing.join(", ")}`);
  const config = loadAiConfig();
  const { runner } = await ModelRunner.create({ config, maxTokens: DEFAULT_MAX_TOKENS, readDb: createScriptClient(), testMode: false });

  console.log(`Testing ${config.models.length} model(s) from AI_MODELS (search and thinking off)\n`);
  let failed = 0;
  for (const entry of config.models) {
    const result = await testModel(entry, {
      ask: (e) => askModel(config, e, TEST_PROMPT, false, { noThinking: true, maxOutputTokens: MAX_OUTPUT }),
      record: (e, tokens, exhausted) => runner.record(e, tokens, 0, exhausted),
      redact: redactSecrets,
    });
    if (!result.ok) failed++;
    console.log(`${result.ok ? "OK    " : "FAILED"}  ${resolveModel(entry).model}  ${(result.ms / 1000).toFixed(1)} s, ${result.tokens} tokens`);
    if (result.reason) console.log(`        ${result.reason}`);
    const blocked = modelBlockReason(runner.usageOf(entry), DEFAULT_MAX_TOKENS);
    if (result.ok && blocked) console.log(`        note: the other scripts skip this model: ${blocked}`);
  }
  console.log(failed === 0 ? "\nAll models work." : `\n${failed} of ${config.models.length} model(s) failed.`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(`test:ai failed: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
