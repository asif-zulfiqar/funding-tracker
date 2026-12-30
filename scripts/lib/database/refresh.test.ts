import assert from "node:assert/strict";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DATABASE_TABLES, refreshDatabase } from "./refresh.ts";

/** A made-up database: every list has 3 records, the search table has `searched`. */
function fakeDb(searched: number, rpcError: { code?: string; message: string } | null = null) {
  const calls: string[] = [];
  const db = {
    rpc: async (name: string, args?: { only_list: string }) => {
      calls.push(args ? `${name} ${args.only_list}` : name);
      return { data: 2, error: rpcError };
    },
    from: (table: string) => {
      const result = { count: table === "db_records" ? searched : 3, error: null };
      return { select: () => Object.assign(Promise.resolve(result), { eq: async () => result }) };
    },
  } as unknown as SupabaseClient;
  return { db, calls };
}

test("refreshes one list at a time, then the menus", async () => {
  const { db, calls } = fakeDb(3);
  const lines: string[] = [];
  await refreshDatabase(db, (line) => lines.push(line));
  assert.deepEqual(calls, [...DATABASE_TABLES.map((t) => `refresh_database_list ${t}`), "refresh_database_menus"]);
  assert.equal(lines[0], "db_firms: 3 record(s) on the dashboard, 2 new or changed");
  assert.equal(lines.length, 8);
});

test("stops when records are missing, or the migration was not run", async () => {
  await assert.rejects(refreshDatabase(fakeDb(2).db, () => {}), /db_firms: 3 record\(s\), but 2 in the search table/);
  await assert.rejects(refreshDatabase(fakeDb(3, { code: "PGRST202", message: "x" }).db, () => {}), /Run migration 20261230000300/);
});
