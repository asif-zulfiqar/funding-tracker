// Fills the dashboard's search table and menu counts from the owner's lists, inside the database
// (functions of migration 20261230000300). One list per request, so that none takes long.

import type { SupabaseClient } from "@supabase/supabase-js";

export const DATABASE_TABLES = ["db_firms", "db_angels", "db_companies", "db_grants", "db_accelerators", "db_loans", "db_perks"] as const;

/** One line for each part. Throws when a part fails, or when a count is not the number of records. */
export async function refreshDatabase(db: SupabaseClient, log: (line: string) => void): Promise<void> {
  const call = async (name: string, args?: object) => {
    const { data, error } = await db.rpc(name, args);
    if (error?.code === "PGRST202") throw new Error(`${name} is missing. Run migration 20261230000300_database_views.sql.`);
    if (error) throw new Error(`${name}: ${error.message || error.code}`);
    return data as unknown;
  };
  for (const table of DATABASE_TABLES) {
    const written = await call("refresh_database_list", { only_list: table });
    const { count, error } = await db.from("db_records").select("record_id", { count: "exact", head: true }).eq("record_table", table);
    if (error) throw new Error(`db_records: ${error.message || error.code}`);
    const { count: own, error: ownError } = await db.from(table).select("id", { count: "exact", head: true });
    if (ownError) throw new Error(`${table}: ${ownError.message || ownError.code}`);
    if (count !== own) throw new Error(`${table}: ${own} record(s), but ${count} in the search table. Run npm run refresh:database again.`);
    log(`${table}: ${count} record(s) on the dashboard, ${written} new or changed`);
  }
  await call("refresh_database_menus");
  log("Menu counts saved");
}
