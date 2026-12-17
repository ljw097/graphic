// 웹소켓 게이트웨이: 채널 구독과 방송
import type http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { App } from './api.ts';
import { orderView } from './api.ts';
import type { Account } from '../accounts.ts';
import { powerNow } from '../accounts.ts';
import type { Order } from '../market/book.ts';
import type { Trade, Interval } from '../market/exchange.ts';
import { INTERVALS } from '../market/exchange.ts';
import { LEVELS } from '../rules.ts';
import { clock } from '../clock.ts';

interface Conn {
  ws: WebSocket;
  accountId: number;
  subs: Set<string>;
  seq: Map<string, number>;
  msgTimes: number[];
  openedAt: number;
}

const ALWAYS = ['user.balance', 'user.orders', 'user.power'];

function validChannel(ch: string) {
  if (ch === 'ticker.all' || ch === 'ranking.updated' || ch === 'feed.global') return true;
  let m = /^(book|trades)\.(\d{1,2})$/.exec(ch);
  if (m) return Number(m[2]) < LEVELS;
  m = /^candles\.(\d{1,2})\.(10s|1m|5m|15m)$/.exec(ch);
  if (m) return Number(m[1]) < LEVELS;
  return false;
}

export function attachWs(server: http.Server, app: App) {
  const { game, auth, cfg } = app;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const conns = new Set<Conn>();
  const byAcc = new Map<number, Set<Conn>>();

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname !== '/ws') return socket.destroy();
    const origin = req.headers.origin;
    if (cfg.allowedOrigin && origin !== cfg.allowedOrigin) return socket.destroy();
    const accId = auth.useTicket(url.searchParams.get('ticket') ?? '');
    const acc = accId ? game.accounts.get(accId) : undefined;
    if (!acc || acc.kind !== 'human') {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      return socket.destroy();
    }
    // 정지된 계정은 티켓이 있어도 연결하지 않는다
    if (acc.status === 'suspended' && game.phase() !== 'closed') {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnect(ws, acc));
  });

  function onConnect(ws: WebSocket, acc: Account) {
    const c: Conn = { ws, accountId: acc.id, subs: new Set(ALWAYS), seq: new Map(), msgTimes: [], openedAt: Date.now() };
    const mine = byAcc.get(acc.id) ?? new Set();
    // 계정당 동시 연결 3개: 넘으면 가장 오래된 연결을 닫는다
    if (mine.size >= 3) {
      const oldest = [...mine].sort((a, b) => a.openedAt - b.openedAt)[0];
      oldest.ws.close(4009, 'too many connections');
    }
    mine.add(c);
    byAcc.set(acc.id, mine);
    conns.add(c);
    acc.lastSeen = Date.now();
    (ws as any).isAlive = true;
    ws.on('pong', () => ((ws as any).isAlive = true));
    ws.on('message', (raw) => {
      const now = Date.now();
      c.msgTimes = c.msgTimes.filter((t) => t > now - 1000);
      c.msgTimes.push(now);
      if (c.msgTimes.length > 20) return ws.close(4008, 'rate limit');
      acc.lastSeen = now;
      let m: any;
      try {
        m = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (m?.op === 'ping') return send(c, 'pong', { now: clock.now() });
      const chans: string[] = Array.isArray(m?.ch) ? m.ch : [m?.ch];
      for (const ch of chans) {
        if (typeof ch !== 'string' || !validChannel(ch)) continue;
        if (m.op === 'subscribe') {
          if (c.subs.size >= 30) return ws.close(4008, 'too many subscriptions');
          c.subs.add(ch);
          c.seq.set(ch, 0);
          snapshot(c, ch);
        } else if (m.op === 'unsubscribe' && !ALWAYS.includes(ch)) c.subs.delete(ch);
      }
    });
    ws.on('close', () => {
      conns.delete(c);
      byAcc.get(acc.id)?.delete(c);
    });
    send(c, 'hello', { now: clock.now(), event: game.eventInfo() });
  }

  function send(c: Conn, ch: string, data: unknown) {
    if (c.ws.readyState !== WebSocket.OPEN) return;
    const seq = (c.seq.get(ch) ?? 0) + 1;
    c.seq.set(ch, seq);
    c.ws.send(JSON.stringify({ ch, seq, data }));
  }
  function toSubs(ch: string, data: unknown) {
    let payload: unknown;
    for (const c of conns) {
      if (!c.subs.has(ch)) continue;
      payload ??= data;
      send(c, ch, payload);
    }
  }
  function toAccount(id: number, ch: string, data: unknown) {
    const s = byAcc.get(id);
    if (!s) return;
    for (const c of s) if (c.subs.has(ch)) send(c, ch, data);
  }

  const bookView = (l: number) => {
    const b = game.ex.levels[l].book;
    return { level: l, bids: b.depth('buy', 10), asks: b.depth('sell', 10) };
  };
  const tickerAll = (onlyChanged: boolean) => {
    const now = clock.now();
    const list = [];
    for (const lm of game.ex.levels) {
      if (onlyChanged && !lm.changed) continue;
      list.push(game.ex.ticker(lm.level, now));
    }
    return { at: now, index: game.ex.index, indexChange: game.ex.indexChange(now), tickers: list, phase: game.phase(now), full: !onlyChanged };
  };

  function snapshot(c: Conn, ch: string) {
    if (ch === 'ticker.all') return send(c, ch, tickerAll(false));
    let m = /^book\.(\d+)$/.exec(ch);
    if (m) {
      const v = bookView(Number(m[1]));
      const mine = [];
      for (const o of game.ex.openOrdersOf(c.accountId)) if (o.level === v.level && o.status === 'open') mine.push(o.price);
      return send(c, ch, { ...v, mine, snapshot: true });
    }
    m = /^trades\.(\d+)$/.exec(ch);
    if (m) {
      const t = game.ex.levels[Number(m[1])].trades.slice(-30).reverse();
      return send(c, ch, { snapshot: true, trades: t.map((x) => ({ id: x.id, price: x.price, qty: x.qty, at: x.at, side: x.taker })) });
    }
  }

  // ── 게임 이벤트 → 채널 ──
  const balanceDirty = new Set<number>();
  game.on('balance', (acc: Account) => balanceDirty.add(acc.id));
  game.on('order', (acc: Account, o: Order) => toAccount(acc.id, 'user.orders', { order: orderView(o) }));
  game.on('fill', (acc: Account, f: unknown) => toAccount(acc.id, 'user.orders', { fill: f }));
  game.on('bonus', (acc: Account, amount: number, box?: unknown) => toAccount(acc.id, 'user.balance', { bonus: amount, box }));
  game.on('feed', (m: unknown) => toSubs('feed.global', m));
  game.liveConnections = (id: number) => byAcc.get(id)?.size ?? 0;
  // 정지: 닫기 전에 안내 메시지를 먼저 보내고 0.2초 뒤 4403으로 닫는다
  game.on('kick', (id: number, info?: { reason: string; at: number }) => {
    const acc = game.accounts.get(id);
    for (const c of byAcc.get(id) ?? []) {
      if (c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(JSON.stringify({ ch: 'user.notice', seq: 0, data: { kind: 'suspended', reason: info?.reason ?? acc?.suspendReason ?? '', at: info?.at ?? acc?.suspendedAt ?? Date.now() } }));
      }
      setTimeout(() => c.ws.close(4403, 'suspended'), 200);
    }
  });
  game.on('logout', (id: number) => {
    for (const c of byAcc.get(id) ?? []) c.ws.close(4401, 'logout');
  });
  game.on('ranking', () => {
    for (const c of conns) {
      if (!c.subs.has('ranking.updated')) continue;
      const i = game.rankHuman.findIndex((x) => x.id === c.accountId);
      const me = i >= 0 ? game.rankHuman[i] : null;
      send(c, 'ranking.updated', {
        at: game.rankAt,
        me: me ? { ...me, of: game.rankHuman.length, gapToNext: i > 0 ? game.rankHuman[i - 1].total - me.total + 1 : 0 } : null,
      });
    }
  });
  game.on('phase', (p: string) => toSubs('feed.global', { kind: 'phase', phase: p, text: '', at: clock.now(), event: game.eventInfo() }));

  const tradeBuf: Trade[][] = Array.from({ length: LEVELS }, () => []);
  game.on('trade', (t: Trade) => {
    if (!clock.simulating) tradeBuf[t.level].push(t);
  });

  // 100ms: 체결 묶음
  const iv1 = setInterval(() => {
    for (let l = 0; l < LEVELS; l++) {
      const buf = tradeBuf[l];
      if (!buf.length) continue;
      tradeBuf[l] = [];
      toSubs(`trades.${l}`, { trades: buf.reverse().map((x) => ({ id: x.id, price: x.price, qty: x.qty, at: x.at, side: x.taker })) });
    }
    for (const id of balanceDirty) {
      const acc = game.accounts.get(id);
      if (!acc) continue;
      toAccount(id, 'user.balance', {
        gold: acc.gold,
        goldRes: acc.goldRes,
        cards: acc.cards,
        cardsRes: acc.cardsRes,
        total: game.totalOf(acc),
        items: { ...acc.items },
        test: acc.test ? { gold: acc.test.gold, sure: acc.test.sure, power: acc.test.power, items: acc.test.items } : null,
      });
      toAccount(id, 'user.power', { ...game.powerOf(acc), max: 10 });
    }
    balanceDirty.clear();
  }, 100);

  // 200ms: 호가
  const iv2 = setInterval(() => {
    for (const lm of game.ex.levels) {
      if (!lm.book.dirty.size) continue;
      lm.book.dirty.clear();
      const ch = `book.${lm.level}`;
      let any = false;
      for (const c of conns) if (c.subs.has(ch)) any = true;
      if (!any) continue;
      const v = bookView(lm.level);
      for (const c of conns) {
        if (!c.subs.has(ch)) continue;
        const mine = [];
        for (const o of game.ex.openOrdersOf(c.accountId)) if (o.level === lm.level && o.status === 'open') mine.push(o.price);
        send(c, ch, { ...v, mine });
      }
    }
  }, 200);

  // 250ms: 시세 (바뀐 종목만)
  const iv3 = setInterval(() => {
    const anyChanged = game.ex.levels.some((l) => l.changed);
    if (!anyChanged) return;
    const data = tickerAll(true);
    for (const lm of game.ex.levels) lm.changed = false;
    toSubs('ticker.all', data);
  }, 250);

  // 1초: 진행 중인 봉
  const iv4 = setInterval(() => {
    for (const c of conns) {
      for (const ch of c.subs) {
        const m = /^candles\.(\d+)\.(\w+)$/.exec(ch);
        if (!m) continue;
        const arr = game.ex.levels[Number(m[1])].candles[m[2] as Interval];
        const last = arr[arr.length - 1];
        if (last) send(c, ch, { candle: last, interval: m[2], ms: INTERVALS[m[2] as Interval] });
      }
    }
  }, 1000);

  // 25초 ping, 60초 무응답 정리
  const iv5 = setInterval(() => {
    for (const c of conns) {
      const ws = c.ws as any;
      if (ws.missed >= 2) {
        c.ws.terminate();
        continue;
      }
      ws.missed = ws.isAlive ? 0 : (ws.missed ?? 0) + 1;
      ws.isAlive = false;
      c.ws.ping();
      const acc = game.accounts.get(c.accountId);
      if (acc && ws.missed === 0) acc.lastSeen = Date.now();
    }
  }, 25_000);

  return {
    close() {
      for (const i of [iv1, iv2, iv3, iv4, iv5]) clearInterval(i);
      wss.close();
    },
    count: () => conns.size,
  };
}
