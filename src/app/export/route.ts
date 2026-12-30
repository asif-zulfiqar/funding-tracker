// Export CSV: every row of the open tab that matches the filters in the URL, not only one page.

import { getSession } from "@/lib/auth";
import { csvStream } from "@/lib/database/data";
import { LISTS, parseTab, parseView } from "@/lib/database/lists";

export const maxDuration = 300;

export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  const session = await getSession();
  if (!session) return new Response("Please log in.", { status: 401, headers });
  const params = new URL(request.url).searchParams;
  const tab = parseTab(params.get("tab"));
  const slug = LISTS[tab].tab.toLowerCase().replace(/[^a-z]+/g, "-");
  const name = `${slug}-${new Date().toISOString().slice(0, 10)}.csv`;
  try {
    // A list can have tens of thousands of rows: it is streamed, part by part.
    const body = await csvStream(session.db, parseView(tab, params));
    return new Response(body, {
      headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` },
    });
  } catch (error) {
    return new Response((error as Error).message, { status: 500, headers });
  }
}
