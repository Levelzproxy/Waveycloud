// Wavey Cloud server (Render).
//
// Serves the site and the session API. No dependencies, no database: sessions
// live in memory and are mirrored to a JSON file so a restart does not lose
// them. One visitor = one workflow run = one private phone.
//
// Env: PORT, GITHUB_TOKEN, GITHUB_REPO, GITHUB_REF, WORKFLOW, MAX_SESSIONS,
//      GITHUB_API_BASE (tests), DATA_DIR.

import http from 'node:http';
import crypto from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const SITE = path.join(ROOT, 'site');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const STORE = path.join(DATA_DIR, 'sessions.json');

const TTL_SEC = 19800; // matches the workflow's keep-alive sleep
const MAX_AGE_SEC = 86400;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

let sessions = loadSessions();

/* ------------------------------------------------------------------ server */

export function createServer() {
  return http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error('request failed', error);
      sendJson(res, 500, { error: 'server_error', detail: String(error).slice(0, 200) });
    });
  });
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname === '/api/health') return sendJson(res, 200, { ok: true });
  if (url.pathname === '/api/session' && req.method === 'POST') return createSession(req, res);
  if (url.pathname.startsWith('/api/session/') && req.method === 'GET') {
    return readSession(res, url.pathname.split('/').pop());
  }
  if (url.pathname === '/api/hook' && req.method === 'POST') return registerPhone(req, res);

  if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'method_not_allowed' });
  return serveStatic(req, res, url.pathname);
}

/* ---------------------------------------------------------------- sessions */

async function createSession(req, res) {
  const now = Math.floor(Date.now() / 1000);
  const ip = ipHash(req);
  const max = parseInt(process.env.MAX_SESSIONS || '8', 10);

  const mine = [...sessions.values()].find(
    (s) => s.ip === ip && (s.status === 'queued' || s.status === 'ready') && now - s.createdAt < TTL_SEC,
  );
  if (mine) return sendJson(res, 200, publicSession(mine, now));

  const active = [...sessions.values()].filter(
    (s) => (s.status === 'queued' || s.status === 'ready') && now - s.createdAt < TTL_SEC,
  ).length;
  if (active >= max) {
    return sendJson(res, 503, { error: 'busy', message: 'All cloud phones are in use. Try again in a few minutes.' });
  }

  const id = crypto.randomBytes(16).toString('hex');
  const origin = originOf(req);
  const record = {
    id, ip, status: 'queued', url: null, createdAt: now, updatedAt: now,
    origin, dispatchedAt: now, dispatchAttempts: 0, runId: null, runUrl: null,
    lastRunPollAt: 0, failMessage: null,
  };
  sessions.set(id, record);
  saveSessions();

  const repo = process.env.GITHUB_REPO;
  const token = process.env.GITHUB_TOKEN;
  if (!repo || !token) {
    sessions.delete(id);
    saveSessions();
    return sendJson(res, 500, { error: 'not_configured', message: 'Add GITHUB_REPO and GITHUB_TOKEN in Render → Environment.' });
  }

  const ok = await dispatchWorkflow(record, origin);
  if (!ok) {
    // dispatchWorkflow already removed? It didn't; clean up.
    sessions.delete(id);
    saveSessions();
    return sendJson(res, 502, { error: 'dispatch_failed', message: 'Could not start the GitHub Actions run. Try again.' });
  }

  console.log(`session ${id}: dispatched ${repo}/${process.env.WORKFLOW || 'cloud-phone.yml'} (run ${record.runId || 'unknown'})`);
  return sendJson(res, 200, publicSession(record, now));
}

async function readSession(res, id) {
  if (!id || !/^[a-z0-9]{8,64}$/i.test(id)) return sendJson(res, 400, { error: 'bad_id' });
  const row = sessions.get(id);
  if (!row) return sendJson(res, 404, { error: 'not_found' });
  const now = Math.floor(Date.now() / 1000);
  await reconcileRun(row, now);
  return sendJson(res, 200, publicSession(row, now));
}

async function dispatchWorkflow(record, origin) {
  const repo = process.env.GITHUB_REPO;
  const token = process.env.GITHUB_TOKEN;
  if (!repo || !token) return false;
  const api = process.env.GITHUB_API_BASE || 'https://api.github.com';
  const workflow = process.env.WORKFLOW || 'cloud-phone.yml';
  let dispatch;
  try {
    dispatch = await fetch(`${api}/repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'user-agent': 'wavey-cloud',
        'x-github-api-version': '2026-03-10',
      },
      body: JSON.stringify({
        ref: process.env.GITHUB_REF || 'main',
        inputs: {
          session: record.id,
          callback: `${origin || record.origin}/api/hook`,
          ...(process.env.PHONE_FPS ? { fps: String(process.env.PHONE_FPS) } : {}),
          ...(process.env.PHONE_RESOLUTION ? { resolution: String(process.env.PHONE_RESOLUTION) } : {}),
        },
      }),
    });
  } catch (error) {
    console.error('dispatch error', error);
    return false;
  }
  if (!dispatch.ok) {
    const detail = (await dispatch.text().catch(() => '')).slice(0, 300);
    console.error('dispatch failed', dispatch.status, detail);
    return false;
  }
  let body = null;
  try { body = await dispatch.json(); } catch {}
  record.runId = body && body.workflow_run_id ? String(body.workflow_run_id) : record.runId;
  record.runUrl = (body && (body.run_url || body.html_url)) || record.runUrl;
  record.dispatchedAt = Math.floor(Date.now() / 1000);
  record.dispatchAttempts = (record.dispatchAttempts || 0) + 1;
  record.updatedAt = record.dispatchedAt;
  saveSessions();
  return true;
}

async function reconcileRun(row, now) {
  if (row.status !== 'queued' && row.status !== 'ready') return;
  const repo = process.env.GITHUB_REPO;
  const token = process.env.GITHUB_TOKEN;
  if (!repo || !token) return;
  if (!row.lastRunPollAt) row.lastRunPollAt = 0;

  const api = process.env.GITHUB_API_BASE || 'https://api.github.com';
  const ghHeaders = {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'user-agent': 'wavey-cloud',
    'x-github-api-version': '2026-03-10',
  };

  // GitHub's dispatch call answers 204 with an empty body, so the run id has
  // to be read back from the run list. Without this the id stayed null, the
  // 60s "no run appeared" check fired below, and every click started TWO
  // phones. Read it first; only re-dispatch when no run shows up at all.
  if (!row.runId && now - row.lastRunPollAt >= 10) {
    row.lastRunPollAt = now;
    try {
      const workflow = encodeURIComponent(process.env.WORKFLOW || 'cloud-phone.yml');
      const res = await fetch(`${api}/repos/${repo}/actions/workflows/${workflow}/runs?event=workflow_dispatch&per_page=20`, { headers: ghHeaders });
      if (res.ok) {
        const list = (await res.json()).workflow_runs || [];
        const taken = new Set([...sessions.values()].map((s) => s.runId).filter(Boolean));
        const ref = process.env.GITHUB_REF || 'main';
        const since = (row.dispatchedAt || row.createdAt) - 30;
        const mine = list
          .filter((run) => !taken.has(String(run.id)) && (run.head_branch || ref) === ref
            && Math.floor(Date.parse(run.created_at) / 1000) >= since)
          .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0];
        if (mine) {
          row.runId = String(mine.id);
          row.runUrl = mine.html_url || row.runUrl;
          row.updatedAt = now;
          saveSessions();
        }
      }
    } catch {}
  }

  if (row.runId && now - row.lastRunPollAt >= 10) {
    row.lastRunPollAt = now;
    try {
      const res = await fetch(`${api}/repos/${repo}/actions/runs/${row.runId}`, {
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/vnd.github+json',
          'user-agent': 'wavey-cloud',
          'x-github-api-version': '2026-03-10',
        },
      });
      if (res.ok) {
        const run = await res.json();
        if (run.status === 'completed') {
          if (run.conclusion && run.conclusion !== 'success') {
            row.status = 'failed';
            row.failMessage = 'That phone failed to start (' + run.conclusion + '). Try again.';
            row.updatedAt = now;
            saveSessions();
            return;
          }
          // The run finished (the phone is gone): end the session.
          if (row.status === 'queued' || row.status === 'ready') {
            row.status = 'expired';
            row.updatedAt = now;
            saveSessions();
          }
          if (!row.url && now - row.dispatchedAt > 120) {
            row.status = 'failed';
            row.failMessage = 'Phone started but did not report its link. Try again.';
            row.updatedAt = now;
            saveSessions();
          }
          return;
        }
        return;
      }
      // run not found: fall through to possible re-dispatch
    } catch (e) {
      return;
    }
  }

  // Re-dispatch once only if no run id could be found (still queued).
  if (row.status === 'queued' && !row.runId && (now - (row.dispatchedAt || row.createdAt)) >= 60 && (row.dispatchAttempts || 0) < 2) {
    await dispatchWorkflow(row, row.origin);
  }
}

// The workflow posts here once its tunnel is up.
async function registerPhone(req, res) {
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    return sendJson(res, 400, { error: 'bad_json' });
  }

  const id = String(body.id || '');
  const url = String(body.url || '');
  if (!/^[a-z0-9]{8,64}$/i.test(id)) return sendJson(res, 400, { error: 'bad_id' });
  if (!/^https:\/\/[a-z0-9.-]+\//i.test(url)) return sendJson(res, 400, { error: 'bad_url' });

  const row = sessions.get(id);
  if (!row) return sendJson(res, 404, { error: 'not_found' });
  if (row.status === 'queued' || row.status === 'failed') {
    row.status = 'ready';
    row.url = url;
    row.updatedAt = Math.floor(Date.now() / 1000);
    saveSessions();
    console.log(`session ${id}: phone is live`);
  }
  return sendJson(res, 200, { ok: true });
}

function dispatchHint(status) {
  if (status === 404) {
    return 'GitHub cannot find cloud-phone.yml on that branch. Add .github/workflows/cloud-phone.yml to the repo.';
  }
  if (status === 401 || status === 403) {
    return 'GitHub rejected the token: give it Actions: read and write on this repo.';
  }
  if (status === 422) {
    return 'GitHub rejected the request: check GITHUB_REPO and GITHUB_REF (the branch name).';
  }
  return 'GitHub refused to start the workflow (HTTP ' + status + ').';
}

function publicSession(row, now) {
  const ageSec = Math.max(0, now - row.createdAt);
  let status = row.status;
  if (status === 'ready' && ageSec > TTL_SEC) status = 'expired';
  return {
    id: row.id,
    status,
    url: status === 'ready' ? row.url : null,
    ageSec,
    leftSec: status === 'ready' ? Math.max(0, TTL_SEC - ageSec) : null,
    message: row.failMessage || null,
  };
}

/* ------------------------------------------------------------------ static */

function serveStatic(req, res, pathname) {
  const rel = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  const file = path.join(SITE, path.normalize(rel).replace(/^([/\\])+/, ''));
  if (!file.startsWith(SITE) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('not found');
  }
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': ext === '.html' ? 'no-store' : 'public, max-age=300',
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
}

/* ------------------------------------------------------------------ helpers */

function sendJson(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function ipHash(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = forwarded || req.socket.remoteAddress || 'unknown';
  return crypto.createHash('sha256').update(`${ip}|${process.env.IP_SALT || 'wavey-cloud'}`).digest('hex').slice(0, 24);
}

function originOf(req) {
  if (process.env.PUBLIC_ORIGIN) return process.env.PUBLIC_ORIGIN.replace(/\/$/, '');
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0];
  const host = String(req.headers['x-forwarded-host'] || req.headers.host);
  return `${proto}://${host}`;
}

function loadSessions() {
  try {
    const raw = JSON.parse(readFileSync(STORE, 'utf8'));
    const now = Math.floor(Date.now() / 1000);
    const fresh = raw.filter((row) => now - row.createdAt < MAX_AGE_SEC);
    return new Map(fresh.map((row) => [row.id, row]));
  } catch {
    return new Map();
  }
}

function saveSessions() {
  const now = Math.floor(Date.now() / 1000);
  for (const [id, row] of sessions) {
    if (now - row.createdAt > MAX_AGE_SEC) sessions.delete(id);
  }
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(STORE, JSON.stringify([...sessions.values()]));
  } catch (error) {
    console.error('could not save sessions', error);
  }
}

/* -------------------------------------------------------------------- boot */

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = parseInt(process.env.PORT || '3000', 10);
  createServer().listen(port, '0.0.0.0', () => {
    console.log(`wavey cloud on :${port}  (repo: ${process.env.GITHUB_REPO || 'not set'})`);
  });
}
