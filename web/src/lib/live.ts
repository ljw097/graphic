// 실시간 연결: 웹소켓 하나, 채널 구독, 재연결, 폴링 대체 경로
import { api, setSuspendHandler } from './api';
import { app, applyTickers, loadSummary, loadTickers, toast, loadEvent } from './state.svelte';
import { prefs } from './settings.svelte';
import { haptic } from './haptics';
import { gold } from './format';

type Handler = (data: any, seq: number) => void;

const BASE = ['ticker.all', 'feed.global', 'ranking.updated'];
const handlers = new Map<string, Set<Handler>>();
const lastSeq = new Map<string, number>();
let ws: WebSocket | null = null;
let failures = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let wsRetryTimer: ReturnType<typeof setInterval> | null = null;
let stopped = false;
let hidden = false;
let lastTickerApply = 0;
let pendingTicker: any = null;

export function on(ch: string, h: Handler) {
  let s = handlers.get(ch);
  if (!s) {
    s = new Set();
    handlers.set(ch, s);
  }
  s.add(h);
  if (s.size === 1) send({ op: 'subscribe', ch: [ch] });
  return () => {
    s!.delete(h);
    if (s!.size === 0 && !BASE.includes(ch) && !ch.startsWith('user.')) {
      handlers.delete(ch);
      send({ op: 'unsubscribe', ch: [ch] });
    }
  };
}

/** 정지: 4403·user.notice·403 SUSPENDED 모두 여기로. 다시 연결하지 않는다 */
export function suspend(d: { reason?: string; at?: number }) {
  app.suspended = { reason: d.reason ?? '', at: d.at || Date.now() };
  disconnect();
}
setSuspendHandler(suspend);

/** 화면이 다시 보이면 /me를 한 번 불러 정지 여부를 확인한다 (꺼져 있던 동안의 정지) */
async function checkSuspended() {
  if (app.suspended || !app.authed) return;
  try {
    await api('/me');
  } catch {
    /* 403 SUSPENDED면 api가 suspend()를 부른다 */
  }
}

function send(m: unknown) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
}

function dispatch(ch: string, data: any, seq: number) {
  const prev = lastSeq.get(ch) ?? 0;
  lastSeq.set(ch, seq);
  if (prev && seq !== prev + 1) {
    // 빠진 메시지 → 그 채널만 스냅샷 다시 받기
    if (ch.startsWith('user.')) loadSummary().catch(() => {});
    else {
      lastSeq.delete(ch);
      send({ op: 'subscribe', ch: [ch] });
    }
  }
  for (const h of handlers.get(ch) ?? []) h(data, seq);
}

export async function connect() {
  stopped = false;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  let ticket: string;
  try {
    ticket = (await api<{ ticket: string }>('/ws/ticket', { method: 'POST' })).ticket;
  } catch {
    return scheduleRetry();
  }
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const sock = new WebSocket(`${proto}://${location.host}/ws?ticket=${encodeURIComponent(ticket)}`);
  ws = sock;
  sock.onopen = async () => {
    failures = 0;
    app.connected = true;
    stopPolling();
    lastSeq.clear();
    // 다시 연결되면 전체 상태를 맞춘 뒤 구독
    await Promise.allSettled([loadSummary(), loadTickers(), loadEvent()]);
    const chans = new Set([...BASE, ...(hidden ? [] : handlers.keys())]);
    send({ op: 'subscribe', ch: [...chans].filter((c) => !c.startsWith('user.')) });
  };
  sock.onmessage = (ev) => {
    let m: any;
    try {
      m = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (m.ch === 'hello' || m.ch === 'pong') return;
    if (m.ch === 'user.notice') {
      if (m.data?.kind === 'suspended') suspend(m.data);
      return;
    }
    dispatch(m.ch, m.data, m.seq);
  };
  sock.onclose = (ev) => {
    if (ws !== sock) return;
    ws = null;
    app.connected = false;
    if (ev.code === 4403) {
      suspend(app.suspended ?? {});
      checkSuspended();
      return;
    }
    if (!stopped) scheduleRetry();
  };
  sock.onerror = () => sock.close();
}

function scheduleRetry() {
  if (stopped) return;
  failures++;
  app.connected = false;
  if (failures >= 3) startPolling();
  const base = [500, 1000, 2000, 4000, 8000][Math.min(failures - 1, 4)] ?? 10_000;
  const delay = Math.min(10_000, base * (0.7 + Math.random() * 0.6));
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(connect, app.polling ? 30_000 : delay);
}

function startPolling() {
  if (pollTimer) return;
  app.polling = true;
  pollTimer = setInterval(() => {
    if (hidden) return;
    loadTickers().catch(() => {});
    loadSummary().catch(() => {});
  }, 2000);
}
function stopPolling() {
  app.polling = false;
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
  if (wsRetryTimer) clearInterval(wsRetryTimer);
  wsRetryTimer = null;
}

export function disconnect() {
  stopped = true;
  ws?.close();
  ws = null;
  stopPolling();
}

export function onVisibility(isHidden: boolean) {
  hidden = isHidden;
  if (isHidden) {
    // 백그라운드: user.* 만 남김
    send({ op: 'unsubscribe', ch: [...handlers.keys(), ...BASE].filter((c) => !c.startsWith('user.')) });
  } else {
    checkSuspended();
    Promise.allSettled([loadSummary(), loadTickers(), loadEvent()]);
    lastSeq.clear();
    send({ op: 'subscribe', ch: [...new Set([...BASE, ...handlers.keys()])].filter((c) => !c.startsWith('user.')) });
  }
}

// ── 항상 구독하는 채널 처리 ──
on('ticker.all', (d) => {
  if (prefs.saver && !d.full) {
    // 데이터 절약: 1초에 한 번만 반영
    pendingTicker = pendingTicker ? { ...d, tickers: [...pendingTicker.tickers.filter((t: any) => !d.tickers.some((x: any) => x.level === t.level)), ...d.tickers] } : d;
    if (Date.now() - lastTickerApply < 1000) return;
    d = pendingTicker;
    pendingTicker = null;
  }
  lastTickerApply = Date.now();
  applyTickers(d, d.full);
  if (app.event && d.phase && d.phase !== app.event.phase) loadEvent();
});

on('user.balance', (d) => {
  if (d.bonus) {
    // 정각 상자: 토스트 대신 화면 아래에서 상자 카드가 올라온다 (강화 연출 중이면 끝날 때까지 보류)
    if (d.box) app.box = d.box;
    else {
      app.goldDelta = { id: Date.now(), amount: d.bonus };
      toast(`정각 보너스 +${gold(d.bonus)}`, 'success');
    }
    return;
  }
  app.bal = { gold: d.gold, goldRes: d.goldRes, cards: d.cards, cardsRes: d.cardsRes, total: d.total, items: d.items, test: d.test ?? null };
});
on('user.power', (d) => {
  app.power = { ...d, at: Date.now() };
});
on('user.orders', (d) => {
  if (d.fill) {
    const f = d.fill;
    haptic([10, 40, 10]);
    toast(`+${f.level} 카드 ${f.qty}장을 ${f.side === 'buy' ? '샀어요' : '팔았어요'} · ${gold(f.price)}`, 'success');
  }
  if (d.order) {
    const o = d.order;
    const open = o.status === 'open' || o.status === 'pending';
    void open;
    api('/me/summary')
      .then((s) => {
        app.pendingOrders = s.pendingOrders;
        app.summary = s;
      })
      .catch(() => {});
    if (o.status === 'expired') toast(`+${o.level} 카드 지정가 주문이 기간 만료로 취소됐어요`);
  }
});
on('ranking.updated', (d) => {
  app.rankAt = d.at;
  if (d.me) app.rank = d.me;
});
on('feed.global', (d) => {
  if (d.kind === 'phase') {
    loadEvent();
    if (d.text) toast(d.text);
    return;
  }
  if (prefs.broadcast === 'off') return;
  if (d.kind === 'enhance' && prefs.broadcast === '18' && (d.level ?? 0) < 18) return;
  app.feedQueue = [...app.feedQueue, d].slice(-10);
});
