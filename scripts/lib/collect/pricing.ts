// Cost estimate printed at the end of a run, in USD. The aim is to spend nothing.
//
// Search: we use only enable_search with search_strategy "max". Alibaba's notice of
// 9 December 2026 (https://www.alibabacloud.com/en/notice/detail?id=2376) makes this free
// until 10 January 2027 (UTC+8); the script refuses to run from 9 January 2027 (guards.ts).
// Outside the promotion the docs (Dec 2026) list the first 2,000 search calls per account as
// free, then "max" at CNY 4 per 1,000 calls (China Beijing). We never use the paid "agent" /
// "agent_max" strategies or the web_search tool (CNY 4 to 73.39 or $10 per 1,000).
//
// Tokens: --max-tokens (default 900,000 per model) keeps each model inside its free token
// quota, and AllocationQuota.FreeTierOnly moves to the next model. If you turn off
// "free tier only" in Model Studio, set your model's token prices here so the estimate shows them.
// Your Alibaba Cloud bill is the real figure.

export const PRICES = {
  /** enable_search "max" during the free promotion. */
  perThousandSearches: 0,
  /** Per million tokens; null = within the free quota, not charged. */
  perMillionInputTokens: null as number | null,
  perMillionOutputTokens: null as number | null,
};

export interface CostEstimate {
  searchCost: number;
  /** null when token prices are not set (free quota). */
  tokenCost: number | null;
}

export function estimateCost(searches: number, inputTokens: number, outputTokens: number): CostEstimate {
  const { perThousandSearches, perMillionInputTokens, perMillionOutputTokens } = PRICES;
  const tokenCost =
    perMillionInputTokens === null || perMillionOutputTokens === null
      ? null
      : (inputTokens / 1e6) * perMillionInputTokens + (outputTokens / 1e6) * perMillionOutputTokens;
  return { searchCost: (searches / 1000) * perThousandSearches, tokenCost };
}
