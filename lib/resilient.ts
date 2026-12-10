import AsyncStorage from '@react-native-async-storage/async-storage';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs a Supabase query with automatic retries and exponential backoff.
 * Retries on errors, network failures, and (optionally) empty list responses.
 * Returns a plain { data, error } shape with a string error message.
 */
export async function queryWithRetry<T>(
  run: () => PromiseLike<unknown>,
  opts: { retries?: number; retryEmpty?: boolean } = {}
): Promise<{ data: T | null; error: string | null }> {
  const retries = opts.retries ?? 2;
  let lastError: string | null = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const { data, error } = (await run()) as {
        data: T | null;
        error: { message: string } | null;
      };
      if (error) {
        lastError = error.message;
      } else {
        const empty = data == null || (Array.isArray(data) && data.length === 0);
        if (!(empty && opts.retryEmpty && attempt < retries)) {
          return { data, error: null };
        }
        lastError = 'The server returned an empty response.';
      }
    } catch (e) {
      lastError = e instanceof Error ? e.message : 'Network request failed.';
    }
    if (attempt < retries) {
      await sleep(500 * Math.pow(2, attempt) + Math.random() * 250);
    }
  }

  return { data: null, error: lastError };
}

/** Caches a value locally so screens can fall back to it when offline. */
export async function cacheWrite(key: string, value: unknown): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify({ t: Date.now(), v: value }));
  } catch {
    // cache is best-effort
  }
}

/** Reads a previously cached value, or null if none exists. */
export async function cacheRead<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { t: number; v: T };
    return parsed.v;
  } catch {
    return null;
  }
}
