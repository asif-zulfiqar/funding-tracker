// npm run auto
// Runs, in order: qualify, scan:voice, export:vc, export:voice, export:fit. Stops with a clear
// message at the first step that fails; later steps do not run. Each step keeps its own
// limits and resumes where the last run stopped. With CI=true (the weekly GitHub Actions run)
// every step prints counts only, never names or data.

import { spawn } from "node:child_process";
import { AUTO_STEPS, runSteps, type Step } from "./lib/auto.ts";
import { isCi } from "./lib/ci.ts";

function runStep(step: Step): Promise<number> {
  console.log(`\n=== ${step.name} ===`);
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [step.script], { stdio: "inherit", env: process.env });
    child.on("error", (error) => {
      console.error(`could not start ${step.name}: ${error.message}`);
      resolve(1);
    });
    child.on("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}

if (process.argv.length > 2) {
  console.error(`auto takes no options; got "${process.argv[2]}". Run the steps by hand for options.`);
  process.exit(1);
}

const started = Date.now();
console.log(`auto: ${AUTO_STEPS.map((s) => s.name).join(", then ")}${isCi() ? " (CI: counts only)" : ""}`);
const result = await runSteps(AUTO_STEPS, runStep);
const minutes = Math.round((Date.now() - started) / 60_000);
if (result.ok) {
  console.log(`\nauto: all ${result.ran.length} steps finished in ${minutes} min.`);
} else {
  const skipped = AUTO_STEPS.slice(result.ran.length).map((s) => s.name);
  console.error(`\nauto stopped: ${result.failed} failed (exit code ${result.exitCode}) after ${minutes} min.`);
  if (skipped.length > 0) console.error(`Not run: ${skipped.join(", ")}. Fix the error above, then run npm run auto again.`);
  process.exitCode = 1;
}
