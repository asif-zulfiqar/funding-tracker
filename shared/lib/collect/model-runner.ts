// Calls Qwen with the zero-cost guards, shared by npm run collect, verify, qualify and the dashboard:
// - the first usable model in AI_MODELS; on AllocationQuota.FreeTierOnly the next one;
// - --max-tokens per model across runs (model_usage table, plus data/collect-test-usage.json
//   for --test runs); ModelsUsedUp when no model is left;
// - askModel() itself refuses paid search options and keeps 1 call per second.

import type { SupabaseClient } from "@supabase/supabase-js";
import { askModel, type AiAnswer, type AiConfig } from "./ai.ts";
import { isFreeTierOnly, resolveModel, type RequestOptions } from "./dashscope.ts";
import { loadModelUsage, saveModelUsage } from "./usage-store.ts";
import {
  combineUsage,
  emptyUsage,
  loadUsageFile,
  modelBlockReason,
  pickModel,
  saveUsageFile,
  TEST_USAGE_FILE,
  type ModelUsage,
} from "./usage.ts";

export class ModelsUsedUp extends Error {
  constructor() {
    super("every model in AI_MODELS is used up or at --max-tokens");
  }
}

export interface RunTotals {
  searches: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  searchCalls: number;
  plainCalls: number;
}

export class ModelRunner {
  readonly totals: RunTotals = { searches: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, searchCalls: 0, plainCalls: 0 };
  private readonly config: AiConfig;
  private readonly maxTokens: number;
  /** Where this run records use: the database, or (test mode) the local file. */
  private readonly writeDb: SupabaseClient | null;
  private readonly dbUsage: Map<string, ModelUsage>;
  private readonly fileUsage: Map<string, ModelUsage>;

  private constructor(
    config: AiConfig,
    maxTokens: number,
    writeDb: SupabaseClient | null,
    dbUsage: Map<string, ModelUsage>,
    fileUsage: Map<string, ModelUsage>,
  ) {
    this.config = config;
    this.maxTokens = maxTokens;
    this.writeDb = writeDb;
    this.dbUsage = dbUsage;
    this.fileUsage = fileUsage;
  }

  /**
   * readDb: client to read model_usage from (null if Supabase is not configured).
   * testMode: record use in the local file instead of the database.
   * Returns a note when model_usage could not be read in test mode.
   */
  static async create(opts: {
    config: AiConfig;
    maxTokens: number;
    readDb: SupabaseClient | null;
    testMode: boolean;
  }): Promise<{ runner: ModelRunner; note: string | null }> {
    const fileUsage = await loadUsageFile();
    let dbUsage = new Map<string, ModelUsage>();
    let note: string | null = null;
    if (opts.readDb) {
      try {
        dbUsage = await loadModelUsage(opts.readDb);
      } catch (error) {
        if (!opts.testMode) throw error;
        note = `could not read model_usage (${error instanceof Error ? error.message : String(error)}); counting only ${TEST_USAGE_FILE}`;
      }
    } else if (!opts.testMode) {
      throw new Error("a database connection is needed to keep model use across runs");
    }
    const writeDb = opts.testMode ? null : opts.readDb;
    return { runner: new ModelRunner(opts.config, opts.maxTokens, writeDb, dbUsage, fileUsage), note };
  }

  usageOf = (entry: string): ModelUsage => {
    const key = resolveModel(entry).model;
    return combineUsage(this.dbUsage.get(key), this.fileUsage.get(key));
  };

  /** True when at least one model can still be used. */
  hasModel(): boolean {
    return pickModel(this.config.models, this.usageOf, this.maxTokens) !== null;
  }

  /** Adds use to the running totals and saves them (model_usage, or the test file). */
  async record(entry: string, tokens: number, searches: number, exhausted = false): Promise<void> {
    const key = resolveModel(entry).model;
    const store = this.writeDb ? this.dbUsage : this.fileUsage;
    // The weekly run and the dashboard may both add use: start from what is saved now.
    if (this.writeDb) for (const [model, usage] of await loadModelUsage(this.writeDb)) this.dbUsage.set(model, usage);
    const current = store.get(key) ?? emptyUsage();
    const next = { tokens: current.tokens + tokens, searches: current.searches + searches, exhausted: current.exhausted || exhausted };
    store.set(key, next);
    if (this.writeDb) await saveModelUsage(this.writeDb, key, next);
    else await saveUsageFile(this.fileUsage);
  }

  /**
   * One call on the first usable model. search=false sends no search at all.
   * nextOnError: after any error, not only a used-up quota, try the next model (each once).
   */
  async call(prompt: string, search: boolean, options: RequestOptions = {}, nextOnError = false): Promise<{ answer: AiAnswer; model: string }> {
    const failed = new Set<string>();
    let lastError: unknown = null;
    for (;;) {
      const entry = pickModel(this.config.models.filter((m) => !failed.has(m)), this.usageOf, this.maxTokens);
      if (!entry) throw lastError ?? new ModelsUsedUp();
      try {
        const answer = await askModel(this.config, entry, prompt, search, options);
        await this.record(entry, answer.tokens.total, answer.searches);
        this.totals.inputTokens += answer.tokens.input;
        this.totals.outputTokens += answer.tokens.output;
        this.totals.totalTokens += answer.tokens.total;
        this.totals.searches += answer.searches;
        if (search) this.totals.searchCalls++;
        else this.totals.plainCalls++;
        return { answer, model: entry };
      } catch (error) {
        if (!isFreeTierOnly(error)) {
          if (!nextOnError) throw error;
          failed.add(entry);
          lastError = error;
          continue;
        }
        console.log(`  ${entry}: free quota used up (AllocationQuota.FreeTierOnly); moving to the next model`);
        await this.record(entry, 0, 0, true);
      }
    }
  }

  printUsage(): void {
    const fmt = (n: number) => n.toLocaleString("en-US");
    for (const entry of this.config.models) {
      const u = this.usageOf(entry);
      const blocked = modelBlockReason(u, this.maxTokens);
      console.log(
        `  ${resolveModel(entry).model}: ${fmt(u.tokens)} of ${fmt(this.maxTokens)} tokens, ${fmt(u.searches)} searches${blocked ? ` (not usable: ${blocked})` : ""}`,
      );
    }
  }
}
