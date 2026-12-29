"use client";

import { useState, useTransition, type FormEvent } from "react";
import { aiSearch } from "@/app/actions";
import { MAX_QUESTION } from "@/lib/investors/limits";
import type { Tab } from "@/lib/master/lists";

/** Turns a question into the filters of the open tab. */
export function AiBox({ tab, example, onFound }: { tab: Tab; example: string; onFound: (href: string) => void }) {
  const [question, setQuestion] = useState("");
  const [asking, startAsking] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const [notUsed, setNotUsed] = useState<string[]>([]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (asking) return;
    setProblem(null);
    setNotUsed([]);
    startAsking(async () => {
      try {
        const result = await aiSearch(question, tab);
        if (!result.ok) return setProblem(result.problem);
        setNotUsed(result.notUsed);
        if (result.href) onFound(result.href);
        else setProblem("No filter fits this question, so nothing was changed.");
      } catch {
        setProblem("The server did not answer. The normal filters still work.");
      }
    });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <label htmlFor="ai-question" className="text-sm font-medium">Ask with AI</label>
      <div className="flex gap-2">
        <input id="ai-question" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={MAX_QUESTION} placeholder={example} className="field" />
        <button type="submit" disabled={asking || !question.trim()} className="btn btn-primary">{asking ? "Asking…" : "Ask"}</button>
      </div>
      <p className="text-xs text-muted">AI only sets the filters below. It replaces the current ones.</p>
      <div aria-live="polite" className="text-sm">
        {problem && <p className="text-bad">{problem}</p>}
        {notUsed.length > 0 && <p className="text-warn">Not used from your question: {notUsed.join("; ")}</p>}
      </div>
    </form>
  );
}
