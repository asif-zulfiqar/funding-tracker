import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { InvestorBrowser } from "@/components/investor-browser";
import { MasterBrowser } from "@/components/master-browser";
import { getSession, type Session } from "@/lib/auth";
import { loadDashboard } from "@/lib/investors/data";
import { parseView, toParams } from "@/lib/investors/filters";
import { loadMaster, loadTabCounts } from "@/lib/master/data";
import { LIST_KEYS, LISTS, parseMaster, parseTab, type Tab } from "@/lib/master/lists";
import { logout } from "./actions";

// "Enrich with AI" waits at least 2 seconds between page requests, so it can take a while.
export const maxDuration = 300;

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
  const params = toParams(await searchParams);
  const tab = parseTab(params.get("tab"));
  const [counts, content] = await Promise.all([loadTabCounts(session.db), loadTab(session, tab, params)]);
  return (
    <>
      <Tabs open={tab} counts={counts} />
      {content}
    </>
  );
}

async function loadTab({ db }: Session, tab: Tab, params: URLSearchParams) {
  if (tab === "checked") {
    const result = await loadDashboard(db, parseView(params));
    return result.ok ? <InvestorBrowser {...result.data} /> : <Problem title="The investors could not be loaded." text={result.problem} />;
  }
  const result = await loadMaster(db, parseMaster(tab, params));
  return result.ok ? <MasterBrowser key={tab} {...result.data} /> : <Problem title="This list could not be loaded." text={result.problem} />;
}

function Tabs({ open, counts }: { open: Tab; counts: Record<Tab, number | null> }) {
  const number = (n: number | null) => (n === null ? "–" : n.toLocaleString("en-US"));
  const lists = LIST_KEYS.map((key) => counts[key]);
  const total = lists.some((n) => n === null) ? null : lists.reduce<number>((sum, n) => sum + (n ?? 0), 0);
  const tabs: { key: Tab; label: string }[] = [...LIST_KEYS.map((key) => ({ key, label: LISTS[key].tab })), { key: "checked", label: "AI-checked" }];
  return (
    <div className="flex flex-col gap-3">
      <p><strong className="text-2xl font-semibold tabular-nums">{number(total)}</strong> <span className="text-sm text-muted">records in all lists</span></p>
      <nav aria-label="Lists" className="flex gap-1 overflow-x-auto border-b border-line">
        {tabs.map(({ key, label }) => (
          <Link
            key={key}
            href={key === "investors" ? "/" : `/?tab=${key}`}
            scroll={false}
            aria-current={key === open ? "page" : undefined}
            className={`border-b-2 px-3 py-2 text-sm whitespace-nowrap ${key === open ? "border-accent font-medium" : "border-transparent text-muted hover:text-foreground"}`}
          >
            {label} <span className="text-xs tabular-nums">{number(counts[key])}</span>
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
