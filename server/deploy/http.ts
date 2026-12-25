export class ApiError extends Error {
  status: number;
  code: string;
  constructor(service: string, status: number, code: string, message: string) {
    super(`${service}: ${message}`);
    this.status = status;
    this.code = code;
  }
}

export async function api<T>(service: string, url: string, token: string, init: { method?: string; body?: unknown; raw?: Uint8Array; headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: init.method ?? "GET",
        headers: { authorization: `Bearer ${token}`, ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...init.headers },
        body: init.raw ? new Uint8Array(init.raw) : init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.any([AbortSignal.timeout(60_000), ...(init.signal ? [init.signal] : [])]),
      });
    } catch (e) {
      init.signal?.throwIfAborted();
      if ((init.method ?? "GET") === "GET" && attempt < 3) {
        await sleep(1000 * 2 ** attempt, init.signal);
        continue;
      }
      throw new Error(`Couldn't reach ${service}: ${(e as Error).message}`);
    }
    // 423: Neon is still finishing an earlier operation on the project.
    if ((res.status === 429 || res.status === 423 || (res.status >= 500 && (init.method ?? "GET") === "GET")) && attempt < 5) {
      const wait = Number(res.headers.get("retry-after")) * 1000 || 1000 * 2 ** attempt;
      await sleep(Math.min(wait, 30_000), init.signal);
      continue;
    }
    const text = await res.text();
    const json = text ? safeParse(text) : {};
    if (!res.ok) {
      // Most send an object; Fly.io sends just the words.
      const e = typeof json?.error === "string" ? { message: json.error } : (json?.error ?? json ?? {});
      throw new ApiError(service, res.status, e.code ?? String(res.status), e.message ?? `request failed (${res.status})`);
    }
    return json as T;
  }
}

const safeParse = (s: string) => {
  try {
    return JSON.parse(s);
  } catch {
    return { message: s.slice(0, 300) };
  }
};

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => (signal?.removeEventListener("abort", stop), resolve()), ms);
    const stop = () => (clearTimeout(t), reject(signal!.reason));
    signal?.addEventListener("abort", stop, { once: true });
  });
