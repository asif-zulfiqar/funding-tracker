// Environment loading for the collection scripts. Never print a variable's value.

const ENV_FILE = ".env.local";

/** Loads .env.local from the project root. Returns false if the file does not exist. */
export function loadLocalEnv(): boolean {
  try {
    process.loadEnvFile(ENV_FILE);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** Names from the list that are unset or empty. */
export function missingVars(names: readonly string[]): string[] {
  return names.filter((name) => !process.env[name]?.trim());
}

const SECRET_VARS = ["AI_API_KEY", "SUPABASE_SECRET_KEY", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"];

/** Replaces any key value, and anything that looks like a key, with [redacted]. Use on error text. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const name of SECRET_VARS) {
    const value = process.env[name]?.trim();
    if (value && value.length >= 8) out = out.split(value).join("[redacted]");
  }
  return out
    .replace(/\bsb_(?:secret|publishable)_[\w-]+/g, "[redacted]")
    .replace(/\bsk-[\w-]{8,}/g, "[redacted]")
    .replace(/\bBearer\s+[\w.-]+/gi, "Bearer [redacted]");
}

/** Returns the variable's value, or throws an error that names it (never its value). */
export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}
