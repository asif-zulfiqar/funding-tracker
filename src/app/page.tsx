import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ListBrowser } from "@/components/list-browser";
import { Overview } from "@/components/overview";
import { Header, Shell, type Counts } from "@/components/shell";
import { ListLoading, OverviewLoading, Problem } from "@/components/states";
import { getSession, type Session } from "@/lib/auth";
import { loadFirstPriority, loadList, loadTabCounts } from "@/lib/database/data";
import { LISTS, pageTitle, parsePage, parseView, type ListKey } from "@/lib/database/lists";

// "Ask AI" may try more than one model.
export const maxDuration = 60;

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <Suspense fallback={<Shell current={null} counts={null}><ListLoading title="" /></Shell>}>
      <Dashboard searchParams={searchParams} />
    </Suspense>
  );
}

async function Dashboard({ searchParams }: Pick<PageProps<"/">, "searchParams">) {
  // Only for a real request: the session check reads the clock, which a prerender may not do.
  await connection();
  const session = await getSession();
  if (!session) redirect("/login");
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) for (const v of [value ?? []].flat()) params.append(key, v);
  const page = parsePage(params);
  // Not awaited: the page does not wait for the numbers in the sidebar.
  const counts = loadTabCounts(session.db);
  return (
    <Shell current={page} counts={counts}>
      {/* The key shows the loading state at once when another list opens, not when a filter changes. */}
      <Suspense key={page} fallback={page === "overview" ? <OverviewLoading /> : <ListLoading title={pageTitle(page)} />}>
        {page === "overview" ? <OverviewPage session={session} counts={counts} /> : <ListPage session={session} list={page} params={params} />}
      </Suspense>
    </Shell>
  );
}

async function OverviewPage({ session, counts }: { session: Session; counts: Promise<Counts> }) {
  return <Overview first={await loadFirstPriority(session.db)} counts={counts} />;
}

async function ListPage({ session, list, params }: { session: Session; list: ListKey; params: URLSearchParams }) {
  const result = await loadList(session.db, parseView(list, params));
  if (result.ok) return <ListBrowser {...result.data} />;
  return (
    <>
      <Header title={LISTS[list].tab} />
      <Problem title="This list could not be loaded" text={result.problem} />
    </>
  );
}
