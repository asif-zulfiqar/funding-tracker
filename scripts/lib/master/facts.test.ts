import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeName } from "../../../shared/lib/collect/names.ts";
import { refreshFacts } from "./facts.ts";

const db = (answer: unknown) => ({ rpc: async () => answer }) as unknown as SupabaseClient;

test("refreshFacts: the counts as text, and a clear message when the migration is missing", async () => {
  assert.deepEqual(await refreshFacts(db({ data: [{ result: "Matched by website", rows: 2 }], error: null })), ["Matched by website: 2"]);
  await assert.rejects(refreshFacts(db({ data: null, error: { code: "PGRST202", message: "x" } })), /Run migration 20261230000100/);
  await assert.rejects(refreshFacts(db({ data: null, error: { code: "57014", message: "timeout" } })), /timeout/);
});

test("the matching key in SQL drops the same company-form words as normalizeName", () => {
  const sql = readFileSync(new URL("../../../supabase/migrations/20261230000100_investor_facts.sql", import.meta.url), "utf8");
  const names = readFileSync(new URL("../../../shared/lib/collect/names.ts", import.meta.url), "utf8");
  const inSql = /'\( \(([a-z|]+)\)\)\+\$'/.exec(sql)![1].split("|");
  const inCode = [...names.split("LEGAL_SUFFIXES = new Set([")[1].split("]")[0].matchAll(/"(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(inSql.sort(), inCode.sort());
  assert.equal(normalizeName(`Acme ${inSql.join(" ")}`), "acme");
});
