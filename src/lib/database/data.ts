// Database reads for the Overview and the ten lists, always with the logged-in user's client. They
// read the views, tables and functions of the migrations 20261230000200, 20261230000300,
// 20261231000100 and 20261231000200 only.

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { allColumns, isMixed, LIST_KEYS, LISTS, PAGE_SIZE, readMenus, tableColumns, viewConditions, viewOrder, type ListKey, type ListView, type Menus, type OpenList } from "./lists.ts";
import { rowsCsv, shortRow, type Row } from "./rows.ts";

const EXPORT_PAGE = 1000; // Supabase returns at most 1000 rows per request
const DIRECT_ROWS = 1000;
const IDS_PER_REQUEST = 500; // they travel in the address of the request

/** A database error in words the owner can act on. */
export function databaseProblem(error: { message: string; code?: string }, list: ListKey): string {
  if (["PGRST205", "PGRST202", "42P01", "42883", "42703"].includes(error.code ?? "")) {
    if (list === "enrichment") return "This list is not ready. Run the migrations 20261231000100_enrichment.sql and 20261231000200_enrichment_contact.sql in Supabase, in that order, then npm run import:enrichment.";
    return "The lists are not ready. Run the migrations 20261230000200_owner_database.sql and 20261230000300_database_views.sql in Supabase, in that order.";
  }
  if (error.code === "57014") return "The database took too long to answer. Please try again, or add a filter.";
  return `The database did not answer as expected: ${error.message || error.code || "no connection"}`;
}

/** Records per tab, counted now; null when they could not be counted. */
export async function loadTabCounts(db: SupabaseClient): Promise<Record<ListKey, number | null>> {
  // Enrichment is counted apart: its investors are in the other lists, so they are not in the total of "All".
  const [{ data, error }, enrichment] = await Promise.all([db.rpc("db_tab_counts"), db.from("db_enrichment").select("id", { count: "exact" }).limit(1)]);
  const counts = new Map<string, number>(error ? [] : ((data ?? []) as { list: string; records: number }[]).map((r) => [r.list, Number(r.records)]));
  if (!enrichment.error && enrichment.count !== null) counts.set(LISTS.enrichment.source, enrichment.count);
  return Object.fromEntries(LIST_KEYS.map((key) => [key, counts.get(LISTS[key].source) ?? null])) as Record<ListKey, number | null>;
}

/**
 * The First Priority investors for the Overview, highest score first. There are a few dozen of them;
 * 1,000 is the most rows Supabase returns at once.
 */
export async function loadFirstPriority(db: SupabaseClient): Promise<{ ok: true; rows: Row[] } | { ok: false; problem: string }> {
  const { data, error } = await db
    .from("db_view_enrichment")
    .select("record_id, name, country, partner, email, email_status, why_contact")
    .eq("priority", "First")
    .order("score", { ascending: false, nullsFirst: false })
    .order("rank")
    .order("record_id")
    .limit(1000);
  return error ? { ok: false, problem: databaseProblem(error, "enrichment") } : { ok: true, rows: data as unknown as Row[] };
}

export async function loadMenus(db: SupabaseClient, list: ListKey): Promise<Menus> {
  if (list === "enrichment") {
    const { data, error } = await db.rpc("db_enrichment_menus");
    if (error) throw new Error(databaseProblem(error, list));
    return readMenus(list, data);
  }
  const { data, error } = await db.from("db_saved_menus").select("menus").eq("list", LISTS[list].source).maybeSingle();
  if (error) throw new Error(databaseProblem(error, list));
  return readMenus(list, (data as { menus: unknown } | null)?.menus);
}

/** One record with every column of its own list and our findings, or null when it is gone. */
export async function loadRecord(db: SupabaseClient, list: OpenList, id: number): Promise<Row | null> {
  const { data, error } = await db.from(LISTS[list].view).select(allColumns(list).join(", ")).eq("record_id", id).maybeSingle();
  if (error) throw new Error(databaseProblem(error, list));
  return data as unknown as Row | null;
}

function rowsQuery(db: SupabaseClient, view: ListView, columns: readonly string[], count: boolean) {
  let query = db.from(LISTS[view.list].view).select(columns.join(", "), count ? { count: "exact" } : {});
  for (const c of viewConditions(view)) query = query.filter(c.column, c.operator, c.value);
  for (const o of viewOrder(view)) query = query.order(o.column, { ascending: o.ascending, nullsFirst: false });
  return query;
}

const rowKey = (row: Row): string => `${row.record_table ?? ""}:${row.record_id}`;

/**
 * Some rows of the view, in its order. Far down a list the database would join and sort every row
 * it skips, so there the keys are read first (from an index), then the rows of those keys.
 * After the first row the count is a request of its own: with a count, PostgREST answers a range
 * past the end with an error (416) that some versions send broken.
 */
async function readRows(db: SupabaseClient, view: ListView, columns: readonly string[], from: number, size: number, count: boolean): Promise<{ rows: Row[]; count: number }> {
  const deep = from >= DIRECT_ROWS;
  const keys = isMixed(view.list) ? ["record_table", "record_id"] : ["record_id"];
  const [result, counted] = await Promise.all([
    rowsQuery(db, view, deep ? keys : columns, count && from === 0).range(from, from + size - 1),
    count && from > 0 ? rowsQuery(db, view, ["record_id"], true).limit(1) : null,
  ]);
  const problem = result.error ?? counted?.error;
  if (problem) throw new Error(databaseProblem(problem, view.list));
  const rows = (result.data ?? []) as unknown as Row[];
  const total = (counted ?? result).count ?? 0;
  if (!deep) return { rows, count: total };

  const ids = new Map<string, number[]>();
  for (const row of rows) {
    const table = String(row.record_table ?? "");
    ids.set(table, [...(ids.get(table) ?? []), row.record_id]);
  }
  const parts = [...ids].flatMap(([table, all]) =>
    Array.from({ length: Math.ceil(all.length / IDS_PER_REQUEST) }, (_, i) => ({ table, part: all.slice(i * IDS_PER_REQUEST, (i + 1) * IDS_PER_REQUEST) })),
  );
  const found = new Map<string, Row>();
  await Promise.all(parts.map(async ({ table, part }) => {
    let query = db.from(LISTS[view.list].view).select([...new Set([...keys, ...columns])].join(", ")).in("record_id", part);
    if (isMixed(view.list)) query = query.eq("record_table", table);
    const { data, error } = await query;
    if (error) throw new Error(databaseProblem(error, view.list));
    for (const row of data as unknown as Row[]) found.set(rowKey(row), row);
  }));
  return { rows: rows.flatMap((row) => found.get(rowKey(row)) ?? []), count: total };
}

export interface ListData {
  view: ListView;
  /** Only the columns of the table, long cells shortened. The side panel reads the whole record. */
  rows: Row[];
  matches: number;
  menus: Menus;
}

async function pageRows(db: SupabaseClient, view: ListView): Promise<Omit<ListData, "menus">> {
  const { rows, count } = await readRows(db, view, tableColumns(view.list), (view.page - 1) * PAGE_SIZE, PAGE_SIZE, true);
  // Past the end (an old link, or fewer rows now): show the first page.
  if (rows.length === 0 && view.page > 1) return pageRows(db, { ...view, page: 1 });
  return { view, rows: rows.map(shortRow), matches: count };
}

export async function loadList(db: SupabaseClient, view: ListView): Promise<{ ok: true; data: ListData } | { ok: false; problem: string }> {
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
export async function csvStream(db: SupabaseClient, view: ListView): Promise<ReadableStream<Uint8Array>> {
  const columns = allColumns(view.list);
  const first = await readRows(db, view, columns, 0, EXPORT_PAGE, true);
  const total = first.count;
  const encoder = new TextEncoder();
  let rows = first.rows;
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (sent > 0) {
          ({ rows } = await readRows(db, view, columns, sent, EXPORT_PAGE, false));
          if (rows.length !== Math.min(EXPORT_PAGE, total - sent)) throw new Error("The list changed during the export. Please try again.");
        }
        controller.enqueue(encoder.encode(rowsCsv(view.list, rows, sent === 0)));
        sent += rows.length;
        rows = [];
        if (sent >= total) controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
}
