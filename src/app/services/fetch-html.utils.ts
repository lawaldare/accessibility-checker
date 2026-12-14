/**
 * Helpers for fetching a page's HTML without ever hanging the UI.
 *
 * Every network attempt goes through fetchWithTimeout, which aborts the
 * request (including reading the response body) after a fixed budget.
 * A bare `fetch()` with no timeout can leave the audit spinner running
 * forever when a request stalls or is blocked (e.g. by CORS).
 */

export async function fetchWithTimeout<T>(
  url: string,
  timeoutMs: number,
  label: string,
  consume: (res: Response) => Promise<T>,
  init?: RequestInit,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    // Keep the timer running while the body is read: a response can
    // send headers promptly and then stall mid-body.
    return await consume(res);
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error(
        `${label} timed out after ${Math.round(timeoutMs / 1000)}s`,
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function pickHtmlString(value: unknown, depth: number): string | null {
  if (depth > 4 || value == null) return null;
  if (typeof value === 'string') {
    return value.length > 100 && value.includes('<') ? value : null;
  }
  if (Array.isArray(value)) {
    const joined = value
      .filter((v): v is string => typeof v === 'string')
      .join('');
    if (joined.length > 100 && joined.includes('<')) return joined;
    for (const item of value) {
      const found = pickHtmlString(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of ['html', 'outerHTML', 'content', 'value', 'result', 'data']) {
      const found = pickHtmlString(record[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Extract page HTML from a Microlink JSON payload, tolerating the
 * shapes the API has been seen to return:
 *   { data: { html: "<!doctype html>…" } }            (documented)
 *   { data: { html: { html: "…" } } }                 (nested rule)
 *   { data: { html: { outerHTML: "…" } } }
 *   { data: { content: "…" } } / { html: "…" } / arrays of fragments
 * Returns null when the payload carries no usable HTML — callers must
 * treat that as an error, not silently fall through to a direct fetch
 * that CORS will almost certainly block.
 */
export function extractMicrolinkHtml(payload: unknown): string | null {
  if (payload == null || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  const data = record['data'];
  const candidates: unknown[] = [
    data != null && typeof data === 'object'
      ? (data as Record<string, unknown>)['html']
      : undefined,
    data != null && typeof data === 'object'
      ? (data as Record<string, unknown>)['content']
      : undefined,
    record['html'],
    data,
  ];
  for (const candidate of candidates) {
    const html = pickHtmlString(candidate, 0);
    if (html) return html;
  }
  return null;
}

/** Human-readable reason from a Microlink JSend payload, if present. */
export function microlinkErrorMessage(payload: unknown): string | null {
  if (payload == null || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  const data =
    record['data'] != null && typeof record['data'] === 'object'
      ? (record['data'] as Record<string, unknown>)
      : {};
  const message =
    (typeof record['message'] === 'string' && record['message']) ||
    (typeof data['message'] === 'string' && data['message']) ||
    (typeof record['code'] === 'string' && record['code']) ||
    (typeof data['code'] === 'string' && data['code']) ||
    null;
  const status = typeof record['status'] === 'string' ? record['status'] : null;
  if (message) return message;
  if (status && status !== 'success') return `Microlink status: ${status}`;
  return null;
}
