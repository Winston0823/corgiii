/** Fetches runtime assets with real byte-level progress and caches the results. */
export type ProgressFn = (loaded: number, total: number, label: string) => void;

export class AssetRegistry {
  private cache = new Map<string, ArrayBuffer>();

  constructor(private readonly baseUrl: string) {}

  url(path: string): string {
    return this.baseUrl.replace(/\/$/, '') + '/' + path.replace(/^\//, '');
  }

  async fetchBuffer(path: string, onProgress?: ProgressFn): Promise<ArrayBuffer> {
    const hit = this.cache.get(path);
    if (hit) return hit;
    const res = await fetch(this.url(path));
    if (!res.ok) throw new Error(`Failed to load ${path}: HTTP ${res.status}`);
    const total = Number(res.headers.get('content-length')) || 0;
    if (!res.body || !onProgress) {
      const buf = await res.arrayBuffer();
      this.cache.set(path, buf);
      return buf;
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      onProgress(loaded, total || loaded, path);
    }
    const out = new Uint8Array(loaded);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.byteLength;
    }
    this.cache.set(path, out.buffer);
    return out.buffer;
  }

  async fetchJson<T>(path: string, onProgress?: ProgressFn): Promise<T> {
    const buf = await this.fetchBuffer(path, onProgress);
    return JSON.parse(new TextDecoder().decode(buf)) as T;
  }

  dispose(): void {
    this.cache.clear();
  }
}
