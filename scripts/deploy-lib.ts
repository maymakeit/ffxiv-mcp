/** Steps of the push-to-deploy job (issue #10), kept free of I/O globals so they can be tested offline. */

type Fetch = typeof fetch;

/** Asks Coolify to deploy, through the narrow route of issue #5. Returns the deployment ids. */
export async function triggerDeploy(fetchFn: Fetch, deployUrl: string, token: string): Promise<string[]> {
  const res = await fetchFn(deployUrl, { headers: { authorization: `Bearer ${token}`, accept: "application/json" } });
  const text = await res.text();
  if (!res.ok) throw new Error(`Deploy request refused: HTTP ${res.status} ${text.replaceAll(token, "***").slice(0, 300)}`);
  const body = JSON.parse(text) as { deployments?: Array<{ deployment_uuid?: string }> };
  const ids = (body.deployments ?? []).map((d) => d.deployment_uuid).filter((id): id is string => Boolean(id));
  if (!ids.length) throw new Error(`Deploy request returned no deployment: ${text.slice(0, 300)}`);
  return ids;
}

export interface WaitOptions {
  timeoutMs: number;
  intervalMs: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** True when a live commit is a later push to main that replaced ours (Coolify builds the branch tip). */
  supersededBy?: (liveCommit: string) => Promise<boolean>;
}

/**
 * Polls the public health endpoint until it reports `commit`, or a newer commit that superseded it.
 * Returns the live commit. Errors and non-200s count as "not yet".
 */
export async function waitForCommit(fetchFn: Fetch, healthUrl: string, commit: string, opts: WaitOptions): Promise<string> {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const deadline = now() + opts.timeoutMs;
  let seen = "nothing";
  for (;;) {
    try {
      const res = await fetchFn(healthUrl, { headers: { accept: "application/json" } });
      if (res.ok) {
        const body = (await res.json()) as { commit?: string | null };
        if (body.commit === commit) return commit;
        if (body.commit && opts.supersededBy && (await opts.supersededBy(body.commit))) return body.commit;
        seen = `commit ${body.commit ?? "null"}`;
      } else {
        seen = `HTTP ${res.status}`;
      }
    } catch (err) {
      seen = `error ${(err as Error).message}`;
    }
    if (now() >= deadline) throw new Error(`Timed out waiting for ${commit} at ${healthUrl}; last saw ${seen}`);
    await sleep(opts.intervalMs);
  }
}

/** ADR 0001: the live server must never answer an anonymous MCP call. */
export async function assertAnonymousRefused(fetchFn: Fetch, mcpUrl: string): Promise<void> {
  const res = await fetchFn(mcpUrl, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
  });
  if (res.status !== 401) throw new Error(`Expected 401 from ${mcpUrl} without a token, got ${res.status}`);
}
