// Export CSV: every row of the open tab that matches the filters in the URL, not only one page.

import { getSession } from "@/lib/auth";
import { loadAllRows } from "@/lib/investors/data";
import { parseView } from "@/lib/investors/filters";
import { investorsCsv } from "@/lib/investors/rows";
import { masterCsvStream } from "@/lib/master/data";
import { parseMaster, parseTab } from "@/lib/master/lists";

export const maxDuration = 300;

export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  const session = await getSession();
  if (!session) return new Response("Please log in.", { status: 401, headers });
  const params = new URL(request.url).searchParams;
  const tab = parseTab(params.get("tab"));
  const name = `${tab === "checked" ? "investors" : tab === "all" ? "all-records" : `all-${tab}`}-${new Date().toISOString().slice(0, 10)}.csv`;
  try {
    // A master list can have tens of thousands of rows: it is streamed, part by part.
    const body = tab === "checked"
      ? investorsCsv(await loadAllRows(session.db, parseView(params)))
      : await masterCsvStream(session.db, parseMaster(tab, params));
    return new Response(body, {
      headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` },
    });
  } catch (error) {
    return new Response((error as Error).message, { status: 500, headers });
  }
}
