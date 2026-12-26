import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { InvestorBrowser } from "@/components/investor-browser";
import { getSession } from "@/lib/auth";
import { loadDashboard } from "@/lib/investors/data";
import { parseView, toParams } from "@/lib/investors/filters";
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
  const result = await loadDashboard(session.db, parseView(toParams(await searchParams)));
  if (!result.ok) {
    return (
      <div role="alert" className="rounded-lg border border-line bg-surface p-6">
        <p className="font-medium text-bad">The investors could not be loaded.</p>
        <p className="mt-1 text-sm">{result.problem}</p>
        {/* A plain link: a full page load is the retry. */}
        <a href="" className="btn mt-4">Try again</a>
      </div>
    );
  }
  return <InvestorBrowser {...result.data} />;
}

function Loading() {
  return (
    <div role="status" className="flex animate-pulse flex-col gap-4">
      <span className="sr-only">Loading investors…</span>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="h-20 rounded-lg bg-accent-soft" />)}
      </div>
      <div className="h-24 rounded-lg bg-accent-soft" />
      <div className="h-96 rounded-lg bg-accent-soft" />
    </div>
  );
}
