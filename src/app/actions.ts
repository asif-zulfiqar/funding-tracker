"use server";

// The dashboard's server actions. Anyone can send a request to an action, so each one checks
// the login itself.

import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { aiProblem, enrichInvestor, searchListWithAi, searchWithAi } from "@/lib/investors/ai";
import { hasFilters, MAX_QUESTION } from "@/lib/investors/ai-filters";
import { loadDetails, type InvestorDetails } from "@/lib/investors/data";
import { viewHref } from "@/lib/investors/filters";
import { loadRecord } from "@/lib/master/data";
import * as master from "@/lib/master/lists";
import type { MasterRow } from "@/lib/master/rows";

const LOGGED_OUT = "Your login has ended. Please reload the page and log in again.";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function logout(): Promise<void> {
  const session = await getSession();
  // This browser only: other devices stay logged in.
  await session?.db.auth.signOut({ scope: "local" });
  redirect("/login");
}

export type AiSearchResult = { ok: true; href: string | null; notUsed: string[] } | { ok: false; problem: string };

/** For the tab that is open: "checked" or one of the master lists. */
export async function aiSearch(question: unknown, openTab: unknown): Promise<AiSearchResult> {
  const session = await getSession();
  if (!session) return { ok: false, problem: LOGGED_OUT };
  const text = typeof question === "string" ? question.replace(/\s+/g, " ").trim() : "";
  if (!text) return { ok: false, problem: "Type a question first." };
  if (text.length > MAX_QUESTION) return { ok: false, problem: `Please keep the question to ${MAX_QUESTION} characters.` };
  const tab = master.parseTab(typeof openTab === "string" ? openTab : null);
  try {
    if (tab !== "checked") {
      const { view, notUsed } = await searchListWithAi(session.db, tab, text);
      return { ok: true, href: master.hasFilters(view) ? master.masterHref(view) : null, notUsed };
    }
    const { view, notUsed } = await searchWithAi(session.db, text);
    return { ok: true, href: hasFilters(view) ? viewHref(view) : null, notUsed };
  } catch (error) {
    return { ok: false, problem: `${aiProblem(error)} The normal filters still work.` };
  }
}

export type DetailsResult = { ok: true; details: InvestorDetails } | { ok: false; problem: string };

export async function investorDetails(id: unknown): Promise<DetailsResult> {
  const session = await getSession();
  if (!session) return { ok: false, problem: LOGGED_OUT };
  if (typeof id !== "string" || !UUID.test(id)) return { ok: false, problem: "Unknown investor." };
  try {
    const details = await loadDetails(session.db, id);
    return details ? { ok: true, details } : { ok: false, problem: "This investor is no longer in the database." };
  } catch (error) {
    return { ok: false, problem: (error as Error).message };
  }
}

export type RecordResult = { ok: true; row: MasterRow } | { ok: false; problem: string };

/** Every column of one record, for the side panel of the "All" tab. */
export async function masterRecord(list: unknown, id: unknown): Promise<RecordResult> {
  const session = await getSession();
  if (!session) return { ok: false, problem: LOGGED_OUT };
  const own = master.RECORD_LISTS.find((key) => key === list);
  if (!own || typeof id !== "number" || !Number.isSafeInteger(id)) return { ok: false, problem: "Unknown record." };
  try {
    const row = await loadRecord(session.db, own, id);
    return row ? { ok: true, row } : { ok: false, problem: "This record is no longer in the database." };
  } catch (error) {
    return { ok: false, problem: (error as Error).message };
  }
}

export type EnrichResult = { ok: boolean; message: string; details: InvestorDetails | null };

export async function enrich(id: unknown): Promise<EnrichResult> {
  const session = await getSession();
  if (!session) return { ok: false, message: LOGGED_OUT, details: null };
  if (typeof id !== "string" || !UUID.test(id)) return { ok: false, message: "Unknown investor.", details: null };
  try {
    const { read, message } = await enrichInvestor(session.db, id);
    return { ok: read, message, details: await loadDetails(session.db, id) };
  } catch (error) {
    return { ok: false, message: aiProblem(error), details: null };
  }
}
