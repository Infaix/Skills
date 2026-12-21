import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const httpStats = { requests: 0, cacheHits: 0, bytes: 0 };

const DEFAULT_TTL = 24 * 60 * 60 * 1000;

// The token goes only to the GitHub API host over https, never to a URL that merely mentions it.
export function isGitHubApi(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'api.github.com';
  } catch {
    return false;
  }
}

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
  // `binary` returns a Buffer (cached as base64) instead of decoding the body as text.
  async get(url, { json = false, binary = false, range, ttl = this.ttl, headers = {} } = {}) {
    const key = `${url}#${range || ''}${binary ? '#bin' : ''}`;
    const file = this.cacheFile(key);
    if (file && fs.existsSync(file)) {
      let cached = null;
      try {
        cached = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch {
        cached = null; // a corrupt cache entry is refetched, not fatal
      }
      if (cached && (this.offline || Date.now() - cached.at < ttl)) {
        httpStats.cacheHits++;
        if (binary) return Buffer.from(cached.body, 'base64');
        return json ? JSON.parse(cached.body) : cached.body;
      }
    }
    if (this.offline) throw new Error(`offline: no cached response for ${url}`);

    const h = { 'User-Agent': 'infaix-skills', ...headers };
    if (range) h.Range = `bytes=0-${range - 1}`;
    if (this.token && isGitHubApi(url)) h.Authorization = `Bearer ${this.token}`;
    const res = await this.request(url, h);
    httpStats.requests++;
    if (!res.ok && res.status !== 206) throw new Error(`GET ${url} -> ${res.status}`);
    if (binary) {
      let buf = Buffer.from(await res.arrayBuffer());
      if (range && buf.length > range) buf = buf.subarray(0, range);
      httpStats.bytes += buf.length;
      if (file) {
        fs.mkdirSync(this.cacheDir, { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ at: Date.now(), url, body: buf.toString('base64') }));
      }
      return buf;
    }
    let body = await res.text();
    if (range && body.length > range) body = body.slice(0, range);
    httpStats.bytes += body.length;
    if (file) {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ at: Date.now(), url, body }));
    }
    return json ? JSON.parse(body) : body;
  }

  // Follows redirects by hand when a token is attached, so it only travels to api.github.com
  // (GitHub answers renamed or transferred repositories with a 301).
  async request(url, headers) {
    if (!headers.Authorization) return this.fetch(url, { headers, redirect: 'follow' });
    let current = url;
    let h = headers;
    for (let hop = 0; hop <= 5; hop++) {
      const res = await this.fetch(current, { headers: h, redirect: 'manual' });
      const location = res.status >= 300 && res.status < 400 && res.headers?.get?.('location');
      if (!location) return res;
      current = new URL(location, current).toString();
      if (!isGitHubApi(current)) {
        const { Authorization, ...rest } = h;
        h = rest;
      }
    }
    throw new Error(`GET ${url} -> too many redirects`);
  }
}
