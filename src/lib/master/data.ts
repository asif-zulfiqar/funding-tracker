// Database reads for the master lists, always with the logged-in user's client.

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LISTS, masterConditions, masterOrder, PAGE_SIZE, readMenus, RECORD_LISTS, type ListKey, type MasterView, type Menus, type RecordList, type Tab } from "./lists.ts";
import { masterCsv, type MasterRow } from "./rows.ts";

const EXPORT_PAGE = 1000; // Supabase returns at most 1000 rows per request

/** A database error in words the owner can act on. */
export function masterProblem(error: { message: string; code?: string }): string {
  if (["PGRST205", "PGRST202", "42P01", "42883", "42703"].includes(error.code ?? "")) {
    return "The master lists are not ready. Run the migrations 20261229000100_master_lists.sql, 20261229000200_master_search.sql, 20261229000300_master_all.sql and 20261230000100_investor_facts.sql in Supabase, in that order.";
  }
  return `The database did not answer as expected: ${error.message || error.code || "no connection"}`;
}

/** Rows per tab ("all" is the four lists together); null when a table could not be counted. */
export async function loadTabCounts(db: SupabaseClient): Promise<Record<Tab, number | null>> {
  const count = async (table: string) => {
    const { count: n, error } = await db.from(table).select("id", { count: "exact", head: true });
    return error ? null : n;
  };
  const [checked, ...lists] = await Promise.all([count("investors"), ...RECORD_LISTS.map((key) => count(LISTS[key].table))]);
  const all = lists.reduce<number | null>((sum, n) => (sum === null || n === null ? null : sum + n), 0);
  return { ...(Object.fromEntries(RECORD_LISTS.map((key, i) => [key, lists[i]])) as Record<RecordList, number | null>), all, checked };
}

export async function loadMenus(db: SupabaseClient, list: ListKey): Promise<Menus> {
  const { data, error } = await (
    list === "all" ? db.rpc("master_all_menus") : list === "investors" ? db.rpc("master_investor_menus") : db.rpc("master_menus", { list })
  );
  if (error) throw new Error(masterProblem(error));
  return readMenus(data);
}

/** The columns to read. A row of "All" is known by its source_table and source_id. */
const columnsOf = (list: ListKey): string => [...(list === "all" ? [] : ["id"]), ...LISTS[list].columns.map((col) => col.key)].join(", ");

/** One record with every column of its own list, or null when it is gone. */
export async function loadRecord(db: SupabaseClient, list: RecordList, id: number): Promise<MasterRow | null> {
  const { data, error } = await db.from(LISTS[list].view).select(columnsOf(list)).eq("id", id).maybeSingle();
  if (error) throw new Error(masterProblem(error));
  return data as unknown as MasterRow | null;
}

function rowsQuery(db: SupabaseClient, view: MasterView, count: boolean) {
  const list = LISTS[view.list];
  let query = db.from(list.view).select(columnsOf(view.list), count ? { count: "exact" } : {});
  for (const c of masterConditions(view)) query = "or" in c ? query.or(c.or) : query.filter(c.column, c.operator, c.value);
  for (const o of masterOrder(view)) query = query.order(o.column, { ascending: o.ascending, nullsFirst: false });
  return query;
}

export interface MasterData {
  view: MasterView;
  /** Whole rows: the side panel needs no second request, except on "All". */
  rows: MasterRow[];
  matches: number;
  menus: Menus;
}

async function pageRows(db: SupabaseClient, view: MasterView): Promise<Omit<MasterData, "menus">> {
  const from = (view.page - 1) * PAGE_SIZE;
  const { data, error, count } = await rowsQuery(db, view, true).range(from, from + PAGE_SIZE - 1);
  // PGRST103: the page is past the end (an old link, or fewer rows now). Show the first page.
  if (error?.code === "PGRST103" && view.page > 1) return pageRows(db, { ...view, page: 1 });
  if (error) throw new Error(masterProblem(error));
  return { view, rows: (data ?? []) as unknown as MasterRow[], matches: count ?? 0 };
}

export async function loadMaster(db: SupabaseClient, view: MasterView): Promise<{ ok: true; data: MasterData } | { ok: false; problem: string }> {
  try {
    const [page, menus] = await Promise.all([pageRows(db, view), loadMenus(db, view.list)]);
    return { ok: true, data: { ...page, menus } };
  } catch (error) {
    return { ok: false, problem: (error as Error).message };
  }
}

/**
 * The CSV of every row that matches, read and sent in parts, so memory stays small. The first
 * part is read before this returns: a database problem is an error page, not a broken file. A
 * problem later on, or fewer rows than counted, breaks off the download instead of ending it as
 * if it were complete.
 */
export async function masterCsvStream(db: SupabaseClient, view: MasterView): Promise<ReadableStream<Uint8Array>> {
  const read = async (from: number, count: boolean) => {
    const result = await rowsQuery(db, view, count).range(from, from + EXPORT_PAGE - 1);
    if (result.error) throw new Error(masterProblem(result.error));
    return { rows: (result.data ?? []) as unknown as MasterRow[], count: result.count };
  };
  const first = await read(0, true);
  const total = first.count ?? 0;
  const encoder = new TextEncoder();
  let rows = first.rows;
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (sent > 0) rows = (await read(sent, false)).rows;
        if (rows.length === 0 && sent < total) throw new Error("The list changed during the export. Please try again.");
        controller.enqueue(encoder.encode(masterCsv(view.list, rows, sent === 0)));
        sent += rows.length;
        rows = [];
        if (sent >= total) controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
}
