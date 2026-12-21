import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSecurityEvents } from '../security/events.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

function send(res, status, body, type = 'application/json; charset=utf-8') {
  const data = type.startsWith('application/json') ? JSON.stringify(body) : body;
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

export function createUiServer(eco, { host = '127.0.0.1', port = 4173 } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${host}`);
      if (req.method === 'GET' && url.pathname === '/api/overview') {
        eco.registry.load();
        return send(res, 200, {
          skills: eco.registry.list({ includeExperimental: true }).length,
          quarantine: eco.registry.all().filter((s) => s.collection === 'quarantine').length,
          health: eco.health.report().summary,
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/skills') {
        return send(res, 200, eco.registry.level0(eco.registry.list({ includeExperimental: true, trust: ['trusted', 'approved', 'approved-modified', 'experimental', 'untrusted'] }), { record: false }));
      }
      if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, eco.health.report());
      if (req.method === 'GET' && url.pathname === '/api/quarantine') {
        return send(res, 200, eco.registry.all().filter((s) => s.collection === 'quarantine').map((s) => ({ id: s.id, license: s.license, description: s.description })));
      }
      if (req.method === 'GET' && url.pathname === '/api/benchmarks') return send(res, 200, eco.benchmark.latestBySkill());
      if (req.method === 'GET' && url.pathname === '/api/security') return send(res, 200, readSecurityEvents(eco.root, { limit: 50 }));
      if (req.method === 'POST' && url.pathname === '/api/approve') {
        const body = await readBody(req);
        if (!body.id || !body.by) return send(res, 400, { error: 'approve needs id and by' });
        return send(res, 200, eco.manager.approve(body.id, { by: body.by, to: body.to, acceptLicence: Boolean(body.acceptLicence) }));
      }
      if (req.method === 'POST' && url.pathname === '/api/revoke') {
        const body = await readBody(req);
        if (!body.id) return send(res, 400, { error: 'revoke needs id' });
        return send(res, 200, eco.manager.revoke(body.id, body.reason || 'revoked from local UI'));
      }
      if (req.method === 'GET') {
        const rel = url.pathname === '/' ? '/index.html' : url.pathname;
        const file = path.normalize(path.join(PUBLIC, rel));
        if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, { error: 'not found' });
        return send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] || 'application/octet-stream');
      }
      return send(res, 405, { error: 'method not allowed' });
    } catch (err) {
      return send(res, 400, { error: err.message });
    }
  });
  return {
    server,
    listen() {
      return new Promise((resolve) => server.listen(port, host, () => resolve(server.address())));
    },
    close() {
      return new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    },
  };
}
