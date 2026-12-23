// Prices used for the cost estimate at the end of a run, in USD.
// Check the current prices for your region and model in Alibaba Cloud Model Studio and edit these.
// The estimate is only a guide: the Alibaba Cloud bill is the real figure.

export const PRICES = {
  // Web search, per 1,000 searches. Model Studio docs (Dec 2026): $10.00 for the International
  // deployment scope (Singapore); $0.573411 for the Global scope and Beijing.
  perThousandSearches: 10.0,
  // Model tokens, per million. Set these for your model; null leaves token cost out.
  perMillionInputTokens: null as number | null,
  perMillionOutputTokens: null as number | null,
};

export interface CostEstimate {
  searchCost: number;
  /** null when token prices are not set. */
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
