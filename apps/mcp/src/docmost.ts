// Thin client for the Docmost REST API. Every call carries the caller's own
// bot key, so the MCP server has exactly that bot's permissions.

export class DocmostError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export class DocmostClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async post<T = any>(path: string, body: Record<string, unknown> = {}): Promise<T> {
    const url = `${this.baseUrl.replace(/\/+$/, '')}/api${path}`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.token}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(body),
      });
    } catch (err: any) {
      throw new DocmostError(502, `Docmost is unreachable: ${err?.message ?? err}`);
    }

    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // not JSON
    }

    if (!res.ok) {
      const msg = Array.isArray(json?.message)
        ? json.message.join('; ')
        : (json?.message ?? (text.slice(0, 200) || res.statusText));
      throw new DocmostError(res.status, `${res.status} ${msg}`);
    }
    return (json && 'data' in json ? json.data : json) as T;
  }
}
