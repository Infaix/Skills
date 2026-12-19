import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const httpStats = { requests: 0, cacheHits: 0, bytes: 0 };

const DEFAULT_TTL = 24 * 60 * 60 * 1000;

export class HttpClient {
  constructor({ cacheDir, ttl = DEFAULT_TTL, offline = false, fetchImpl = globalThis.fetch, token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN } = {}) {
    this.cacheDir = cacheDir;
    this.ttl = ttl;
    this.offline = offline;
    this.fetch = fetchImpl;
    this.token = token;
  }

  cacheFile(key) {
    return this.cacheDir && path.join(this.cacheDir, `${crypto.createHash('sha1').update(key).digest('hex')}.json`);
  }

  // `range` fetches only the first N bytes (servers that ignore Range still work;
  // the body is truncated client-side so callers see consistent input).
  async get(url, { json = false, range, ttl = this.ttl, headers = {} } = {}) {
    const key = `${url}#${range || ''}`;
    const file = this.cacheFile(key);
    if (file && fs.existsSync(file)) {
      const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (this.offline || Date.now() - cached.at < ttl) {
        httpStats.cacheHits++;
        return json ? JSON.parse(cached.body) : cached.body;
      }
    }
    if (this.offline) throw new Error(`offline: no cached response for ${url}`);

    const h = { 'User-Agent': 'infaix-skills', ...headers };
    if (range) h.Range = `bytes=0-${range - 1}`;
    if (this.token && /api\.github\.com/.test(url)) h.Authorization = `Bearer ${this.token}`;
    const res = await this.fetch(url, { headers: h });
    httpStats.requests++;
    if (!res.ok && res.status !== 206) throw new Error(`GET ${url} -> ${res.status}`);
    let body = await res.text();
    if (range && body.length > range) body = body.slice(0, range);
    httpStats.bytes += body.length;
    if (file) {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ at: Date.now(), url, body }));
    }
    return json ? JSON.parse(body) : body;
  }
}
