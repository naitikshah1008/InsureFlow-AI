import "server-only";

/**
 * Simulated third-party sanctions screening API (think OFAC SDN lookups).
 * It has real-world failure modes on purpose (latency, occasional 503s), so
 * the caller has to use timeouts and bounded retries like a real integration.
 */

const DEMO_SCREENING_LIST = ["blackridge trading", "volkov maritime", "red delta exports"];

export type ScreeningResult = { hit: boolean; matched: string | null; provider: string; attempts: number };

class ProviderUnavailable extends Error {}

async function callProvider(name: string, attempt: number): Promise<{ hit: boolean; matched: string | null }> {
  await new Promise((r) => setTimeout(r, 40 + Math.random() * 60));
  // Fail the first call ~20% of the time to exercise the retry path.
  if (attempt === 1 && Math.random() < 0.2) throw new ProviderUnavailable("503 from screening provider");
  const n = name.toLowerCase();
  const matched = DEMO_SCREENING_LIST.find((s) => n.includes(s)) ?? null;
  return { hit: matched != null, matched };
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms))]);
}

export async function screenCompany(name: string, maxAttempts = 3): Promise<ScreeningResult> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const r = await withTimeout(callProvider(name, attempt), 2_000);
      return { ...r, provider: "demo-sanctions-api", attempts: attempt };
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 100 * 2 ** (attempt - 1))); // exponential backoff
    }
  }
  throw new Error(`Sanctions screening unavailable: ${lastError instanceof Error ? lastError.message : lastError}`);
}
