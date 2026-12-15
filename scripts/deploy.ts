/**
 * Push-to-deploy (issue #10). Run by the CI workflow on `main` after the tests pass:
 * triggers the Coolify deploy, waits until /healthz reports this commit, then checks /mcp still answers 401.
 * Env: COOLIFY_DEPLOY_URL, COOLIFY_DEPLOY_TOKEN (Actions secrets), COMMIT_SHA, PUBLIC_BASE_URL (optional).
 */
import { execFileSync } from "node:child_process";
import { assertAnonymousRefused, triggerDeploy, waitForCommit } from "./deploy-lib.js";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

if (!process.env.COOLIFY_DEPLOY_URL && !process.env.COOLIFY_DEPLOY_TOKEN) {
  // Until the deploy route (issue #5) exists, don't turn every push to main red.
  console.log("::warning::COOLIFY_DEPLOY_URL and COOLIFY_DEPLOY_TOKEN are not set; skipping deploy. Redeploy in Coolify by hand.");
  process.exit(0);
}

const base = (process.env.PUBLIC_BASE_URL ?? "https://ffxiv.maymakeit.dev").replace(/\/$/, "");
const commit = required("COMMIT_SHA");

// Coolify deploys the tip of main, not a given commit. If main has moved on, the newer push's job deploys it.
const mainTip = () => execFileSync("git", ["ls-remote", "origin", "refs/heads/main"], { encoding: "utf8" }).split(/\s/)[0] ?? "";
if (mainTip() !== commit) {
  console.log(`main has moved past ${commit}; leaving the deploy to the newer push`);
  process.exit(0);
}

const ids = await triggerDeploy(fetch, required("COOLIFY_DEPLOY_URL"), required("COOLIFY_DEPLOY_TOKEN"));
console.log(`Deploy queued (${ids.join(", ")}); waiting for ${commit} at ${base}/healthz`);
const live = await waitForCommit(fetch, `${base}/healthz`, commit, {
  timeoutMs: 15 * 60_000,
  intervalMs: 15_000,
  supersededBy: async (liveCommit) => liveCommit === mainTip()
});
console.log(live === commit ? `${commit} is live` : `${live} (a newer push to main) is live, which includes ${commit}`);
await assertAnonymousRefused(fetch, `${base}/mcp`);
console.log("Anonymous /mcp call refused with 401, as it should be");
