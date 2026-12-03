import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const vitest = resolve(process.cwd(), "node_modules/vitest/vitest.mjs");
const result = spawnSync(
  process.execPath,
  [vitest, "run", "lib/api/analyze-benchmark.test.ts", "--reporter=verbose"],
  { cwd: process.cwd(), stdio: "inherit" },
);

if (result.error) {
  console.error(`Could not start the benchmark: ${result.error.message}`);
  process.exitCode = 1;
} else {
  process.exitCode = result.status ?? 1;
}
