import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ListBrowser } from "@/components/list-browser";
import { getSession, type Session } from "@/lib/auth";
import { loadList, loadTabCounts } from "@/lib/database/data";
import { LIST_KEYS, LISTS, parseTab, parseView, type ListKey } from "@/lib/database/lists";
import { logout } from "./actions";

// "Ask with AI" may try more than one model.
export const maxDuration = 60;

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <main className="mx-auto flex w-full max-w-[1500px] flex-1 flex-col gap-5 p-4 md:p-6">
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-xl font-semibold tracking-tight">Funding Tracker</h1>
        <form action={logout}><button type="submit" className="btn">Log out</button></form>
      </header>
      <Suspense fallback={<Loading />}>
        <Dashboard searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Dashboard({ searchParams }: Pick<PageProps<"/">, "searchParams">) {
  // Only for a real request: the session check reads the clock, which a prerender may not do.
  await connection();
  const session = await getSession();
  if (!session) redirect("/login");
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) for (const v of [value ?? []].flat()) params.append(key, v);
  const tab = parseTab(params.get("tab"));
  const [counts, content] = await Promise.all([loadTabCounts(session.db), loadTab(session, tab, params)]);
  return (
    <>
      <Tabs open={tab} counts={counts} />
      {content}
    </>
  );
}

async function loadTab({ db }: Session, tab: ListKey, params: URLSearchParams) {
  const result = await loadList(db, parseView(tab, params));
  return result.ok ? <ListBrowser key={tab} {...result.data} /> : <Problem title="This list could not be loaded." text={result.problem} />;
}

function Tabs({ open, counts }: { open: ListKey; counts: Record<ListKey, number | null> }) {
  const number = (n: number | null) => (n === null ? "–" : n.toLocaleString("en-US"));
  return (
    <div className="flex flex-col gap-3">
      <p><strong className="text-2xl font-semibold tabular-nums">{number(counts.all)}</strong> <span className="text-sm text-muted">records in all lists</span></p>
      <nav aria-label="Lists" className="flex gap-1 overflow-x-auto border-b border-line">
        {LIST_KEYS.map((key) => (
          <Link
            key={key}
            href={key === "all" ? "/" : `/?tab=${key}`}
            scroll={false}
            aria-current={key === open ? "page" : undefined}
            className={`border-b-2 px-3 py-2 text-sm whitespace-nowrap ${key === open ? "border-accent font-medium" : "border-transparent text-muted hover:text-foreground"}`}
          >
            {LISTS[key].tab} <span className="text-xs tabular-nums">{number(counts[key])}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}

function Problem({ title, text }: { title: string; text: string }) {
  return (
    <div role="alert" className="rounded-lg border border-line bg-surface p-6">
      <p className="font-medium text-bad">{title}</p>
      <p className="mt-1 text-sm">{text}</p>
      {/* A plain link: a full page load is the retry. */}
      <a href="" className="btn mt-4">Try again</a>
    </div>
  );
}

function Loading() {
  return (
    <div role="status" className="flex animate-pulse flex-col gap-4">
      <span className="sr-only">Loading…</span>
      <div className="h-20 rounded-lg bg-accent-soft" />
      <div className="h-24 rounded-lg bg-accent-soft" />
      <div className="h-96 rounded-lg bg-accent-soft" />
    </div>
  );
}
