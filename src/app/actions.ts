"use server";

// The dashboard's server actions. Anyone can send a request to an action, so each one checks
// the login itself.

import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { aiProblem, searchListWithAi } from "@/lib/database/ai";
import { MAX_QUESTION } from "@/lib/database/ai-limits";
import { loadRecord } from "@/lib/database/data";
import { hasFilters, parseTab, RECORD_LISTS, viewHref } from "@/lib/database/lists";
import type { Row } from "@/lib/database/rows";

const LOGGED_OUT = "Your login has ended. Please reload the page and log in again.";

export async function logout(): Promise<void> {
  const session = await getSession();
  // This browser only: other devices stay logged in.
  await session?.db.auth.signOut({ scope: "local" });
  redirect("/login");
}

export type AiSearchResult = { ok: true; href: string | null; notUsed: string[] } | { ok: false; problem: string };

/** For the tab that is open. */
export async function aiSearch(question: unknown, openTab: unknown): Promise<AiSearchResult> {
  const session = await getSession();
  if (!session) return { ok: false, problem: LOGGED_OUT };
  const text = typeof question === "string" ? question.replace(/\s+/g, " ").trim() : "";
  if (!text) return { ok: false, problem: "Type a question first." };
  if (text.length > MAX_QUESTION) return { ok: false, problem: `Please keep the question to ${MAX_QUESTION} characters.` };
  try {
    const { view, notUsed } = await searchListWithAi(session.db, parseTab(typeof openTab === "string" ? openTab : null), text);
    return { ok: true, href: hasFilters(view) ? viewHref(view) : null, notUsed };
  } catch (error) {
    return { ok: false, problem: `${aiProblem(error)} The normal filters still work.` };
  }
}

export type RecordResult = { ok: true; row: Row } | { ok: false; problem: string };

/** Every column of one record, for the side panel. */
export async function readRecord(list: unknown, id: unknown): Promise<RecordResult> {
  const session = await getSession();
  if (!session) return { ok: false, problem: LOGGED_OUT };
  const own = RECORD_LISTS.find((key) => key === list);
  if (!own || typeof id !== "number" || !Number.isSafeInteger(id)) return { ok: false, problem: "Unknown record." };
  try {
    const row = await loadRecord(session.db, own, id);
    return row ? { ok: true, row } : { ok: false, problem: "This record is no longer in the database." };
  } catch (error) {
    return { ok: false, problem: (error as Error).message };
  }
}
