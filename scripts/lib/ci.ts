// Quiet output for CI: the repository is public, so its Actions logs are public too.
// With CI=true (GitHub Actions sets it), scripts print counts only: never firm names or data.

export function isCi(env: Record<string, string | undefined> = process.env): boolean {
  return env.CI === "true" || env.CI === "1";
}
