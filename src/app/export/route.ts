// Export CSV: every row that matches the filters in the URL, not only one page.

import { getSession } from "@/lib/auth";
import { loadAllRows } from "@/lib/investors/data";
import { parseView } from "@/lib/investors/filters";
import { investorsCsv } from "@/lib/investors/rows";

export const maxDuration = 60;

export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  const session = await getSession();
  if (!session) return new Response("Please log in.", { status: 401, headers });
  try {
    const rows = await loadAllRows(session.db, parseView(new URL(request.url).searchParams));
    const date = new Date().toISOString().slice(0, 10);
    return new Response(investorsCsv(rows), {
      headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="investors-${date}.csv"` },
    });
  } catch (error) {
    return new Response((error as Error).message, { status: 500, headers });
  }
}
