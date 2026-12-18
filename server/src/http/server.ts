// HTTP 서버: API, 정적 파일(SPA), 보안 헤더
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildApi, type App } from './api.ts';
import { parseCookies, readBody, type Req, type Res } from './router.ts';
import { GameError } from '../util.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

/**
 * 요청한 쪽 IP. 믿는 프록시가 없으면 X-Forwarded-For는 누구나 꾸밀 수 있으므로 무시한다.
 * 믿는 프록시가 n단이면 오른쪽에서 n번째 주소(가장 바깥 믿는 프록시가 본 주소)를 쓴다.
 */
export function clientIp(rq: http.IncomingMessage, trustProxy: number): string {
  const remote = rq.socket.remoteAddress ?? '';
  if (trustProxy <= 0) return remote;
  const xff = rq.headers['x-forwarded-for'];
  const raw = Array.isArray(xff) ? xff.join(',') : (xff ?? '');
  const hops = raw.split(',').map((s) => s.trim()).filter(Boolean);
  if (!hops.length) return remote;
  return hops[Math.max(0, hops.length - trustProxy)];
}

export function createServer(app: App) {
  const router = buildApi(app);
  const staticDir = app.cfg.staticDir;
  const indexFile = ['index.html', '200.html'].map((f) => path.join(staticDir, f)).find((f) => fs.existsSync(f));
  // SPA 시작 스크립트(인라인)만 해시로 허용한다. 프런트를 다시 빌드하면 파일 시각이 바뀌므로 다시 계산한다.
  let cspCache = { mtime: -1, value: '' };
  const csp = () => {
    let mtime = 0;
    try {
      mtime = indexFile ? fs.statSync(indexFile).mtimeMs : 0;
    } catch {
      /* 없음 */
    }
    if (mtime === cspCache.mtime) return cspCache.value;
    const hashes: string[] = [];
    if (indexFile && mtime) {
      const html = fs.readFileSync(indexFile, 'utf8');
      for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
        hashes.push(`'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
      }
    }
    const value = [
      "default-src 'self'",
      `script-src 'self' ${hashes.join(' ')}`.trim(),
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self' ws: wss:",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ');
    cspCache = { mtime, value };
    return value;
  };

  const secHeaders = (res: http.ServerResponse) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    if (!app.cfg.insecureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  };

  const server = http.createServer(async (rq, rs) => {
    const url = new URL(rq.url ?? '/', 'http://x');
    secHeaders(rs);
    const isApi = url.pathname.startsWith('/api/') || url.pathname.startsWith('/admin/v1/');
    if (!isApi) return serveStatic(url.pathname, rs);
    const ip = clientIp(rq, app.cfg.trustProxy);
    const res: Res = { status: 200, headers: {}, body: null };
    try {
      // CSRF: 상태 변경 요청은 Origin 검사
      if (rq.method !== 'GET' && rq.headers.origin) {
        const host = rq.headers.host;
        const okOrigin = app.cfg.allowedOrigin ? rq.headers.origin === app.cfg.allowedOrigin : new URL(rq.headers.origin).host === host;
        if (!okOrigin) throw new GameError('BAD_ORIGIN', '허용되지 않은 출처예요', 403);
      }
      const m = router.match(rq.method ?? 'GET', url.pathname);
      if (!m) throw new GameError('NOT_FOUND', '없는 주소예요', 404);
      if (m === 'method') throw new GameError('METHOD_NOT_ALLOWED', '허용되지 않은 방식이에요', 405);
      const body = await readBody(rq).catch((e) => {
        throw new GameError(e.code === 'TOO_LARGE' ? 'TOO_LARGE' : 'BAD_JSON', '요청 형식이 올바르지 않아요', e.code === 'TOO_LARGE' ? 413 : 400);
      });
      const req: Req = {
        raw: rq,
        method: rq.method ?? 'GET',
        path: url.pathname,
        query: url.searchParams,
        params: m.params,
        body,
        headers: rq.headers,
        ip,
        cookies: parseCookies(rq.headers.cookie),
      };
      res.body = await m.handler(req, res);
    } catch (e) {
      if (e instanceof GameError) {
        res.status = e.status;
        res.body = { code: e.code, message: e.message, details: e.details };
        if (e.code === 'RATE_LIMITED') res.headers['Retry-After'] = String((e.details as any)?.retryAfter ?? 1);
      } else {
        console.error(e);
        res.status = 500;
        res.body = { code: 'INTERNAL', message: '잠시 문제가 생겼어요' };
      }
    }
    rs.statusCode = res.status;
    rs.setHeader('Content-Type', 'application/json; charset=utf-8');
    rs.setHeader('Cache-Control', 'no-store');
    for (const [k, v] of Object.entries(res.headers)) rs.setHeader(k, v);
    rs.end(JSON.stringify(res.body ?? {}));
  });

  function serveStatic(p: string, rs: http.ServerResponse) {
    let rel = decodeURIComponent(p);
    if (rel.includes('\0')) return notFound(rs);
    let file = path.normalize(path.join(staticDir, rel));
    if (!file.startsWith(path.normalize(staticDir))) return notFound(rs);
    try {
      if (fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    } catch {
      /* 아래에서 처리 */
    }
    if (!fs.existsSync(file) || path.extname(file) === '') {
      if (!indexFile) return notFound(rs, '프런트엔드 빌드가 없어요. `npm run build`를 먼저 실행하세요.');
      file = indexFile;
    }
    const ext = path.extname(file);
    rs.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
    if (ext === '.html') {
      rs.setHeader('Content-Security-Policy', csp());
      rs.setHeader('Cache-Control', 'no-cache');
    } else if (rel.includes('/_app/immutable/')) rs.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    else if (rel.endsWith('service-worker.js') || rel.endsWith('/assets/cards/manifest.json')) rs.setHeader('Cache-Control', 'no-cache');
    else rs.setHeader('Cache-Control', 'public, max-age=3600');
    fs.createReadStream(file).pipe(rs);
  }
  function notFound(rs: http.ServerResponse, msg = 'Not found') {
    rs.statusCode = 404;
    rs.setHeader('Content-Type', 'text/plain; charset=utf-8');
    rs.end(msg);
  }

  return server;
}
