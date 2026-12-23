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

/** Returns the variable's value, or throws an error that names it (never its value). */
export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}
