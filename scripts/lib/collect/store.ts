// Saves checked items to Supabase with the secret-key client. Everything is saved as
// unverified. Existing rows are never overwritten: only their null fields are filled.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { InvestorType, TaskStatus } from "../../../shared/constants.ts";
import { fillNulls, findMergeableRound } from "./dedupe.ts";
import type { ModelUsage } from "./usage.ts";
import type { InvestorCandidate, ResourceCandidate, StartupCandidate } from "./validate.ts";

const ARTICLE_SOURCE = "qwen_web_search";

export interface SaveCounts {
  roundsCreated: number;
  roundsMerged: number;
  startupsCreated: number;
  investorsCreated: number;
  investorsUpdated: number;
  resourcesCreated: number;
  resourcesUpdated: number;
  resourcesUnchanged: number;
}

export const emptySaveCounts = (): SaveCounts => ({
  roundsCreated: 0, roundsMerged: 0, startupsCreated: 0, investorsCreated: 0,
  investorsUpdated: 0, resourcesCreated: 0, resourcesUpdated: 0, resourcesUnchanged: 0,
});

function check<T>(result: { data: T; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result.data;
}

// --- Tasks -----------------------------------------------------------------

export interface TaskRow {
  task_key: string;
  status: TaskStatus;
  searches_used: number;
  tokens_used: number;
}

export async function loadTasks(db: SupabaseClient): Promise<Map<string, TaskRow>> {
  const rows = check(
    await db.from("collect_tasks").select("task_key, status, searches_used, tokens_used"),
    "load collect_tasks",
  ) as TaskRow[];
  return new Map(rows.map((r) => [r.task_key, r]));
}

export async function saveTask(
  db: SupabaseClient,
  row: { task_key: string; status: TaskStatus; searches_used: number; tokens_used: number; error: string | null },
): Promise<void> {
  const finished_at = row.status === "done" || row.status === "failed" ? new Date().toISOString() : null;
  check(await db.from("collect_tasks").upsert({ ...row, finished_at }, { onConflict: "task_key" }), "save collect_tasks");
}

// --- Model usage -----------------------------------------------------------

export async function loadModelUsage(db: SupabaseClient): Promise<Map<string, ModelUsage>> {
  const rows = check(
    await db.from("model_usage").select("model, tokens_used, searches_used, exhausted_at"),
    "load model_usage",
  ) as { model: string; tokens_used: number; searches_used: number; exhausted_at: string | null }[];
  return new Map(
    rows.map((r) => [
      r.model,
      { tokens: Number(r.tokens_used) || 0, searches: r.searches_used ?? 0, exhausted: r.exhausted_at !== null },
    ]),
  );
}

/** Writes the database's running totals for one model. */
export async function saveModelUsage(db: SupabaseClient, model: string, usage: ModelUsage): Promise<void> {
  check(
    await db.from("model_usage").upsert(
      {
        model,
        tokens_used: usage.tokens,
        searches_used: usage.searches,
        exhausted_at: usage.exhausted ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "model" },
    ),
    "save model_usage",
  );
}

// --- Articles --------------------------------------------------------------

/** The raw_articles row for a source URL. Pages are never opened, so text stays null. */
async function ensureArticle(db: SupabaseClient, url: string): Promise<string> {
  const found = check(
    await db.from("raw_articles").select("id").eq("url", url).maybeSingle(),
    "find raw_article",
  ) as { id: string } | null;
  if (found) return found.id;
  const created = check(
    await db
      .from("raw_articles")
      .insert({ url, source: ARTICLE_SOURCE, title: null, text: null, published_at: null, status: "processed" })
      .select("id")
      .single(),
    "insert raw_article",
  ) as { id: string };
  return created.id;
}

// --- Investors -------------------------------------------------------------

interface InvestorFields {
  name: string;
  normalized_name: string;
  type: InvestorType | null;
  website: string | null;
  country: string | null;
  invests_in: string[] | null;
  stages: string[] | null;
  focus: string[] | null;
  source_url: string | null;
}

/** Union of two country lists, or null when both are empty. */
export function unionCodes(a: readonly string[] | null, b: readonly string[] | null): string[] | null {
  const all = [...new Set([...(a ?? []), ...(b ?? [])])];
  return all.length > 0 ? all : null;
}

async function upsertInvestor(
  db: SupabaseClient,
  fields: InvestorFields,
  counts: SaveCounts,
): Promise<string> {
  const existing = check(
    await db
      .from("investors")
      .select("id, type, website, country, invests_in, stages, focus, source_url")
      .eq("normalized_name", fields.normalized_name)
      .maybeSingle(),
    "find investor",
  ) as (Omit<InvestorFields, "name" | "normalized_name"> & { id: string }) | null;

  if (!existing) {
    const created = check(
      await db.from("investors").insert({ ...fields, status: "unverified" }).select("id").single(),
      "insert investor",
    ) as { id: string };
    counts.investorsCreated++;
    return created.id;
  }
  const { type, website, country, stages, focus, source_url } = fields;
  const patch: Record<string, unknown> = fillNulls(existing, { type, website, country, stages, focus, source_url });
  // A firm found in several countries' searches invests in all of them.
  const investsIn = unionCodes(existing.invests_in, fields.invests_in);
  if ((investsIn?.length ?? 0) > (existing.invests_in?.length ?? 0)) patch.invests_in = investsIn;
  if (Object.keys(patch).length > 0) {
    check(await db.from("investors").update(patch).eq("id", existing.id), "update investor");
    counts.investorsUpdated++;
  }
  return existing.id;
}

export async function saveInvestor(db: SupabaseClient, c: InvestorCandidate, counts: SaveCounts): Promise<void> {
  await upsertInvestor(
    db,
    {
      name: c.name, normalized_name: c.normalizedName, type: c.type, website: c.website,
      country: c.country, invests_in: c.investsIn, stages: c.stages, focus: c.focus, source_url: c.sourceUrl,
    },
    counts,
  );
}

// --- Startups and rounds ---------------------------------------------------

export async function saveStartupRound(db: SupabaseClient, c: StartupCandidate, counts: SaveCounts): Promise<void> {
  const startupFields = {
    website: c.website, country: c.country, city: c.city, category: c.category, description: c.description,
  };
  const existing = check(
    await db
      .from("startups")
      .select("id, website, country, city, category, description")
      .eq("normalized_name", c.normalizedName)
      .maybeSingle(),
    "find startup",
  ) as (typeof startupFields & { id: string }) | null;

  let startupId: string;
  if (existing) {
    startupId = existing.id;
    const patch = fillNulls(existing, startupFields);
    if (Object.keys(patch).length > 0) {
      check(await db.from("startups").update(patch).eq("id", startupId), "update startup");
    }
  } else {
    const created = check(
      await db
        .from("startups")
        .insert({ name: c.name, normalized_name: c.normalizedName, ...startupFields })
        .select("id")
        .single(),
      "insert startup",
    ) as { id: string };
    startupId = created.id;
    counts.startupsCreated++;
  }

  const rounds = check(
    await db
      .from("funding_rounds")
      .select("id, stage, announced_at, amount, currency")
      .eq("startup_id", startupId)
      .eq("stage", c.stage),
    "find rounds",
  ) as { id: string; stage: string; announced_at: string | null; amount: number | null; currency: string | null }[];

  const index = findMergeableRound(
    rounds.map((r) => ({ stage: r.stage, announcedAt: r.announced_at })),
    c,
  );
  let roundId: string;
  if (index >= 0) {
    const round = rounds[index];
    roundId = round.id;
    if (round.amount === null && c.amount !== null) {
      check(
        await db.from("funding_rounds").update({ amount: c.amount, currency: c.currency }).eq("id", roundId),
        "update round amount",
      );
    }
    counts.roundsMerged++;
  } else {
    const created = check(
      await db
        .from("funding_rounds")
        .insert({
          startup_id: startupId, stage: c.stage, announced_at: c.announcedAt,
          amount: c.amount, currency: c.currency, status: "unverified",
        })
        .select("id")
        .single(),
      "insert round",
    ) as { id: string };
    roundId = created.id;
    counts.roundsCreated++;
  }

  const articleId = await ensureArticle(db, c.sourceUrl);
  check(
    await db
      .from("round_sources")
      .upsert({ round_id: roundId, article_id: articleId }, { onConflict: "round_id,article_id", ignoreDuplicates: true }),
    "link round source",
  );

  for (const inv of c.investors) {
    const investorId = await upsertInvestor(
      db,
      {
        name: inv.name, normalized_name: inv.normalizedName, type: inv.type, website: null,
        country: null, invests_in: null, stages: null, focus: null, source_url: c.sourceUrl,
      },
      counts,
    );
    check(
      await db
        .from("round_investors")
        .upsert({ round_id: roundId, investor_id: investorId }, { onConflict: "round_id,investor_id", ignoreDuplicates: true }),
      "link round investor",
    );
  }
}

// --- Resources -------------------------------------------------------------

export async function saveResource(db: SupabaseClient, c: ResourceCandidate, counts: SaveCounts): Promise<void> {
  const fields = {
    provider: c.provider, url: c.url, amount_text: c.amountText, takes_equity: c.takesEquity,
    description: c.description, eligibility: c.eligibility, deadline: c.deadline,
  };
  let query = db
    .from("resources")
    .select("id, provider, url, amount_text, takes_equity, description, eligibility, deadline")
    .eq("type", c.type)
    .eq("normalized_name", c.normalizedName);
  query = c.country === null ? query.is("country", null) : query.eq("country", c.country);
  const existing = check(await query.maybeSingle(), "find resource") as (typeof fields & { id: string }) | null;

  if (!existing) {
    check(
      await db.from("resources").insert({
        type: c.type, name: c.name, normalized_name: c.normalizedName, country: c.country,
        ...fields, source_url: c.sourceUrl, status: "unverified",
      }),
      "insert resource",
    );
    counts.resourcesCreated++;
    return;
  }
  const patch = fillNulls(existing, fields);
  if (Object.keys(patch).length === 0) {
    counts.resourcesUnchanged++;
    return;
  }
  check(await db.from("resources").update(patch).eq("id", existing.id), "update resource");
  counts.resourcesUpdated++;
}
