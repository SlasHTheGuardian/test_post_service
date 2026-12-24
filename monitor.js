import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const assets = new Map([
  ['/monitor', 'index.html', 'text/html'],
  ['/monitor/style.css', 'style.css', 'text/css'],
  ['/monitor/app.js', 'app.js', 'text/javascript'],
].map(([path, file, type]) => [path, {
  type: type + '; charset=utf-8',
  data: readFileSync(new URL('./public/' + file, import.meta.url)),
}]));

export async function resolvePassword(directory) {
  if (process.env.MONITOR_PASSWORD) return process.env.MONITOR_PASSWORD;
  await mkdir(directory, { recursive: true });
  const path = join(directory, '.monitor-password');
  try {
    await writeFile(path, randomBytes(24).toString('base64url') + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return (await readFile(path, 'utf8')).trim();
}

const maxRecords = 200;
const maxBytes = 8 * 1024 * 1024;
const lifetime = 12 * 60 * 60 * 1000;

export function createMonitor({ password, secure }) {
  const expected = password && Buffer.from(password);
  const sessions = new Map();
  const failures = new Map();
  const streams = new Map();
  const recent = [];
  let totalBytes = 0;

  function revoke(token) {
    sessions.delete(token);
    for (const [response, owner] of streams) {
      if (token === owner) response.end();
    }
  }

  function signedIn(token) {
    if (!sessions.has(token)) return false;
    if (sessions.get(token) > Date.now()) return true;
    revoke(token);
    return false;
  }

  function subscribe(response, token) {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    response.write('event: snapshot\ndata: [' + recent.map(item => item.json).join(',') + ']\n\n');
    streams.set(response, token);
    const heartbeat = setInterval(() => {
      if (signedIn(token)) response.write(': ping\n\n');
    }, 15000);
    response.on('close', () => {
      clearInterval(heartbeat);
      streams.delete(response);
    });
  }

  function publish(record) {
    if (!expected) return;
    const json = JSON.stringify(record);
    const size = Buffer.byteLength(json);
    recent.unshift({ json, size });
    totalBytes += size;
    while (recent.length > maxRecords || (totalBytes > maxBytes && recent.length > 1)) {
      totalBytes -= recent.pop().size;
    }
    for (const [response, token] of streams) {
      if (!signedIn(token)) continue;
      // A stalled client will reconnect and receive the latest snapshot.
      if (response.writableLength > maxBytes) response.destroy();
      else response.write('event: request\ndata: {"count":' + recent.length + ',"record":' + json + '}\n\n');
    }
  }

  const cookie = (token, seconds) => 'monitor=' + token + '; Path=/monitor; HttpOnly; SameSite=Strict; Max-Age='
    + seconds + (secure ? '; Secure' : '');

  function login(request, response, finish) {
    const ip = (secure && request.headers['x-real-ip']) || request.socket.remoteAddress;
    const now = Date.now();
    for (const [key, state] of failures) {
      if (state.until <= now) failures.delete(key);
    }
    const state = failures.get(ip) ?? { count: 0, until: now + 60000 };
    if (state.count >= 10 || failures.size >= 4096) return finish(429);

    const credentials = request.headers.authorization ?? '';
    const supplied = Buffer.from(credentials.startsWith('Bearer ') ? credentials.slice(7) : '', 'base64');
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      state.count++;
      failures.set(ip, state);
      return finish(401);
    }
    failures.delete(ip);
    if (sessions.size >= 64) revoke(sessions.keys().next().value);
    const token = randomBytes(32).toString('hex');
    sessions.set(token, now + lifetime);
    response.setHeader('Set-Cookie', cookie(token, lifetime / 1000));
    return finish(204);
  }

  function handle(request, response, path) {
    if (path === '/monitor/') path = '/monitor';
    const asset = assets.get(path);
    const session = path === '/monitor/session';
    const stream = path === '/monitor/events';
    if (!asset && !session && !stream) return false;
    request.resume();
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'");
    function finish(code, data) {
      response.writeHead(code);
      response.end(data);
      return true;
    }
    if (!expected) return finish(503, 'Monitor is disabled.');
    if (asset && request.method === 'GET') {
      response.setHeader('Content-Type', asset.type);
      return finish(200, asset.data);
    }
    if (session && request.method === 'POST') return login(request, response, finish);
    const token = request.headers.cookie?.match(/(?:^|;\s*)monitor=([a-f0-9]{64})(?:;|$)/)?.[1];
    if (session && request.method === 'DELETE') {
      revoke(token);
      response.setHeader('Set-Cookie', cookie('', 0));
      return finish(204);
    }
    if (request.method !== 'GET') return finish(405);
    if (!signedIn(token)) return finish(401);
    if (session) return finish(204);
    if (streams.size >= 64) return finish(503);
    subscribe(response, token);
    return true;
  }

  return { handle, publish, close() { for (const response of streams.keys()) response.end(); } };
}
