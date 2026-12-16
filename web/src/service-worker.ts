/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
// 앱 껍데기(빌드 파일·폰트·아이콘)만 캐시한다. API와 실시간 데이터는 캐시하지 않는다.
import { build, files, version } from '$service-worker';

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE = `shell-${version}`;
const ASSETS = [...build, ...files.filter((f) => !f.startsWith('/assets/cards/manifest'))];

sw.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(ASSETS))
      .then(() => sw.skipWaiting()),
  );
});

sw.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => sw.clients.claim()),
  );
});

sw.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/admin') || url.pathname.startsWith('/ws')) return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      if (ASSETS.includes(url.pathname)) {
        const hit = await cache.match(url.pathname);
        if (hit) return hit;
      }
      try {
        return await fetch(req);
      } catch {
        // 오프라인: 화면 이동은 앱 껍데기(index.html)로 응답
        if (req.mode === 'navigate') {
          const shell = (await cache.match('/index.html')) ?? (await cache.match('/'));
          if (shell) return shell;
        }
        return new Response('오프라인', { status: 503 });
      }
    })(),
  );
});
