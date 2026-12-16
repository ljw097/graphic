// 공개 REST API (/api/v1) 와 관리자 API (/admin/v1)
import type { Game } from '../game.ts';
import type { AgentRuntime } from '../agents/runtime.ts';
import { Auth, validNickname } from '../auth.ts';
import type { Account } from '../accounts.ts';
import { powerNow, pushActivity } from '../accounts.ts';
import type { Order } from '../market/book.ts';
import { INTERVALS, type Interval, type ViSettings } from '../market/exchange.ts';
import { Router, type Req, type Res } from './router.ts';
import { GameError, RateLimiter } from '../util.ts';
import { clock } from '../clock.ts';
import {
  LEVELS,
  THEO,
  ENHANCE_P,
  ENHANCE_COST,
  DEALER_LIMIT,
  START_GOLD,
  START_CARDS,
  fee,
  publicRules,
  symbol,
  tickSize,
  grade,
} from '../rules.ts';
import type { Config } from '../config.ts';
import { ARCH_BY_ID, type ArchId } from '../agents/archetypes.ts';

export interface App {
  game: Game;
  runtime: AgentRuntime;
  auth: Auth;
  cfg: Config;
  limiter: RateLimiter;
}

const REFRESH_COOKIE = 'rt';

/**
 * IP 기준 속도 제한. 현장에서는 참가자 100여 명이 공유기 IP 하나를 함께 쓰므로,
 * IP 제한은 '공격 차단용 상한'으로만 넉넉하게 두고 실제 제한은 닉네임·세션 단위로 건다.
 */
export const IP_LIMITS = {
  enter: { perSec: 300 / 60, burst: 150 },
  pinFail: { perSec: 60 / 60, burst: 60 },
  refresh: { perSec: 600 / 60, burst: 200 },
  nickname: { perSec: 30, burst: 60 },
  time: { perSec: 20, burst: 100 },
};

export function orderView(o: Order) {
  return {
    id: o.id,
    level: o.level,
    side: o.side,
    type: o.type,
    price: o.price,
    qty: o.qty,
    filled: o.filled,
    avgPrice: o.filled ? Math.round(o.filledValue / o.filled) : 0,
    status: o.status,
    tif: o.tif,
    expiresAt: o.expiresAt,
    createdAt: o.createdAt,
    reason: o.cancelReason,
  };
}

export function buildApi(app: App) {
  const { game, auth, cfg, limiter } = app;
  const r = new Router();
  const pre = '/api/v1';

  // ───────────── 도우미 ─────────────
  const rate = (key: string, perSec: number, burst?: number) => {
    const c = limiter.check(key, perSec, burst);
    if (!c.ok) throw new GameError('RATE_LIMITED', '잠시 후 다시 시도해 주세요', 429, { retryAfter: c.retryAfter });
  };
  const me = (req: Req): Account => {
    const h = req.headers.authorization;
    const tok = h?.startsWith('Bearer ') ? h.slice(7) : '';
    const p = tok ? auth.verifyAccess(tok) : null;
    if (!p) throw new GameError('UNAUTHORIZED', '다시 입장해 주세요', 401);
    const acc = game.accounts.get(p.sub);
    if (!acc || acc.kind !== 'human') throw new GameError('UNAUTHORIZED', '다시 입장해 주세요', 401);
    acc.lastSeen = Date.now();
    return acc;
  };
  const only = (body: any, keys: string[]) => {
    if (body === undefined || body === null) return {};
    if (typeof body !== 'object' || Array.isArray(body)) throw new GameError('BAD_REQUEST', '요청 형식이 올바르지 않아요');
    for (const k of Object.keys(body)) if (!keys.includes(k)) throw new GameError('BAD_REQUEST', `알 수 없는 항목: ${k}`);
    return body;
  };
  /** 상태를 바꾸는 요청: Idempotency-Key 필수, 같은 키는 처음 결과를 다시 돌려준다 */
  const idem = (req: Req, acc: Account | null, fn: () => unknown) => {
    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || key.length < 8 || key.length > 80)
      throw new GameError('IDEMPOTENCY_REQUIRED', 'Idempotency-Key 헤더가 필요해요');
    const k = `${acc?.id ?? req.ip}:${req.method}:${req.path}:${key}`;
    const hit = game.idem.get(k);
    if (hit) return hit.result;
    const result = fn();
    game.idem.set(k, { at: Date.now(), result });
    return result;
  };
  const lv = (s: string | undefined) => {
    const n = Number(s);
    if (!Number.isInteger(n) || n < 0 || n >= LEVELS) throw new GameError('BAD_LEVEL', '단계가 올바르지 않아요', 404);
    return n;
  };
  const setRefresh = (res: Res, token: string | null) => {
    const attrs = [`${REFRESH_COOKIE}=${token ?? ''}`, 'HttpOnly', 'SameSite=Strict', `Path=${pre}/auth`, `Max-Age=${token ? 12 * 3600 : 0}`];
    if (!cfg.insecureCookies) attrs.push('Secure');
    res.headers['Set-Cookie'] = attrs.join('; ');
  };

  const balanceView = (acc: Account) => ({
    gold: acc.gold,
    goldRes: acc.goldRes,
    cards: acc.cards,
    cardsRes: acc.cardsRes,
    total: game.totalOf(acc),
    power: { ...powerNow(acc, clock.now()), max: 10 },
  });

  const rankOf = (acc: Account, scope: 'human' | 'all' = 'human') => {
    const list = scope === 'human' ? game.rankHuman : game.rankAll;
    const i = list.findIndex((x) => x.id === acc.id);
    if (i < 0) return null;
    const e = list[i];
    const above = i > 0 ? list[i - 1] : null;
    return { ...e, of: list.length, gapToNext: above ? above.total - e.total + 1 : 0 };
  };

  const situation = (acc: Account) => {
    const now = clock.now();
    const info = game.eventInfo();
    if (info.phase === 'closing' || (info.phase === 'open' && info.closingAt - now < 10 * 60_000))
      return '곧 마감 경매가 시작돼요. 마지막 가격을 정할 시간이에요';
    const lastFill = game.fills.get(acc.id)?.[0];
    if (lastFill && now - lastFill.at < 30_000)
      return `방금 +${lastFill.level} 카드 ${lastFill.qty}장을 ${lastFill.side === 'buy' ? '샀어요' : '팔았어요'}`;
    if (info.phase === 'open' && powerNow(acc, now).power >= 10) return '전력이 가득 찼어요. 카드를 조립하러 가볼까요?';
    const top = game.topLevel(acc);
    const pending = game.ex.openOrdersOf(acc.id).size;
    if (top >= 1) return `+${top} 카드를 키우는 중${pending ? ` · 주문 ${pending}건 대기` : ''}`;
    if (pending) return `주문 ${pending}건이 거래를 기다리고 있어요`;
    return '+0 카드를 강화해서 키워 보세요';
  };

  // ───────────── 입장 ─────────────
  r.post(pre + '/auth/enter', async (req, res) => {
    rate('enter-ip:' + req.ip, IP_LIMITS.enter.perSec, IP_LIMITS.enter.burst);
    const b = only(req.body, ['code', 'nickname', 'pin']);
    const code = String(b.code ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
    if (code !== cfg.entryCode) throw new GameError('BAD_CODE', '입장 코드가 맞지 않아요', 403);
    const nick = String(b.nickname ?? '').normalize('NFC').trim();
    const pin = String(b.pin ?? '');
    // 닉네임당 분당 10회 (기획서의 입장 속도 제한을 계정 단위로)
    rate('enter-nick:' + nick.toLowerCase(), 10 / 60, 10);
    const existing = game.byNick.get(nick.toLowerCase());
    const phase = game.phase();
    if (existing) {
      if (existing.lockUntil > Date.now())
        throw new GameError('PIN_LOCKED', `PIN을 여러 번 틀렸어요. ${Math.ceil((existing.lockUntil - Date.now()) / 60000)}분 뒤에 다시 해 주세요`, 423);
      if (!existing.pinHash || !Auth.checkPin(pin, existing.pinHash, existing.pinSalt!)) {
        // 여러 닉네임에 PIN을 돌려 대입하는 것을 막는 IP 단위 실패 한도
        rate('pinfail-ip:' + req.ip, IP_LIMITS.pinFail.perSec, IP_LIMITS.pinFail.burst);
        existing.pinFails++;
        if (existing.pinFails >= 5) {
          existing.lockUntil = Date.now() + 5 * 60_000;
          existing.pinFails = 0;
        }
        throw new GameError('BAD_PIN', 'PIN이 맞지 않아요', 401, { left: 5 - existing.pinFails });
      }
      if (existing.status === 'suspended' && phase !== 'closed') throw new GameError('SUSPENDED', '이용이 정지된 계정이에요', 403);
      existing.pinFails = 0;
      const { token } = auth.newFamily(existing.id, phase === 'closed');
      setRefresh(res, token);
      const access = auth.issueAccess(existing.id, existing.role, phase === 'closed');
      return { accessToken: access.token, expiresAt: access.expiresAt, account: { id: existing.id, nickname: existing.nickname }, created: false };
    }
    if (phase === 'closed') throw new GameError('PHASE_CLOSED', '이벤트가 끝나 새로 입장할 수 없어요', 423);
    const nerr = validNickname(nick);
    if (nerr) throw new GameError('BAD_NICKNAME', nerr);
    const perr = Auth.validPin(pin);
    if (perr) throw new GameError('BAD_PIN_FORMAT', perr);
    const { hash, salt } = Auth.hashPin(pin);
    const acc = game.signupHuman(nick, hash, salt);
    const { token } = auth.newFamily(acc.id);
    setRefresh(res, token);
    const access = auth.issueAccess(acc.id, acc.role);
    pushActivity(acc, { at: clock.now(), type: 'bonus', text: `가입 지급 ${START_GOLD.toLocaleString()} G + +0 카드 ${START_CARDS}장` });
    return { accessToken: access.token, expiresAt: access.expiresAt, account: { id: acc.id, nickname: acc.nickname }, created: true };
  });

  r.get(pre + '/auth/nickname', (req) => {
    rate('nick:' + req.ip, IP_LIMITS.nickname.perSec, IP_LIMITS.nickname.burst);
    const q = (req.query.get('q') ?? '').normalize('NFC').trim();
    const err = validNickname(q);
    if (err) return { ok: false, reason: err };
    return game.byNick.has(q.toLowerCase()) ? { ok: false, exists: true, reason: '이미 있어요' } : { ok: true };
  });

  r.post(pre + '/auth/refresh', (req, res) => {
    rate('refresh-ip:' + req.ip, IP_LIMITS.refresh.perSec, IP_LIMITS.refresh.burst);
    const tok = req.cookies[REFRESH_COOKIE];
    if (!tok) throw new GameError('UNAUTHORIZED', '다시 입장해 주세요', 401);
    // 모르는 토큰은 바로 401 (속도 제한 바구니를 함께 쓰다가 429가 나면 프런트가 로그아웃하지 못하고 재시도만 한다)
    const fam = auth.familyOf(tok);
    if (!fam) throw new GameError('UNAUTHORIZED', '다시 입장해 주세요', 401);
    // 세션(리프레시 계열)당 분당 10회
    rate('refresh:' + fam.id, 10 / 60, 10);
    const { token, family } = auth.rotate(tok);
    const acc = game.accounts.get(family.accountId);
    if (!acc) throw new GameError('UNAUTHORIZED', '다시 입장해 주세요', 401);
    setRefresh(res, token);
    const a = auth.issueAccess(acc.id, acc.role, family.readOnly);
    return { accessToken: a.token, expiresAt: a.expiresAt, account: { id: acc.id, nickname: acc.nickname } };
  });

  r.post(pre + '/auth/logout', (req, res) => {
    const tok = req.cookies[REFRESH_COOKIE];
    const f = tok ? auth.familyOf(tok) : undefined;
    if (f) auth.revoke(f.id);
    setRefresh(res, null);
    return { ok: true };
  });

  r.put(pre + '/me/pin', (req) => {
    const acc = me(req);
    rate('pin:' + acc.id, 3 / 60, 3);
    const b = only(req.body, ['oldPin', 'newPin']);
    if (!Auth.checkPin(String(b.oldPin ?? ''), acc.pinHash!, acc.pinSalt!)) throw new GameError('BAD_PIN', '지금 PIN이 맞지 않아요', 401);
    const perr = Auth.validPin(String(b.newPin ?? ''));
    if (perr) throw new GameError('BAD_PIN_FORMAT', perr);
    const { hash, salt } = Auth.hashPin(String(b.newPin));
    acc.pinHash = hash;
    acc.pinSalt = salt;
    return { ok: true };
  });

  r.post(pre + '/ws/ticket', (req) => {
    const acc = me(req);
    rate('ticket:' + acc.id, 20 / 60, 20);
    return { ticket: auth.ticket(acc.id) };
  });

  // ───────────── 이벤트 ─────────────
  r.get(pre + '/time', (req) => {
    rate('time:' + req.ip, IP_LIMITS.time.perSec, IP_LIMITS.time.burst);
    return { now: clock.now() };
  });
  r.get(pre + '/event', () => game.eventInfo());
  r.get(pre + '/event/rules', () => ({ ...publicRules(), vi: { ...game.ex.vi }, entryCodeLength: 7 }));

  // ───────────── 내 정보 ─────────────
  r.get(pre + '/me', (req) => {
    const acc = me(req);
    return { id: acc.id, nickname: acc.nickname, role: acc.role, status: acc.status, createdAt: acc.createdAt };
  });

  r.get(pre + '/me/summary', (req) => {
    const acc = me(req);
    rate('summary:' + acc.id, 2, 4);
    const total = game.totalOf(acc);
    const startTotal = START_GOLD + START_CARDS * THEO[0];
    const open = [...game.ex.openOrdersOf(acc.id)];
    return {
      nickname: acc.nickname,
      ...balanceView(acc),
      cardValue: game.cardValue(acc),
      reservedValue: acc.goldRes + acc.cardsRes.reduce((s, q, l) => s + q * game.ex.levels[l].valuation, 0),
      startTotal,
      change: total / startTotal - 1,
      rank: rankOf(acc),
      pendingOrders: open.length,
      cardCount: acc.cards.reduce((a, b) => a + b, 0) + acc.cardsRes.reduce((a, b) => a + b, 0),
      situation: situation(acc),
      topLevel: game.topLevel(acc),
      dealerLeft: DEALER_LIMIT - acc.dealerSold,
      bonusCount: acc.bonusCount,
      captcha: game.captcha.get(acc.id)?.q ?? null,
      lastEnhanced: acc.stats.lastEnhancedLevel ?? null,
      avgCost: acc.avgCost,
    };
  });

  r.get(pre + '/me/assets/history', (req) => {
    const acc = me(req);
    return { points: [...acc.assetHistory, { at: clock.now(), total: game.totalOf(acc) }] };
  });
  r.get(pre + '/me/activity', (req) => {
    const acc = me(req);
    return { items: acc.activity.slice(0, 30) };
  });
  r.get(pre + '/me/settings', (req) => ({ prefs: me(req).prefs }));
  r.put(pre + '/me/settings', (req) => {
    const acc = me(req);
    rate('settings:' + acc.id, 30 / 60, 10);
    const b = only(req.body, ['prefs']);
    const prefs = b.prefs;
    if (!prefs || typeof prefs !== 'object' || JSON.stringify(prefs).length > 2000) throw new GameError('BAD_REQUEST', '설정이 올바르지 않아요');
    acc.prefs = prefs;
    return { prefs: acc.prefs };
  });

  // ───────────── 작업실 ─────────────
  r.get(pre + '/workshop/power', (req) => game.powerOf(me(req)));

  r.post(pre + '/workshop/assemble', (req) => {
    const acc = me(req);
    rate('assemble:' + acc.id, 2, 3);
    const b = only(req.body, ['holdMs', 'gapMs']);
    return idem(req, acc, () => game.assemble(acc, { holdMs: Number(b.holdMs) }));
  });

  r.post(pre + '/workshop/captcha', (req) => {
    const acc = me(req);
    rate('captcha:' + acc.id, 1, 3);
    const b = only(req.body, ['answer']);
    return { ok: game.solveCaptcha(acc, Number(b.answer)) };
  });

  r.post(pre + '/workshop/enhance', (req) => {
    const acc = me(req);
    rate('enhance:' + acc.id, 3, 3);
    const b = only(req.body, ['level']);
    return idem(req, acc, () => {
      const log = game.enhance(acc, Number(b.level));
      return { ...log, newLevel: log.result === 'success' ? log.from + 1 : null, balance: balanceView(acc) };
    });
  });

  r.get(pre + '/workshop/enhance/:rollId', (req) => {
    const acc = me(req);
    const log = game.rollIndex.get(req.params.rollId);
    if (!log || log.accountId !== acc.id) throw new GameError('NOT_FOUND', '기록을 찾을 수 없어요', 404);
    return { ...log, newLevel: log.result === 'success' ? log.from + 1 : null };
  });

  r.post(pre + '/workshop/dealer', (req) => {
    const acc = me(req);
    rate('dealer:' + acc.id, 2, 3);
    const b = only(req.body, ['qty']);
    return idem(req, acc, () => game.dealer(acc, Number(b.qty)));
  });

  r.get(pre + '/workshop/stats', (req) => {
    me(req);
    const now = clock.now();
    const rows = Array.from({ length: 20 }, (_, i) => ({ from: i, tries: 0, ok: 0, p: ENHANCE_P[i] }));
    for (const s of game.enhanceStats) {
      if (s.at < now - 10 * 60_000) continue;
      rows[s.from].tries++;
      if (s.ok) rows[s.from].ok++;
    }
    return { windowMs: 600_000, rows };
  });

  // ───────────── 보관함 ─────────────
  r.get(pre + '/inventory', (req) => {
    const acc = me(req);
    const items = [];
    for (let l = 0; l < LEVELS; l++) {
      const q = acc.cards[l] + acc.cardsRes[l];
      if (!q) continue;
      const lm = game.ex.levels[l];
      const bid = lm.book.bestBid();
      items.push({
        level: l,
        qty: q,
        available: acc.cards[l],
        reserved: acc.cardsRes[l],
        avgCost: acc.avgCost[l],
        valuation: lm.valuation,
        value: q * lm.valuation,
        sellNow: bid ? bid - fee(bid) : 0,
      });
    }
    return { items, total: items.reduce((s, x) => s + x.value, 0), dealerLeft: DEALER_LIMIT - acc.dealerSold, dealerPrice: 50, dealerLimit: DEALER_LIMIT };
  });

  r.get(pre + '/inventory/enhance-logs', (req) => {
    const acc = me(req);
    const all = game.enhanceLogs.get(acc.id) ?? [];
    const cursor = Number(req.query.get('cursor') ?? 0);
    const closed = game.phase() === 'closed';
    return {
      items: all.slice(cursor, cursor + 50).map((l) => ({ ...l, roll: closed ? l.roll : undefined })),
      next: cursor + 50 < all.length ? cursor + 50 : null,
    };
  });

  // ───────────── 시장 ─────────────
  r.get(pre + '/market/symbols', (req) => {
    me(req);
    return {
      symbols: game.ex.levels.map((lm) => ({
        level: lm.level,
        code: symbol(lm.level),
        grade: grade(lm.level),
        tick: tickSize(lm.price()),
        bandLo: lm.bandLo,
        bandHi: lm.bandHi,
        theo: THEO[lm.level],
        p: ENHANCE_P[lm.level] ?? null,
        cost: ENHANCE_COST[lm.level] ?? null,
      })),
    };
  });

  const tickersView = () => {
    const now = clock.now();
    return {
      at: now,
      index: game.ex.index,
      indexChange: game.ex.indexChange(now),
      tickers: game.ex.levels.map((lm) => game.ex.ticker(lm.level, now)),
      phase: game.phase(now),
    };
  };
  r.get(pre + '/market/tickers', (req) => {
    const acc = me(req);
    rate('tickers:' + acc.id, 2, 4);
    return tickersView();
  });

  r.get(pre + '/market/index', (req) => {
    me(req);
    const now = clock.now();
    return { index: game.ex.index, change: game.ex.indexChange(now), history: game.ex.indexHistory.slice(-600) };
  });

  r.get(pre + '/market/rumors', (req) => {
    me(req);
    const now = clock.now();
    return { active: game.activeRumors(now), past: game.rumors.filter((x) => x.endsAt <= now).slice(-20) };
  });

  r.get(pre + '/market/:level/orderbook', (req) => {
    const acc = me(req);
    const l = lv(req.params.level);
    const depth = Math.min(10, Math.max(1, Number(req.query.get('depth') ?? 10)));
    const book = game.ex.levels[l].book;
    const mine = new Set<number>();
    for (const o of game.ex.openOrdersOf(acc.id)) if (o.level === l && o.status === 'open') mine.add(o.price);
    return { level: l, bids: book.depth('buy', depth), asks: book.depth('sell', depth), mine: [...mine] };
  });

  r.get(pre + '/market/:level/trades', (req) => {
    me(req);
    const l = lv(req.params.level);
    const limit = Math.min(100, Math.max(1, Number(req.query.get('limit') ?? 30)));
    const t = game.ex.levels[l].trades;
    return { trades: t.slice(-limit).reverse().map((x) => ({ id: x.id, price: x.price, qty: x.qty, at: x.at, side: x.taker })) };
  });

  r.get(pre + '/market/:level/candles', (req) => {
    me(req);
    const l = lv(req.params.level);
    const iv = (req.query.get('interval') ?? '1m') as Interval;
    if (!(iv in INTERVALS)) throw new GameError('BAD_INTERVAL', '봉 간격이 올바르지 않아요');
    const from = Number(req.query.get('from') ?? 0);
    const to = Number(req.query.get('to') ?? Infinity);
    const c = game.ex.levels[l].candles[iv].filter((x) => x.t >= from && x.t <= to);
    return { level: l, interval: iv, candles: c.slice(-1500) };
  });

  // ───────────── 주문 ─────────────
  r.post(pre + '/orders/quote', (req) => {
    const acc = me(req);
    rate('quote:' + acc.id, 5, 10);
    const b = only(req.body, ['level', 'side', 'qty']);
    const level = Number(b.level);
    if (!Number.isInteger(level) || level < 0 || level >= LEVELS) throw new GameError('BAD_LEVEL', '단계가 올바르지 않아요');
    if (b.side !== 'buy' && b.side !== 'sell') throw new GameError('BAD_SIDE', '매수/매도를 골라 주세요');
    const qty = Math.max(1, Math.min(10_000, Math.floor(Number(b.qty) || 1)));
    return game.quote(acc, level, b.side, qty);
  });

  r.post(pre + '/orders', (req) => {
    const acc = me(req);
    rate('order:' + acc.id, 10, 10);
    rate('order-min:' + acc.id, 5, 300);
    const b = only(req.body, ['level', 'side', 'type', 'qty', 'price', 'tif']);
    return idem(req, acc, () => {
      const o = game.placeOrder(acc, {
        level: Number(b.level),
        side: b.side,
        type: b.type,
        qty: Number(b.qty),
        price: b.price === undefined ? undefined : Number(b.price),
        tif: b.tif,
        clientKey: String(req.headers['idempotency-key']),
      });
      return { order: orderView(o), balance: balanceView(acc) };
    });
  });

  r.get(pre + '/orders', (req) => {
    const acc = me(req);
    const status = req.query.get('status');
    const level = req.query.get('level');
    let list = game.orderHistory.get(acc.id) ?? [];
    if (status === 'open') list = list.filter((o) => o.status === 'open' || o.status === 'pending');
    else if (status === 'done') list = list.filter((o) => o.status !== 'open' && o.status !== 'pending');
    if (level !== null && level !== '') list = list.filter((o) => o.level === Number(level));
    const cursor = Number(req.query.get('cursor') ?? 0);
    return { items: list.slice(cursor, cursor + 50).map(orderView), next: cursor + 50 < list.length ? cursor + 50 : null };
  });

  r.get(pre + '/orders/:id', (req) => {
    const acc = me(req);
    const o = (game.orderHistory.get(acc.id) ?? []).find((x) => x.id === Number(req.params.id));
    if (!o) throw new GameError('NOT_FOUND', '주문을 찾을 수 없어요', 404);
    return orderView(o);
  });

  r.del(pre + '/orders/:id', (req) => {
    const acc = me(req);
    rate('cancel:' + acc.id, 10, 10);
    return idem(req, acc, () => ({ order: orderView(game.cancelOrder(acc, Number(req.params.id))) }));
  });

  r.del(pre + '/orders', (req) => {
    const acc = me(req);
    rate('cancelall:' + acc.id, 10 / 60, 10);
    const l = req.query.get('level');
    return idem(req, acc, () => ({ cancelled: game.cancelAll(acc, l === null || l === '' ? undefined : Number(l)) }));
  });

  r.get(pre + '/fills', (req) => {
    const acc = me(req);
    const all = game.fills.get(acc.id) ?? [];
    const cursor = Number(req.query.get('cursor') ?? 0);
    return { items: all.slice(cursor, cursor + 50), next: cursor + 50 < all.length ? cursor + 50 : null };
  });

  // ───────────── 순위 ─────────────
  r.get(pre + '/rankings', (req) => {
    const acc = me(req);
    rate('rank:' + acc.id, 2, 4);
    const scope = req.query.get('scope') === 'all' ? 'all' : 'human';
    const metric = req.query.get('metric') === '1h' ? '1h' : 'total';
    let list = scope === 'all' ? game.rankAll : game.rankHuman;
    if (metric === '1h') list = [...list].sort((a, b) => b.growth1h - a.growth1h).map((e, i) => ({ ...e, rank: i + 1 }));
    const cursor = Number(req.query.get('cursor') ?? 0);
    const limit = Math.min(200, Number(req.query.get('limit') ?? 50));
    return { at: game.rankAt, scope, metric, count: list.length, items: list.slice(cursor, cursor + limit), next: cursor + limit < list.length ? cursor + limit : null, closing: game.phase() === 'closing' };
  });
  r.get(pre + '/rankings/me', (req) => {
    const acc = me(req);
    return { at: game.rankAt, rank: rankOf(acc, req.query.get('scope') === 'all' ? 'all' : 'human') };
  });
  r.get(pre + '/rankings/accounts/:id', (req) => {
    me(req);
    const a = game.accounts.get(Number(req.params.id));
    if (!a || a.kind === 'system' || a.role !== (a.kind === 'agent' ? 'agent' : 'player')) throw new GameError('NOT_FOUND', '참가자를 찾을 수 없어요', 404);
    const dist = [];
    for (let l = 0; l < LEVELS; l++) {
      const q = a.cards[l] + a.cardsRes[l];
      if (q) dist.push({ level: l, qty: q, value: q * game.ex.levels[l].valuation });
    }
    return {
      id: a.id,
      nickname: a.nickname,
      kind: a.kind,
      label: a.agentLabel,
      total: game.totalOf(a),
      gold: a.gold + a.goldRes,
      cardValue: game.cardValue(a),
      distribution: dist,
      history: a.assetHistory.slice(-72),
    };
  });

  // ───────────── 결과 ─────────────
  const requireClosed = () => {
    if (game.phase() !== 'closed') throw new GameError('PHASE_OPEN', '아직 이벤트가 끝나지 않았어요', 423);
  };
  r.get(pre + '/result/me', (req) => {
    const acc = me(req);
    requireClosed();
    const rank = rankOf(acc);
    const startTotal = START_GOLD + START_CARDS * THEO[0];
    return {
      nickname: acc.nickname,
      rank: rank?.rank ?? null,
      of: rank?.of ?? game.rankHuman.length,
      total: acc.total,
      change: acc.total / startTotal - 1,
      stats: acc.stats,
      finalPrices: game.ex.finalPrices,
      seed: game.seed,
    };
  });
  r.get(pre + '/result/top', (req) => {
    me(req);
    requireClosed();
    return { top: game.rankHuman.slice(0, 3) };
  });

  // ───────────── 공정성 ─────────────
  r.get(pre + '/fairness/seed', () => {
    const closed = game.phase() === 'closed';
    return { seedHash: game.seedHash, seed: closed ? game.seed : null };
  });
  r.get(pre + '/fairness/verify/:rollId', (req) => {
    const acc = me(req);
    requireClosed();
    const log = game.rollIndex.get(req.params.rollId);
    if (!log || log.accountId !== acc.id) throw new GameError('NOT_FOUND', '기록을 찾을 수 없어요', 404);
    return {
      rollId: log.rollId,
      message: `${log.accountId}:${log.nonce}`,
      algorithm: 'HMAC-SHA256(seed, message) → 앞 6바이트 ÷ 2^48',
      seed: game.seed,
      seedHash: game.seedHash,
      roll: log.roll,
      p: ENHANCE_P[log.from],
      result: log.result,
    };
  });

  buildAdmin(app, r);
  return r;
}

// ─────────────────────────── 관리자 API ───────────────────────────
function buildAdmin(app: App, r: Router) {
  const { game, runtime, cfg, auth, limiter } = app;
  const pre = '/admin/v1';
  const tokenOk = (tok: string) => {
    if (!cfg.adminToken) return false;
    const a = crypto.createHash('sha256').update(tok).digest();
    const b = crypto.createHash('sha256').update(cfg.adminToken).digest();
    return crypto.timingSafeEqual(a, b);
  };
  const audit: { at: number; action: string; target: unknown; ip: string; prev: string; hash: string }[] = [];
  let prevHash = '0'.repeat(64);
  const guard = (req: Req, action?: string, target?: unknown) => {
    const tok = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
    if (!cfg.adminToken) throw new GameError('ADMIN_DISABLED', '서버에 ADMIN_TOKEN이 설정되지 않아 관리자 기능이 꺼져 있어요', 403);
    if (!tokenOk(tok)) {
      // 틀린 토큰은 IP당 분당 10회까지만
      const c = limiter.check('admin-fail:' + req.ip, 10 / 60, 10);
      if (!c.ok) throw new GameError('RATE_LIMITED', '잠시 후 다시 시도해 주세요', 429, { retryAfter: c.retryAfter });
      throw new GameError('FORBIDDEN', '관리자 토큰이 맞지 않아요', 403);
    }
    if (action) {
      const at = Date.now();
      const body = JSON.stringify({ at, action, target, ip: req.ip, prev: prevHash });
      const hash = require_hash(body);
      audit.push({ at, action, target, ip: req.ip, prev: prevHash, hash });
      prevHash = hash;
    }
  };
  const acc = (id: string) => {
    const a = game.accounts.get(Number(id));
    if (!a || a.kind === 'system') throw new GameError('NOT_FOUND', '계정을 찾을 수 없어요', 404);
    return a;
  };

  r.get(pre + '/dashboard', (req) => {
    guard(req);
    const now = clock.now();
    const humans = [...game.accounts.values()].filter((a) => a.kind === 'human');
    let aiVol = 0;
    let allVol = 0;
    for (const lm of game.ex.levels)
      for (const t of lm.trades) {
        allVol += t.qty;
        const b = game.accounts.get(t.buyAcc)!;
        const s = game.accounts.get(t.sellAcc)!;
        aiVol += ((b.kind === 'agent' ? 1 : 0) + (s.kind === 'agent' ? 1 : 0)) * t.qty * 0.5;
      }
    return {
      event: game.eventInfo(),
      players: humans.length,
      online: humans.filter((a) => now - a.lastSeen < 90_000).length,
      moneySupply: game.moneySupply(),
      supply: game.ex.supply,
      index: game.ex.index,
      aiShare: allVol ? aiVol / allVol : 0,
      fees: game.feesCollected,
      agents: runtime.stats(),
      alerts: game.alerts.filter((a) => a.status === 'open').length,
      rumors: game.activeRumors(now),
      broadcasts: game.broadcasts.slice(0, 10),
      integrity: game.checkIntegrity().slice(0, 20),
      spreads: game.ex.levels.map((lm) => {
        const b = lm.book.bestBid();
        const a = lm.book.bestAsk();
        return { level: lm.level, bid: b, ask: a, spreadPct: b && a ? (a - b) / b : null, last: lm.last, valuation: lm.valuation };
      }),
    };
  });
  r.get(pre + '/accounts', (req) => {
    guard(req);
    const q = (req.query.get('q') ?? '').toLowerCase();
    return {
      items: [...game.accounts.values()]
        .filter((a) => a.kind === 'human' && a.nickname.toLowerCase().includes(q))
        .slice(0, 100)
        .map((a) => ({ id: a.id, nickname: a.nickname, status: a.status, total: game.totalOf(a), gold: a.gold })),
    };
  });
  r.get(pre + '/accounts/:id', (req) => {
    guard(req);
    const a = acc(req.params.id);
    const { pinHash, pinSalt, ...safe } = a;
    return { ...safe, total: game.totalOf(a), openOrders: [...game.ex.openOrdersOf(a.id)].map(orderView) };
  });
  r.post(pre + '/accounts/:id/suspend', (req) => {
    const a = acc(req.params.id);
    guard(req, 'suspend', a.id);
    a.status = 'suspended';
    game.cancelAll(a, undefined, 'ADMIN');
    auth.revokeAccount(a.id);
    game.emit('kick', a.id);
    return { ok: true };
  });
  r.post(pre + '/accounts/:id/unsuspend', (req) => {
    const a = acc(req.params.id);
    guard(req, 'unsuspend', a.id);
    a.status = 'active';
    return { ok: true };
  });
  r.post(pre + '/accounts/:id/reset-pin', (req) => {
    const a = acc(req.params.id);
    guard(req, 'reset-pin', a.id);
    const pin = String(req.body?.pin ?? '');
    const err = Auth.validPin(pin);
    if (err) throw new GameError('BAD_PIN_FORMAT', err);
    const { hash, salt } = Auth.hashPin(pin);
    a.pinHash = hash;
    a.pinSalt = salt;
    a.pinFails = 0;
    a.lockUntil = 0;
    return { ok: true };
  });
  r.post(pre + '/accounts/:id/rename', (req) => {
    const a = acc(req.params.id);
    guard(req, 'rename', a.id);
    const n = String(req.body?.nickname ?? '');
    const err = validNickname(n);
    if (err) throw new GameError('BAD_NICKNAME', err);
    if (game.byNick.has(n.toLowerCase())) throw new GameError('EXISTS', '이미 있는 닉네임이에요');
    game.byNick.delete(a.nickname.toLowerCase());
    a.nickname = n;
    game.byNick.set(n.toLowerCase(), a);
    return { ok: true };
  });
  r.get(pre + '/surveillance/alerts', (req) => {
    guard(req);
    return { items: game.alerts.slice(-200).reverse() };
  });
  r.patch(pre + '/surveillance/alerts/:id', (req) => {
    guard(req, 'alert', req.params.id);
    const a = game.alerts.find((x) => x.id === Number(req.params.id));
    if (!a) throw new GameError('NOT_FOUND', '경보를 찾을 수 없어요', 404);
    a.status = String(req.body?.status ?? 'closed');
    return a;
  });
  r.post(pre + '/broadcasts', (req) => {
    guard(req, 'broadcast', req.body);
    const text = String(req.body?.text ?? '').slice(0, 80);
    if (!text) throw new GameError('BAD_REQUEST', '내용이 비었어요');
    game.feed({ kind: 'notice', text });
    return { ok: true };
  });
  r.post(pre + '/rumors', (req) => {
    guard(req, 'rumor', req.body);
    return game.startRumor(req.body?.kind, req.body?.level);
  });
  r.del(pre + '/rumors/:id', (req) => {
    guard(req, 'rumor-cancel', req.params.id);
    const rm = game.rumors.find((x) => x.id === Number(req.params.id));
    if (rm) rm.endsAt = clock.now();
    return { ok: true };
  });
  r.post(pre + '/market/halt', (req) => {
    guard(req, 'halt', req.body);
    const level = req.body?.level;
    if (level === undefined || level === 'all') {
      game.ex.haltAll = true;
      game.haltStartedAt = clock.now();
    } else game.ex.halted.add(Number(level));
    game.feed({ kind: 'halt', text: '시장 점검 중이에요. 잠시만 기다려 주세요' });
    return { ok: true };
  });
  r.post(pre + '/market/resume', (req) => {
    guard(req, 'resume', req.body);
    const level = req.body?.level;
    const levels: number[] = [];
    if (level === undefined || level === 'all') {
      if (game.ex.haltAll && game.haltStartedAt) {
        const d = clock.now() - game.haltStartedAt;
        // 10분 넘게 멈추면 멈춘 시간만큼 종료 연장 (최대 30분)
        if (d > 10 * 60_000) {
          const ext = Math.min(d, 30 * 60_000 - game.extendedMs);
          if (ext > 0) {
            game.endsAt += ext;
            game.extendedMs += ext;
          }
        }
      }
      game.ex.haltAll = false;
      game.haltStartedAt = 0;
      levels.push(...game.ex.levels.map((l) => l.level));
      game.ex.halted.clear();
    } else {
      game.ex.halted.delete(Number(level));
      levels.push(Number(level));
    }
    for (const l of levels) game.ex.uncross(l);
    game.feed({ kind: 'halt_end', text: '시장 점검이 끝났어요' });
    return { ok: true, endsAt: game.endsAt };
  });
  // 변동성 완화(VI) 켜기·끄기와 기준 바꾸기. 보내지 않은 값은 그대로 둔다
  r.post(pre + '/market/vi', (req) => {
    guard(req, 'vi', req.body);
    const b = req.body ?? {};
    const p: Partial<ViSettings> = {};
    if (b.on !== undefined) p.on = b.on === true;
    if (b.movePct !== undefined) p.move = Number(b.movePct) / 100;
    if (b.windowSec !== undefined) p.windowMs = Number(b.windowSec) * 1000;
    if (b.durationSec !== undefined) p.durationMs = Number(b.durationSec) * 1000;
    const was = game.ex.vi.on;
    try {
      game.ex.setVi(p);
    } catch (e) {
      throw new GameError('BAD_REQUEST', (e as Error).message);
    }
    if (was && !game.ex.vi.on) game.feed({ kind: 'notice', text: '이제 가격이 급하게 움직여도 거래가 멈추지 않아요' });
    else if (!was && game.ex.vi.on) game.feed({ kind: 'notice', text: '가격이 급하게 움직이면 다시 잠깐 쉬어 가요' });
    return { ok: true, vi: game.ex.vi };
  });
  r.post(pre + '/dealer/pause', (req) => {
    guard(req, 'dealer-pause');
    game.dealerPaused = true;
    game.feed({ kind: 'notice', text: '중고 매입상이 잠시 쉬어요' });
    return { ok: true };
  });
  r.post(pre + '/dealer/resume', (req) => {
    guard(req, 'dealer-resume');
    game.dealerPaused = false;
    return { ok: true };
  });
  r.get(pre + '/agents/params', (req) => {
    guard(req);
    return runtime.stats();
  });
  r.patch(pre + '/agents/params', (req) => {
    guard(req, 'agent-params', req.body);
    const b = req.body ?? {};
    if (b.activity !== undefined) runtime.activityKnob = Math.min(1.5, Math.max(0.5, Number(b.activity)));
    if (b.assembleRate !== undefined) runtime.assembleRate = Math.min(1, Math.max(0.3, Number(b.assembleRate)));
    if (b.spread !== undefined) runtime.spreadKnob = Math.min(1, Math.max(-1, Math.round(Number(b.spread))));
    return runtime.stats().knobs;
  });
  r.post(pre + '/agents/stop', (req) => {
    guard(req, 'agent-stop', req.body);
    const b = req.body ?? {};
    const cancelWhere = (f: (id: number) => boolean, level?: number) => {
      for (const ag of runtime.agents) if (f(ag.id)) game.cancelAll(ag.acc, level, 'ADMIN');
    };
    if (b.archetype) {
      runtime.stoppedArch.add(b.archetype as ArchId);
      cancelWhere((id) => runtime.agents.find((a) => a.id === id)?.arch === b.archetype);
    } else if (b.level !== undefined) {
      runtime.stoppedLevels.add(Number(b.level));
      cancelWhere(() => true, Number(b.level));
      game.feed({ kind: 'halt', text: `+${b.level} 카드 시장 점검 중이에요` });
    } else {
      runtime.stoppedAll = true;
      cancelWhere(() => true);
      game.feed({ kind: 'halt', text: '시장 점검 중이에요' });
    }
    return runtime.stats().stopped;
  });
  r.post(pre + '/agents/start', (req) => {
    guard(req, 'agent-start', req.body);
    runtime.stoppedAll = false;
    runtime.stoppedArch.clear();
    runtime.stoppedLevels.clear();
    return runtime.stats().stopped;
  });
  r.get(pre + '/audit-logs', (req) => {
    guard(req);
    return { items: audit.slice(-500).reverse() };
  });
  r.post(pre + '/event/phase', (req) => {
    guard(req, 'phase', req.body);
    const b = req.body ?? {};
    if (b.extendMinutes) {
      const ext = Math.min(Number(b.extendMinutes) * 60_000, 30 * 60_000 - game.extendedMs);
      if (ext > 0) {
        game.endsAt += ext;
        game.extendedMs += ext;
      }
    }
    return game.eventInfo();
  });
  // 일정 조정: 개장 시각(개장 전) / 마감 시각(마감 경매 전). 시각은 ms 타임스탬프
  r.post(pre + '/event/schedule', (req) => {
    guard(req, 'schedule', req.body);
    const b = req.body ?? {};
    const num = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(v));
    const ch = game.reschedule({ openAt: num(b.openAt), endsAt: num(b.endsAt), keepLength: b.keepLength !== false });
    const hm = (t: number) => new Date(t).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
    if (ch.open) game.feed({ kind: 'notice', text: game.t0 <= clock.now() + 1000 ? '지금 개장해요!' : `개장 시각이 ${hm(game.t0)}로 바뀌었어요` });
    if (ch.end) game.feed({ kind: 'notice', text: `마감 시각이 ${hm(game.endsAt)}로 바뀌었어요` });
    // 열려 있는 화면들이 새 시각을 바로 받도록 (스냅샷도 이때 저장된다)
    if (ch.open || ch.end) game.emit('phase', game.phase());
    return game.eventInfo();
  });
  r.get(pre + '/integrity', (req) => {
    guard(req);
    return { problems: game.checkIntegrity() };
  });
  r.get(pre + '/archetypes', (req) => {
    guard(req);
    return ARCH_BY_ID;
  });
}

import crypto from 'node:crypto';
function require_hash(s: string) {
  return crypto.createHash('sha256').update(s).digest('hex');
}
