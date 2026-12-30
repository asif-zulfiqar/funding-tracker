"use client";

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="state min-h-dvh">
      <h1 className="title">Something went wrong</h1>
      <p>The page could not be shown. Your data is safe.</p>
      <button type="button" onClick={() => retry()} className="btn">Try again</button>
    </main>
  );
}
