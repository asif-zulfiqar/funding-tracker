"use client";

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="text-muted">The page could not be shown. Your data is safe.</p>
      <button type="button" onClick={() => retry()} className="btn">Try again</button>
    </main>
  );
}
