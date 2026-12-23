// Prompts for each task kind. Every prompt asks for JSON only, in the shape {"items": [...]}.

import type { Lookback, Task, TaskKind } from "./tasks.ts";

const COMMON_RULES = `Rules:
- Use web search. Return JSON only: no prose, no markdown, no code fences.
- Every item must have "source_url": the exact URL of a page from your web search results that states the facts in the item.
- Prefer these sources when the search returns them: the company's own website, investors' own websites, and official program pages. Use news or listing pages when no such source states the facts.
- Use null for any value the source does not state. Never guess, estimate or infer.
- Return at most 30 items. If you find nothing, return {"items":[]}.`;

const STARTUP_SHAPE = `{"items":[{"startup_name":"string","website":"https://... or null","country_code":"ISO 3166-1 alpha-2 code of the country where the startup is based. Use the country the source states. If the source gives only a city, use the country of that city, but if that city name exists in more than one country, use null","city":"city where the startup is based, as the source states it, or null","description":"one sentence on what it does, or null","stage":"pre_seed or seed","amount":"number in the original currency, e.g. 1500000 for $1.5 million, or null","currency":"ISO 4217 code of the original currency, e.g. USD, AED, PKR, or null","announced_at":"YYYY-MM-DD date the round was announced, or null","investors":[{"name":"string","type":"vc, angel, other or null"}],"source_url":"https://..."}]}`;

const INVESTOR_SHAPE = `{"items":[{"name":"string","website":"https://... the firm's or person's own website, or null","country_code":"ISO 3166-1 alpha-2 code of the country where it is based, or null","invests_in":["ISO 3166-1 alpha-2 codes of countries the source says it invests in"],"stages":["any of: pre_seed, seed, series_a, series_b, growth"],"focus":["sectors or themes as the source states them"],"source_url":"https://..."}]}`;

const RESOURCE_SHAPE = (types: string) =>
  `{"items":[{"type":"${types}","name":"string","provider":"organisation that runs it, or null","country_code":"ISO 3166-1 alpha-2 code of the country it is for, or null if it is global","url":"https://... official page, or null","amount_text":"amount exactly as the source states it, or null","takes_equity":"true, false, or null if the source does not say","description":"one sentence, or null","eligibility":"who can apply, as the source states it, or null","deadline":"as the source states it, e.g. 2027-01-31 or rolling, or null","source_url":"https://..."}]}`;

export const SHAPES: Record<TaskKind, string> = {
  startups: STARTUP_SHAPE,
  vc_firms: INVESTOR_SHAPE,
  angels: INVESTOR_SHAPE,
  directories: RESOURCE_SHAPE("directory"),
  accelerators: RESOURCE_SHAPE("accelerator or incubator"),
  grants: RESOURCE_SHAPE("grant"),
  credits: RESOURCE_SHAPE("credit"),
};

function taskText(task: Task, lookback: Lookback): string {
  const where = task.countryName ?? "any country";
  switch (task.kind) {
    case "startups": {
      const period = task.period ?? { from: lookback.from, to: lookback.to };
      const what =
        task.category === "voice_ai"
          ? "Voice AI startups (the main product is voice or speech AI: voice agents, speech recognition, text-to-speech, voice cloning or conversational voice)"
          : "AI-native startups (the core product is built on AI, such as LLMs, AI agents, machine learning or computer vision), excluding Voice AI startups";
      return `Find ${what} based in ${where} that publicly announced a pre-seed or seed funding round between ${period.from} and ${period.to} (inclusive).
Pre-seed and seed rounds only. Exclude Series A and later rounds, grants, prizes, debt-only deals, and accelerator places without a funding round.
Leave out a startup if the source states neither its country nor its city.
Do not convert currencies: give the amount and currency exactly as the source states them.`;
    }
    case "vc_firms":
      switch (task.variant ?? "based") {
        case "based":
          return `Find venture capital firms headquartered in ${where} that invest in startups. Include small and new firms, corporate venture arms and government-backed VC funds, not only the best known.`;
        case "ai_seed":
          return `Find venture capital firms, based in ${where} or elsewhere, that invest in AI startups or at pre-seed or seed stage in ${where}. Only include firms with a stated, active investment focus on ${where}.`;
        case "association":
          return `Find venture capital firms listed as members of the national venture capital or private equity association of ${where}, or listed as investors on official government or ecosystem startup portals of ${where}. Use the member list or portal page as source_url.`;
      }
      return "";
    case "angels":
      return `Find active angel investors and angel networks that invest in pre-seed or seed stage startups in ${where}, especially AI startups.
Give public professional details only. Never include email addresses, phone numbers, home addresses or any other personal contact details.`;
    case "directories":
      return `Find investor directories, databases and published lists of investors that founders in ${where} can use to find pre-seed and seed investors, such as ecosystem portals, investor association member lists and government startup portals.`;
    case "accelerators":
      return `Find startup accelerators and incubators in ${where} that accept pre-seed or seed stage startups, especially AI startups. Set "type" to accelerator or incubator as the source describes it.`;
    case "grants":
      return task.country
        ? `Find grants and other zero-equity (non-dilutive) funding open to early-stage startups in ${where}, such as government grants, innovation funds, and competitions with cash prizes.`
        : `Find grants and other zero-equity (non-dilutive) funding open to early-stage startups from any country (global programs, not limited to one country). Set "country_code" to null for these.`;
    case "credits":
      return `Find free credit programs for startups from cloud, AI and software providers, such as AWS Activate, Google for Startups Cloud Program, Microsoft for Startups, OpenAI, Anthropic, Deepgram, ElevenLabs, Clay and similar. Set "country_code" to null unless the program is limited to one country.`;
  }
}

export function buildTaskPrompt(task: Task, lookback: Lookback): string {
  return `You are collecting data for a database of early-stage startup funding.

Task: ${taskText(task, lookback)}

${COMMON_RULES}

JSON shape:
${SHAPES[task.kind]}`;
}

/** Follow-up prompt, sent without web search, when the answer was not valid JSON. */
export function buildFixPrompt(kind: TaskKind, badAnswer: string): string {
  return `Rewrite the text below as valid JSON in exactly this shape:
${SHAPES[kind]}

Rules:
- Return JSON only: no prose, no markdown, no code fences.
- Do not add, remove or change any facts, names, numbers or URLs. Use null where a value is missing.
- If the text contains no items, return {"items":[]}.

Text:
${badAnswer}`;
}
