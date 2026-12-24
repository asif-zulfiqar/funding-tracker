// npm run auto: the steps, in order, and running them until one fails. Pure, so it can be tested.

export interface Step {
  name: string;
  script: string;
}

export const AUTO_STEPS: readonly Step[] = [
  { name: "qualify", script: "scripts/qualify.ts" },
  { name: "scan:voice", script: "scripts/scan-voice.ts" },
  { name: "export:vc", script: "scripts/export-vc.ts" },
  { name: "export:voice", script: "scripts/export-voice.ts" },
  { name: "export:fit", script: "scripts/export-fit.ts" },
];

export type StepsResult = { ok: true; ran: string[] } | { ok: false; ran: string[]; failed: string; exitCode: number };

/** Runs each step; stops at the first one that does not exit with 0. */
export async function runSteps(steps: readonly Step[], run: (step: Step) => Promise<number>): Promise<StepsResult> {
  const ran: string[] = [];
  for (const step of steps) {
    const exitCode = await run(step);
    ran.push(step.name);
    if (exitCode !== 0) return { ok: false, ran, failed: step.name, exitCode };
  }
  return { ok: true, ran };
}
