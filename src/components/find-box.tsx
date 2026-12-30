"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import type { AiSearchResult } from "@/app/actions";
import { MAX_QUESTION } from "@/lib/database/ai-limits";

interface Props {
  /** The search text of the URL. */
  q: string;
  maxText: number;
  /** What the search looks through. */
  searches: string;
  onSearch: (text: string) => void;
  example: string;
  ask: (question: string) => Promise<AiSearchResult>;
  onFound: (href: string) => void;
}

/** One box with a switch: search the open list, or let AI turn a question into its filters. */
export function FindBox({ q, maxText, searches, onSearch, example, ask, onFound }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [ai, setAi] = useState(false);
  const [text, setText] = useState(q);
  const [question, setQuestion] = useState("");
  const [asking, startAsking] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const [notUsed, setNotUsed] = useState<string[]>([]);
  // Another search text in the URL (a removed filter, the Back button) shows in the box again.
  const [shown, setShown] = useState(q);
  if (shown !== q) {
    setShown(q);
    setText(q);
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ai) return onSearch(text);
    if (asking || !question.trim()) return;
    setProblem(null);
    setNotUsed([]);
    startAsking(async () => {
      try {
        const result = await ask(question);
        if (!result.ok) return setProblem(result.problem);
        setNotUsed(result.notUsed);
        if (result.href) onFound(result.href);
        else setProblem("No filter fits this question, so nothing was changed.");
      } catch {
        setProblem("The server did not answer. The normal filters still work.");
      }
    });
  };
  const choose = (next: boolean) => {
    setAi(next);
    input.current?.focus();
  };
  // Enter sends too; the button appears when there is something to send.
  const waiting = ai ? question.trim() !== "" : text.trim() !== q;

  return (
    <div className="grid gap-1.5">
      <form role="search" onSubmit={submit} className="find">
        <div role="group" aria-label="Search or ask AI" className="seg">
          <button type="button" aria-pressed={!ai} onClick={() => choose(false)}>Search</button>
          <button type="button" aria-pressed={ai} onClick={() => choose(true)}>Ask AI</button>
        </div>
        <input
          ref={input}
          type="search"
          value={ai ? question : text}
          onChange={(e) => (ai ? setQuestion : setText)(e.target.value)}
          maxLength={ai ? MAX_QUESTION : maxText}
          placeholder={ai ? `Example: ${example}` : searches}
          aria-label={ai ? "Ask AI for filters" : `Search: ${searches}`}
          aria-describedby={ai ? "ai-help" : undefined}
          enterKeyHint={ai ? "send" : "search"}
        />
        {waiting && <button type="submit" disabled={asking} className="btn btn-primary">{!ai ? "Search" : asking ? "Asking…" : "Ask"}</button>}
      </form>
      {ai && <p id="ai-help" className="text-[13px] text-muted">AI only sets the filters below. It replaces the current ones.</p>}
      <div aria-live="polite" className="text-[13px] empty:hidden">
        {ai && problem && <p className="text-bad">{problem}</p>}
        {ai && notUsed.length > 0 && <p className="text-warn">Not used from your question: {notUsed.join("; ")}</p>}
      </div>
    </div>
  );
}
