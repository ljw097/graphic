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
import { AdminStore } from '../admin.ts';
import { ITEM_IDS, publicItemRules, thermalUse, appliedP, type ItemId } from '../rules.ts';
import { boxRoll, boxItem } from '../game.ts';

export interface App {
  game: Game;
  runtime: AgentRuntime;
  auth: Auth;
  cfg: Config;
  limiter: RateLimiter;
  /** 운영자 계정·감사 로그 (없으면 메모리에만 두는 저장소를 만든다) */
  admin?: AdminStore;
  /** 스냅샷 저장 (운영자 화면의 '지금 저장') */
  save?: () => void;
  /** 웹소켓 연결 수 (서버 상태) */
  wsCount?: () => number;
}

export function suspendedError(acc: Account) {
  return new GameError('SUSPENDED', '이용이 정지된 계정이에요', 403, { reason: acc.suspendReason ?? '', at: acc.suspendedAt ?? 0 });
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
    // 정지된 계정은 토큰이 아직 유효해도 바로 막는다 (종료 뒤 결과 보기는 허용)
    if (acc.status === 'suspended' && game.phase() !== 'closed') throw suspendedError(acc);
    acc.lastSeen = Date.now();
    noteClient(acc, req);
    return acc;
  };
  const noteClient = (acc: Account, req: Req) => {
    const ip = req.ip;
    if (ip && acc.ips?.[0] !== ip) {
      acc.ips = [ip, ...(acc.ips ?? []).filter((x) => x !== ip)].slice(0, 5);
    }
    const ua = String(req.headers['user-agent'] ?? '');
    if (ua) {
      const d = crypto.createHash('sha256').update(ua).digest('hex').slice(0, 8);
      if (acc.devices?.[0] !== d) acc.devices = [d, ...(acc.devices ?? []).filter((x) => x !== d)].slice(0, 5);
    }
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
    items: { ...acc.items },
    power: { ...game.powerOf(acc), max: 10 },
    test: acc.test ? { gold: acc.test.gold, sure: acc.test.sure, power: acc.test.power, items: acc.test.items } : null,
  });
  /** 총자산을 같은 기준(평가가)으로 나눈 세 값. 합 = total */
  const breakdown = (acc: Account) => {
    let cards = 0;
    let resCards = 0;
    for (let l = 0; l < LEVELS; l++) {
      const v = game.ex.levels[l].valuation;
      cards += acc.cards[l] * v;
      resCards += acc.cardsRes[l] * v;
    }
    const total = game.totalOf(acc);
    const gold = acc.gold;
    const reserved = Math.round(acc.goldRes + resCards);
    return { gold, cards: total - gold - reserved, reserved };
  };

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

  /** 홈 상황 카드를 누르면 갈 곳 (R8) */
  const situationLink = (acc: Account) => {
    const info = game.eventInfo();
    const now = clock.now();
    if (info.phase === 'closing' || (info.phase === 'open' && info.closingAt - now < 10 * 60_000)) return '/market/orders';
    const lastFill = game.fills.get(acc.id)?.[0];
    if (lastFill && now - lastFill.at < 30_000) return `/market/${lastFill.level}`;
    if (info.phase === 'open' && powerNow(acc, now).power >= 10) return '/workshop';
    const top = game.topLevel(acc);
    if (top >= 1) return `/workshop?level=${top}`;
    if (game.ex.openOrdersOf(acc.id).size) return '/market/orders';
    return '/workshop';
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
      if (existing.status === 'suspended' && phase !== 'closed') throw suspendedError(existing);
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
    if (!fam) {
      // 정지로 폐기된 토큰이면 이유를 알려 준다
      const sid = auth.tombstoneOf(tok);
      const sacc = sid ? game.accounts.get(sid) : undefined;
      if (sacc && sacc.status === 'suspended') throw suspendedError(sacc);
      throw new GameError('UNAUTHORIZED', '다시 입장해 주세요', 401);
    }
    // 세션(리프레시 계열)당 분당 10회
    rate('refresh:' + fam.id, 10 / 60, 10);
    const { token, family } = auth.rotate(tok);
    const acc = game.accounts.get(family.accountId);
    if (!acc) throw new GameError('UNAUTHORIZED', '다시 입장해 주세요', 401);
    if (acc.status === 'suspended' && game.phase() !== 'closed') throw suspendedError(acc);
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
  r.get(pre + '/event/rules', () => ({ ...publicRules(), items: publicItemRules(game.itemDefs), vi: { ...game.ex.vi }, entryCodeLength: 7 }));

  // ───────────── 내 정보 ─────────────
  r.get(pre + '/me', (req) => {
    const acc = me(req);
    return { id: acc.id, nickname: acc.nickname, role: acc.role, status: acc.status, createdAt: acc.createdAt, suspendReason: acc.suspendReason, suspendedAt: acc.suspendedAt, test: acc.test ? { gold: acc.test.gold, sure: acc.test.sure, power: acc.test.power, items: acc.test.items } : null };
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
      breakdown: breakdown(acc),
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
      situationLink: situationLink(acc),
      itemsView: game.itemsView(acc),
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
    const b = only(req.body, ['level', 'items']);
    const it = b.items && typeof b.items === 'object' ? b.items : {};
    return idem(req, acc, () => {
      const log = game.enhance(acc, Number(b.level), { thermal: it.thermal === true, cooler: it.cooler === true });
      return {
        ...log,
        newLevel: log.to,
        itemsUsed: log.items,
        balance: balanceView(acc),
      };
    });
  });

  r.get(pre + '/workshop/enhance/:rollId', (req) => {
    const acc = me(req);
    const log = game.rollIndex.get(req.params.rollId);
    if (!log || log.accountId !== acc.id) throw new GameError('NOT_FOUND', '기록을 찾을 수 없어요', 404);
    return { ...log, newLevel: log.to };
  });

  // ───────────── 아이템 ─────────────
  const itemId = (v: unknown): ItemId => {
    if (!ITEM_IDS.includes(v as ItemId)) throw new GameError('BAD_ITEM', '아이템이 올바르지 않아요');
    return v as ItemId;
  };
  r.get(pre + '/items', (req) => {
    const acc = me(req);
    return { rules: publicItemRules(game.itemDefs), ...game.itemsView(acc), phase: game.phase() };
  });
  r.post(pre + '/items/buy', (req) => {
    const acc = me(req);
    rate('itembuy:' + acc.id, 2, 2);
    const b = only(req.body, ['item', 'qty']);
    return idem(req, acc, () => ({ ...game.buyItem(acc, itemId(b.item), Number(b.qty ?? 1)), balance: balanceView(acc) }));
  });
  r.post(pre + '/items/craft', (req) => {
    const acc = me(req);
    rate('itemcraft:' + acc.id, 2, 2);
    const b = only(req.body, ['item', 'qty']);
    return idem(req, acc, () => ({ ...game.craftItem(acc, itemId(b.item), Number(b.qty ?? 1)), balance: balanceView(acc) }));
  });
  r.post(pre + '/bonus/open', (req) => {
    const acc = me(req);
    rate('box:' + acc.id, 1, 2);
    return { box: game.openBox(acc), balance: balanceView(acc) };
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
    const iv = Number(req.query.get('interval') ?? 0);
    const base = { index: game.ex.index, change: game.ex.indexChange(now), history: game.ex.indexHistory.slice(-600) };
    if (!iv) return base;
    // 지수 봉(시·고·저·종): 기록된 지수 점을 interval초 단위로 묶는다
    if (![10, 60, 300, 900].includes(iv)) throw new GameError('BAD_INTERVAL', '봉 간격이 올바르지 않아요');
    const ms = iv * 1000;
    const candles: { t: number; o: number; h: number; l: number; c: number; v: number }[] = [];
    for (const p of game.ex.indexHistory) {
      const t = Math.floor(p.t / ms) * ms;
      const last = candles[candles.length - 1];
      if (last && last.t === t) {
        last.h = Math.max(last.h, p.v);
        last.l = Math.min(last.l, p.v);
        last.c = p.v;
      } else candles.push({ t, o: last ? last.c : p.v, h: Math.max(p.v, last ? last.c : p.v), l: Math.min(p.v, last ? last.c : p.v), c: p.v, v: 0 });
    }
    return { ...base, interval: iv, candles: candles.slice(-300) };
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
    const thermal = (log.items?.thermal ?? 0) > 0;
    return {
      rollId: log.rollId,
      message: `${log.accountId}:${log.nonce}`,
      algorithm: 'HMAC-SHA256(seed, message) → 앞 6바이트 ÷ 2^48',
      seed: game.seed,
      seedHash: game.seedHash,
      roll: log.roll,
      p: ENHANCE_P[log.from],
      thermal,
      thermalBonus: thermal ? log.pApplied - ENHANCE_P[log.from] : 0,
      pApplied: log.pApplied ?? appliedP(log.from, thermal),
      cooler: (log.items?.cooler ?? 0) > 0,
      result: log.result,
    };
  });

  buildAdmin(app, r);
  return r;
}

// ─────────────────────────── 관리자 API ───────────────────────────
// 운영자는 개인 계정으로 들어오고, 역할(관찰자 < 현장 스태프 < 운영자 < 책임자)에 따라 쓸 수 있는 API가 다르다.
// 공용 ADMIN_TOKEN은 운영자 계정이 없을 때만 전체 권한(첫 계정 만들기용), 계정이 생긴 뒤에는 보기만 된다.
import crypto from 'node:crypto';
import { roleRank, ROLE_NAMES, OP_ROLES, type OpRole, type Operator } from '../admin.ts';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

interface Actor {
  name: string;
  role: OpRole;
  op: Operator | null;
}

function buildAdmin(app: App, r: Router) {
  const { game, runtime, cfg, auth, limiter } = app;
  const store = (app.admin ??= new AdminStore(null));
  const pre = '/admin/v1';
  const tokenOk = (tok: string) => {
    if (!cfg.adminToken || !tok) return false;
    const a = crypto.createHash('sha256').update(tok).digest();
    const b = crypto.createHash('sha256').update(cfg.adminToken).digest();
    return crypto.timingSafeEqual(a, b);
  };
  const fail = (req: Req) => {
    const c = limiter.check('admin-fail:' + req.ip, 10 / 60, 10);
    if (!c.ok) throw new GameError('RATE_LIMITED', '잠시 후 다시 시도해 주세요', 429, { retryAfter: c.retryAfter });
  };
  /** 요청한 사람과 역할. 역할이 모자라면 403 */
  const who = (req: Req, min: OpRole): Actor => {
    const tok = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
    if (tokenOk(tok)) {
      if (!store.operators.length) return { name: 'ADMIN_TOKEN', role: 'chief', op: null };
      // 계정이 생긴 뒤의 공용 토큰은 서버 점검용으로 보기만
      if (req.method === 'GET' && roleRank(min) <= roleRank('observer')) return { name: 'ADMIN_TOKEN', role: 'observer', op: null };
      throw new GameError('FORBIDDEN', '운영자 계정으로 로그인해 주세요', 403);
    }
    if (!cfg.adminToken && !store.operators.length)
      throw new GameError('ADMIN_DISABLED', '서버에 ADMIN_TOKEN이 설정되지 않아 관리자 기능이 꺼져 있어요', 403);
    const sess = tok ? store.session(tok) : null;
    if (!sess) {
      fail(req);
      throw new GameError('FORBIDDEN', '다시 로그인해 주세요', 403);
    }
    if (roleRank(sess.op.role) < roleRank(min))
      throw new GameError('ROLE_REQUIRED', `${ROLE_NAMES[min]} 이상만 할 수 있어요`, 403, { need: min });
    return { name: sess.op.name, role: sess.op.role, op: sess.op };
  };
  const audit = (req: Req, a: Actor, action: string, target: unknown, extra: { reason?: string; before?: unknown; after?: unknown } = {}) =>
    store.log({ operator: a.name, role: ROLE_NAMES[a.role], action, target, ip: req.ip, ...extra });
  const reasonOf = (b: any, required = true, max = 80) => {
    const t = String(b?.reason ?? '').trim().slice(0, max);
    if (required && !t) throw new GameError('REASON_REQUIRED', '사유를 적어 주세요');
    return t;
  };
  const acc = (id: string | number) => {
    const a = game.accounts.get(Number(id));
    if (!a || a.kind === 'system') throw new GameError('NOT_FOUND', '계정을 찾을 수 없어요', 404);
    return a;
  };
  const sanctions = game.sanctions;
  const sanction = (a: Account, action: string, reason: string, by: string, extra: Record<string, unknown> = {}) => {
    sanctions.unshift({ at: Date.now(), accountId: a.id, nickname: a.nickname, action, reason, by, ...extra });
    if (sanctions.length > 2000) sanctions.length = 2000;
  };

  // ───────────── 로그인 ─────────────
  r.post(pre + '/auth/login', (req) => {
    const c = limiter.check('admin-login:' + req.ip, 10 / 60, 10);
    if (!c.ok) throw new GameError('RATE_LIMITED', '잠시 후 다시 시도해 주세요', 429, { retryAfter: c.retryAfter });
    const b = req.body ?? {};
    const { token, op, expiresAt } = store.login(String(b.username ?? ''), String(b.password ?? ''), req.ip);
    store.log({ operator: op.name, role: ROLE_NAMES[op.role], action: 'login', target: op.username, ip: req.ip });
    return { token, expiresAt, operator: store.view(op) };
  });
  r.post(pre + '/auth/unlock', (req) => {
    const c = limiter.check('admin-login:' + req.ip, 10 / 60, 10);
    if (!c.ok) throw new GameError('RATE_LIMITED', '잠시 후 다시 시도해 주세요', 429, { retryAfter: c.retryAfter });
    const tok = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
    const op = store.unlock(tok, String(req.body?.password ?? ''));
    return { operator: store.view(op) };
  });
  r.post(pre + '/auth/logout', (req) => {
    const tok = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
    if (tok) store.logout(tok);
    return { ok: true };
  });
  r.get(pre + '/auth/me', (req) => {
    const a = who(req, 'observer');
    return {
      name: a.name,
      role: a.role,
      roleName: ROLE_NAMES[a.role],
      operator: a.op ? store.view(a.op) : null,
      bootstrap: !store.operators.length,
      roles: OP_ROLES.map((r) => ({ id: r, name: ROLE_NAMES[r] })),
    };
  });

  // ───────────── 운영자 계정 (책임자) ─────────────
  r.get(pre + '/operators', (req) => {
    who(req, 'chief');
    return {
      items: store.operators.map((o) => store.view(o)),
      config: {
        entryCode: '(가림)',
        adminToken: cfg.adminToken ? '(설정됨, 가림)' : '(없음)',
        maxPlayers: cfg.maxPlayers,
        agentCount: cfg.agentCount,
        snapshotSec: cfg.snapshotSec,
        hourMs: cfg.hourMs,
        closingMin: cfg.closingMs / 60_000,
        trustProxy: cfg.trustProxy,
        insecureCookies: cfg.insecureCookies,
        dataDir: cfg.dataDir,
      },
    };
  });
  r.post(pre + '/operators', (req) => {
    const a = who(req, 'chief');
    const b = req.body ?? {};
    // 첫 계정은 반드시 책임자
    const role = (store.operators.length ? b.role : 'chief') as OpRole;
    const op = store.createOperator({ username: b.username, name: b.name, role, password: b.password });
    audit(req, a, 'operator-create', op.username, { after: { role: op.role } });
    return store.view(op);
  });
  r.patch(pre + '/operators/:id', (req) => {
    const a = who(req, 'chief');
    const op = store.byId(Number(req.params.id));
    if (!op) throw new GameError('NOT_FOUND', '운영자를 찾을 수 없어요', 404);
    const b = req.body ?? {};
    const before = { role: op.role, locked: op.locked };
    if (b.role !== undefined) {
      if (!OP_ROLES.includes(b.role)) throw new GameError('BAD_ROLE', '역할이 올바르지 않아요');
      if (op.role === 'chief' && b.role !== 'chief' && store.operators.filter((o) => o.role === 'chief' && !o.locked).length <= 1)
        throw new GameError('LAST_CHIEF', '마지막 책임자의 역할은 바꿀 수 없어요', 409);
      op.role = b.role;
    }
    if (b.locked !== undefined) {
      if (a.op?.id === op.id) throw new GameError('SELF', '자기 계정은 잠글 수 없어요', 409);
      op.locked = b.locked === true;
      if (op.locked) store.revokeOperator(op.id);
    }
    if (b.password !== undefined) store.setPassword(op, String(b.password));
    if (b.name !== undefined) op.name = String(b.name).trim().slice(0, 20) || op.name;
    audit(req, a, 'operator-update', op.username, { before, after: { role: op.role, locked: op.locked, password: b.password !== undefined ? '재설정' : undefined } });
    return store.view(op);
  });

  // ───────────── 대시보드 ─────────────
  const aiShare = () => {
    let aiVol = 0;
    let allVol = 0;
    for (const lm of game.ex.levels)
      for (const t of lm.trades) {
        allVol += t.qty;
        const b = game.accounts.get(t.buyAcc)!;
        const s = game.accounts.get(t.sellAcc)!;
        aiVol += ((b.kind === 'agent' ? 1 : 0) + (s.kind === 'agent' ? 1 : 0)) * t.qty * 0.5;
      }
    return allVol ? aiVol / allVol : 0;
  };
  const trend: { t: number; money: number; fees: number; shop: number; online: number; aiShare: number }[] = (game.dashTrend ??= []);
  r.get(pre + '/dashboard', (req) => {
    who(req, 'observer');
    const now = clock.now();
    const humans = [...game.accounts.values()].filter((a) => a.kind === 'human');
    const online = humans.filter((a) => now - a.lastSeen < 90_000).length;
    const share = aiShare();
    const money = game.moneySupply();
    // 시간별 추이: 1분에 한 점
    const last = trend[trend.length - 1];
    if (!last || now - last.t >= 60_000) {
      trend.push({ t: now, money, fees: game.feesCollected, shop: game.itemStats.shopGold, online, aiShare: share });
      if (trend.length > 480) trend.shift();
    }
    const integrity = game.checkIntegrity().slice(0, 20);
    return {
      event: game.eventInfo(),
      players: humans.length,
      online,
      moneySupply: money,
      supply: game.ex.supply,
      index: game.ex.index,
      indexChange: game.ex.indexChange(now),
      aiShare: share,
      fees: game.feesCollected,
      shopGold: game.itemStats.shopGold,
      agents: runtime.stats(),
      alerts: game.alerts.filter((a) => a.status === 'open').length,
      rumors: game.activeRumors(now),
      broadcasts: game.broadcasts.slice(0, 20),
      integrity,
      trend,
      sentiment: runtime.sentiment,
      settlement: game.settlement,
      itemsPaused: game.itemsPaused,
      spreads: game.ex.levels.map((lm) => {
        const b = lm.book.bestBid();
        const a = lm.book.bestAsk();
        return { level: lm.level, bid: b, ask: a, spreadPct: b && a ? (a - b) / b : null, last: lm.last, valuation: lm.valuation };
      }),
    };
  });

  // ───────────── 송출 화면 ─────────────
  r.get(pre + '/broadcast-screen', (req) => {
    who(req, 'observer');
    const now = clock.now();
    const top = game.rankHuman.slice(0, 10).map((e) => {
      const a = game.accounts.get(e.id)!;
      const h = a.assetHistory;
      let base = h[0]?.total ?? a.total;
      for (const x of h) {
        if (x.at <= now - game.cfg.hourMs) base = x.total;
        else break;
      }
      return {
        rank: e.rank,
        id: e.id,
        nickname: e.nickname,
        total: e.total,
        delta1h: e.total - base,
        avgSell: a.stats.sellQty ? a.stats.sellLevelSum / a.stats.sellQty : null,
        change: e.change,
      };
    });
    const top5 = top.slice(0, 5).map((x) => x.id);
    const s = game.series;
    const lines = top5.map((id) => ({ id, nickname: game.accounts.get(id)!.nickname, points: (s.byAcc[id] ?? []).slice(-s.t.length) }));
    const avg = s.t.map((_, i) => {
      let sum = 0;
      let n = 0;
      for (const k in s.byAcc) {
        const v = s.byAcc[k][i];
        if (v !== undefined) {
          sum += v;
          n++;
        }
      }
      return n ? Math.round(sum / n) : 0;
    });
    const sellAll = game.sellByLevel;
    const qty = sellAll.reduce((a, b) => a + b, 0);
    const avgAll = qty ? sellAll.reduce((a, q, l) => a + q * l, 0) / qty : null;
    let q30 = 0;
    let s30 = 0;
    for (const b of game.sellBuckets) {
      if (b.t < now - 30 * 60_000) continue;
      b.byLevel.forEach((q, l) => {
        q30 += q;
        s30 += q * l;
      });
    }
    const humanTotal = game.rankHuman.reduce((a, e) => a + e.total, 0);
    return {
      top,
      history: { t: s.t, lines, avg },
      sell: { avg: avgAll, avg30m: q30 ? s30 / q30 : null, byLevel: sellAll },
      humanTotal,
      players: game.rankHuman.length,
      index: game.ex.index,
      indexChange: game.ex.indexChange(now),
      endsAt: game.endsAt,
      phase: game.phase(now),
      now,
      feed: game.broadcasts.slice(0, 10),
    };
  });

  // ───────────── 참가자 ─────────────
  r.get(pre + '/accounts', (req) => {
    who(req, 'staff');
    const q = (req.query.get('q') ?? '').toLowerCase().trim();
    const kind = req.query.get('kind') ?? 'human';
    const status = req.query.get('status') ?? '';
    const alertsOnly = req.query.get('alerts') === '1';
    const sort = req.query.get('sort') ?? 'total';
    const alerted = new Set<number>();
    for (const al of game.alerts) if (al.status === 'open') for (const id of al.accounts) alerted.add(id);
    const rankOf = new Map(game.rankAll.map((e) => [e.id, e.rank]));
    const rankH = new Map(game.rankHuman.map((e) => [e.id, e.rank]));
    let list = [...game.accounts.values()].filter((a) => a.kind !== 'system' && (kind === 'all' || a.kind === kind));
    if (q) list = list.filter((a) => a.nickname.toLowerCase().includes(q) || String(a.id) === q);
    if (status) list = list.filter((a) => a.status === status);
    if (alertsOnly) list = list.filter((a) => alerted.has(a.id));
    const rows = list.map((a) => ({
      id: a.id,
      nickname: a.nickname,
      kind: a.kind,
      label: a.agentLabel,
      status: a.status,
      total: game.totalOf(a),
      gold: a.gold,
      rank: (a.kind === 'human' ? rankH.get(a.id) : rankOf.get(a.id)) ?? null,
      topLevel: game.topLevel(a),
      createdAt: a.createdAt,
      lastSeen: a.lastSeen,
      alert: alerted.has(a.id),
      suspendedAt: a.suspendedAt,
      test: !!a.test,
    }));
    rows.sort((x, y) =>
      sort === 'status' ? x.status.localeCompare(y.status) || y.total - x.total : sort === 'created' ? y.createdAt - x.createdAt : sort === 'seen' ? y.lastSeen - x.lastSeen : y.total - x.total,
    );
    return { count: rows.length, items: rows.slice(0, 300) };
  });
  r.get(pre + '/accounts/:id', (req) => {
    who(req, 'staff');
    const a = acc(req.params.id);
    const { pinHash, pinSalt, ...safe } = a;
    const rank = game.rankHuman.find((e) => e.id === a.id)?.rank ?? null;
    return {
      ...safe,
      total: game.totalOf(a),
      rank,
      openOrders: [...game.ex.openOrdersOf(a.id)].map(orderView),
      orders: (game.orderHistory.get(a.id) ?? []).slice(0, 100).map(orderView),
      fills: (game.fills.get(a.id) ?? []).slice(0, 100),
      enhanceLogs: (game.enhanceLogs.get(a.id) ?? []).slice(0, 100),
      sessions: auth.sessionsOf(a.id),
      live: game.liveConnections(a.id),
      sanctions: sanctions.filter((x) => x.accountId === a.id).slice(0, 50),
      alerts: game.alerts.filter((x) => x.accounts.includes(a.id)).slice(-20),
    };
  });
  const doSuspend = (req: Req, a: Actor, target: Account, minutes: number, reason: string) => {
    const before = target.status;
    target.status = 'suspended';
    target.suspendedAt = clock.now();
    target.suspendReason = reason;
    target.suspendedBy = a.name;
    target.suspendUntil = minutes > 0 ? clock.now() + minutes * 60_000 : 0;
    game.cancelAll(target, undefined, 'ADMIN');
    const live = game.liveConnections(target.id);
    auth.revokeAccount(target.id, true);
    game.emit('kick', target.id, { reason, at: target.suspendedAt });
    sanction(target, minutes > 0 ? `임시 정지 ${minutes}분` : '정지', reason, a.name);
    audit(req, a, 'suspend', { id: target.id, nickname: target.nickname, minutes }, { reason, before, after: 'suspended' });
    return { ok: true, liveConnections: live, suspendedAt: target.suspendedAt, until: target.suspendUntil || null };
  };
  r.post(pre + '/accounts/:id/suspend', (req) => {
    const target = acc(req.params.id);
    const b = req.body ?? {};
    const minutes = Math.max(0, Math.floor(Number(b.minutes ?? 0)));
    // 현장 스태프는 30분 임시 정지만
    const a = who(req, minutes === 30 ? 'staff' : 'operator');
    const reason = reasonOf(b, true, 40);
    return doSuspend(req, a, target, minutes, reason);
  });
  r.post(pre + '/accounts/:id/unsuspend', (req) => {
    const a = who(req, 'operator');
    const target = acc(req.params.id);
    const reason = reasonOf(req.body, false);
    target.status = 'active';
    target.suspendUntil = 0;
    sanction(target, '정지 해제', reason, a.name);
    audit(req, a, 'unsuspend', { id: target.id, nickname: target.nickname }, { reason, before: 'suspended', after: 'active' });
    return { ok: true };
  });
  r.post(pre + '/accounts/:id/reset-pin', (req) => {
    const a = who(req, 'staff');
    const target = acc(req.params.id);
    const pin = String(req.body?.pin ?? '');
    const err = Auth.validPin(pin);
    if (err) throw new GameError('BAD_PIN_FORMAT', err);
    const { hash, salt } = Auth.hashPin(pin);
    target.pinHash = hash;
    target.pinSalt = salt;
    target.pinFails = 0;
    target.lockUntil = 0;
    const reason = reasonOf(req.body, false) || '현장 본인 확인';
    sanction(target, 'PIN 초기화', reason, a.name);
    audit(req, a, 'reset-pin', { id: target.id, nickname: target.nickname }, { reason });
    return { ok: true };
  });
  r.post(pre + '/accounts/:id/rename', (req) => {
    const a = who(req, 'staff');
    const target = acc(req.params.id);
    const n = String(req.body?.nickname ?? '').normalize('NFC').trim();
    const err = validNickname(n);
    if (err) throw new GameError('BAD_NICKNAME', err);
    if (game.byNick.has(n.toLowerCase())) throw new GameError('EXISTS', '이미 있는 닉네임이에요');
    const before = target.nickname;
    game.byNick.delete(target.nickname.toLowerCase());
    target.nickname = n;
    game.byNick.set(n.toLowerCase(), target);
    const reason = reasonOf(req.body, false);
    sanction(target, '닉네임 변경', reason, a.name, { before, after: n });
    audit(req, a, 'rename', { id: target.id }, { reason, before, after: n });
    return { ok: true };
  });
  r.post(pre + '/accounts/:id/logout', (req) => {
    const a = who(req, 'operator');
    const target = acc(req.params.id);
    const live = game.liveConnections(target.id);
    auth.revokeAccount(target.id);
    game.emit('logout', target.id);
    sanction(target, '강제 로그아웃', reasonOf(req.body, false), a.name);
    audit(req, a, 'force-logout', { id: target.id, nickname: target.nickname });
    return { ok: true, liveConnections: live };
  });
  // 테스트 계정: 무한 골드 · 강화 확률 100% · 전력 무제한 · 아이템 자동 채움 (책임자)
  r.post(pre + '/accounts/:id/test', (req) => {
    const a = who(req, 'chief');
    const target = acc(req.params.id);
    if (target.kind !== 'human') throw new GameError('BAD_REQUEST', '사람 계정만 테스트 계정으로 바꿀 수 있어요');
    const b = req.body ?? {};
    const before = target.test ? { ...target.test } : null;
    const on = b.on === true;
    const flags = on ? { gold: b.gold !== false, sure: b.sure !== false, power: b.power !== false, items: b.items !== false } : null;
    if (flags && !flags.gold && !flags.sure && !flags.power && !flags.items) throw new GameError('BAD_REQUEST', '켤 기능을 하나 이상 골라 주세요');
    const reason = reasonOf(b, false);
    game.setTest(target, flags, a.name);
    sanction(target, on ? `테스트 계정 (${[flags!.gold && '무한 골드', flags!.sure && '확률 100%', flags!.power && '전력 무제한', flags!.items && '아이템'].filter(Boolean).join(', ')})` : '테스트 계정 해제', reason, a.name);
    audit(req, a, on ? 'test-on' : 'test-off', { id: target.id, nickname: target.nickname }, { reason, before, after: target.test ?? null });
    return { ok: true, test: target.test ?? null };
  });
  r.get(pre + '/sanctions', (req) => {
    who(req, 'staff');
    return { items: sanctions.slice(0, 500) };
  });

  // ───────────── 시장 ─────────────
  r.get(pre + '/market/levels', (req) => {
    who(req, 'operator');
    const now = clock.now();
    return {
      items: game.ex.levels.map((lm) => {
        const b = lm.book.bestBid();
        const a = lm.book.bestAsk();
        const depth = (side: 'buy' | 'sell') => lm.book.depth(side, 10).reduce((s: number, x: [number, number]) => s + x[1], 0);
        const t = game.ex.ticker(lm.level, now) as any;
        return {
          level: lm.level,
          price: lm.price(),
          change: t.change ?? 0,
          bid: b,
          ask: a,
          spreadPct: b && a ? (a - b) / b : null,
          bidQty: depth('buy'),
          askQty: depth('sell'),
          valuation: lm.valuation,
          valSource: lm.valSource,
          supply: game.ex.supply[lm.level],
          viLeftMs: Math.max(0, lm.viUntil - now),
          halted: game.ex.haltAll || game.ex.halted.has(lm.level),
        };
      }),
      haltAll: game.ex.haltAll,
      dealerPaused: game.dealerPaused,
      vi: game.ex.vi,
    };
  });
  r.get(pre + '/trades', (req) => {
    who(req, 'staff');
    const ids = (req.query.get('accounts') ?? '')
      .split(',')
      .map((x: string) => Number(x.trim()))
      .filter((x) => Number.isInteger(x) && x > 0)
      .slice(0, 2);
    const level = req.query.get('level');
    const from = Number(req.query.get('from') || 0);
    const to = Number(req.query.get('to') || Infinity);
    const offOnly = req.query.get('off') === '1';
    const out = [];
    for (const lm of game.ex.levels) {
      if (level !== null && level !== '' && lm.level !== Number(level)) continue;
      for (const t of lm.trades) {
        if (t.at < from || t.at > to) continue;
        if (ids.length === 1 && t.buyAcc !== ids[0] && t.sellAcc !== ids[0]) continue;
        if (ids.length === 2 && !((t.buyAcc === ids[0] && t.sellAcc === ids[1]) || (t.buyAcc === ids[1] && t.sellAcc === ids[0]))) continue;
        const dev = lm.valuation ? t.price / lm.valuation - 1 : 0;
        if (offOnly && Math.abs(dev) < 0.2) continue;
        out.push({
          id: t.id,
          at: t.at,
          level: t.level,
          price: t.price,
          qty: t.qty,
          buyAcc: t.buyAcc,
          sellAcc: t.sellAcc,
          buyer: game.accounts.get(t.buyAcc)?.nickname,
          seller: game.accounts.get(t.sellAcc)?.nickname,
          buyOrder: t.buyOrderId,
          sellOrder: t.sellOrderId,
          deviation: dev,
        });
      }
    }
    out.sort((a, b) => b.at - a.at);
    return { count: out.length, items: out.slice(0, 500) };
  });
  r.post(pre + '/market/halt', (req) => {
    const a = who(req, 'operator');
    const level = req.body?.level;
    if (level === undefined || level === 'all') {
      game.ex.haltAll = true;
      game.haltStartedAt = clock.now();
    } else game.ex.halted.add(Number(level));
    game.feed({ kind: 'halt', text: '시장 점검 중이에요. 잠시만 기다려 주세요' });
    audit(req, a, 'halt', level ?? 'all', { reason: reasonOf(req.body, false) });
    return { ok: true };
  });
  r.post(pre + '/market/resume', (req) => {
    const a = who(req, 'operator');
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
    audit(req, a, 'resume', level ?? 'all');
    return { ok: true, endsAt: game.endsAt };
  });
  // 변동성 완화(VI) 켜기·끄기와 기준 바꾸기. 보내지 않은 값은 그대로 둔다
  r.post(pre + '/market/vi', (req) => {
    const a = who(req, 'operator');
    const b = req.body ?? {};
    const p: Partial<ViSettings> = {};
    if (b.on !== undefined) p.on = b.on === true;
    if (b.movePct !== undefined) p.move = Number(b.movePct) / 100;
    if (b.windowSec !== undefined) p.windowMs = Number(b.windowSec) * 1000;
    if (b.durationSec !== undefined) p.durationMs = Number(b.durationSec) * 1000;
    const was = { ...game.ex.vi };
    try {
      game.ex.setVi(p);
    } catch (e) {
      throw new GameError('BAD_REQUEST', (e as Error).message);
    }
    if (was.on && !game.ex.vi.on) game.feed({ kind: 'notice', text: '이제 가격이 급하게 움직여도 거래가 멈추지 않아요' });
    else if (!was.on && game.ex.vi.on) game.feed({ kind: 'notice', text: '가격이 급하게 움직이면 다시 잠깐 쉬어 가요' });
    audit(req, a, 'vi', p, { before: was, after: game.ex.vi });
    return { ok: true, vi: game.ex.vi };
  });
  r.post(pre + '/dealer/pause', (req) => {
    const a = who(req, 'operator');
    game.dealerPaused = true;
    game.feed({ kind: 'notice', text: '중고 매입상이 잠시 쉬어요' });
    audit(req, a, 'dealer-pause', null);
    return { ok: true };
  });
  r.post(pre + '/dealer/resume', (req) => {
    const a = who(req, 'operator');
    game.dealerPaused = false;
    audit(req, a, 'dealer-resume', null);
    return { ok: true };
  });
  r.get(pre + '/dealer/stats', (req) => {
    who(req, 'operator');
    let sold = 0;
    for (const x of game.accounts.values()) if (x.kind === 'human') sold += x.dealerSold;
    return { paused: game.dealerPaused, soldHumans: sold, price: 50, limit: DEALER_LIMIT };
  });

  // ───────────── 아이템 ─────────────
  r.get(pre + '/items/stats', (req) => {
    who(req, 'operator');
    const held: Record<ItemId, number> = { thermal: 0, cooler: 0, scrap: 0 };
    let maxedBuy = 0;
    for (const a of game.accounts.values()) {
      if (a.kind === 'system') continue;
      for (const id of ITEM_IDS) held[id] += a.items[id];
      if (a.kind === 'human' && a.itemBought.thermal >= game.itemDefs.thermal.buyLimit) maxedBuy++;
    }
    const boxTotal = ITEM_IDS.reduce((s, id) => s + game.itemStats.box[id], 0);
    return {
      ...game.itemStats,
      held,
      maxedBuy,
      boxTotal,
      expected: { thermal: 0.85, scrap: 0.13, cooler: 0.02 },
      paused: game.itemsPaused,
      defs: game.itemDefs,
      phase: game.phase(),
    };
  });
  r.patch(pre + '/items/:id', (req) => {
    const a = who(req, 'operator');
    const id = req.params.id;
    const b = req.body ?? {};
    const before = { paused: { ...game.itemsPaused } };
    // 멈춤·재개: 'shop' | 'craft' | 'box'
    if (id === 'shop' || id === 'craft' || id === 'box') {
      game.itemsPaused[id] = b.paused === true;
      if (id === 'shop') game.feed({ kind: 'notice', text: b.paused ? '부품 상점이 잠시 쉬어요' : '부품 상점이 다시 열렸어요' });
      audit(req, a, 'items-pause', id, { before, after: { paused: { ...game.itemsPaused } } });
      return { paused: game.itemsPaused };
    }
    if (!ITEM_IDS.includes(id as ItemId)) throw new GameError('BAD_ITEM', '아이템이 올바르지 않아요');
    const ph = game.phase();
    if (ph !== 'lobby' && ph !== 'presim') throw new GameError('LOCKED', '이벤트 중에는 가격·한도를 바꿀 수 없어요', 409);
    const def = game.itemDefs[id as ItemId];
    const prev = { ...def };
    const n = (v: unknown, lo: number, hi: number) => {
      const x = Math.floor(Number(v));
      if (!Number.isFinite(x) || x < lo || x > hi) throw new GameError('BAD_REQUEST', `${lo}~${hi} 사이로 정해 주세요`);
      return x;
    };
    if (b.price !== undefined && def.price > 0) def.price = n(b.price, 1, 100_000);
    if (b.buyLimit !== undefined && def.price > 0) def.buyLimit = n(b.buyLimit, 0, 100);
    if (b.holdLimit !== undefined && id !== 'scrap') def.holdLimit = n(b.holdLimit, 1, 100);
    audit(req, a, 'item-rule', id, { before: prev, after: { ...def } });
    return def;
  });

  // ───────────── AI ─────────────
  r.get(pre + '/agents/params', (req) => {
    who(req, 'operator');
    return runtime.stats();
  });
  r.patch(pre + '/agents/params', (req) => {
    const a = who(req, 'operator');
    const b = req.body ?? {};
    const before = runtime.stats().knobs;
    if (b.activity !== undefined) runtime.activityKnob = Math.min(1.5, Math.max(0.5, Number(b.activity)));
    if (b.assembleRate !== undefined) runtime.assembleRate = Math.min(1, Math.max(0.3, Number(b.assembleRate)));
    if (b.spread !== undefined) runtime.spreadKnob = Math.min(1, Math.max(-1, Math.round(Number(b.spread))));
    audit(req, a, 'agent-params', b, { before, after: runtime.stats().knobs });
    return runtime.stats().knobs;
  });
  r.post(pre + '/agents/stop', (req) => {
    const a = who(req, 'operator');
    const b = req.body ?? {};
    const cancelWhere = (f: (id: number) => boolean, level?: number) => {
      for (const ag of runtime.agents) if (f(ag.id)) game.cancelAll(ag.acc, level, 'ADMIN');
    };
    if (b.archetype) {
      runtime.stoppedArch.add(b.archetype as ArchId);
      cancelWhere((id) => runtime.agents.find((x) => x.id === id)?.arch === b.archetype);
    } else if (b.level !== undefined) {
      runtime.stoppedLevels.add(Number(b.level));
      cancelWhere(() => true, Number(b.level));
      game.feed({ kind: 'halt', text: `+${b.level} 카드 시장 점검 중이에요` });
    } else {
      runtime.stoppedAll = true;
      cancelWhere(() => true);
      game.feed({ kind: 'halt', text: '시장 점검 중이에요' });
    }
    audit(req, a, 'agent-stop', b);
    return runtime.stats().stopped;
  });
  r.post(pre + '/agents/start', (req) => {
    const a = who(req, 'operator');
    runtime.stoppedAll = false;
    runtime.stoppedArch.clear();
    runtime.stoppedLevels.clear();
    audit(req, a, 'agent-start', req.body ?? null);
    return runtime.stats().stopped;
  });
  r.get(pre + '/archetypes', (req) => {
    who(req, 'operator');
    return ARCH_BY_ID;
  });
  r.get(pre + '/rumors', (req) => {
    who(req, 'operator');
    const now = clock.now();
    return {
      planned: game.rumorPlan,
      active: game.activeRumors(now),
      past: game.rumors.filter((x) => x.endsAt <= now).slice(-30).reverse(),
    };
  });
  r.post(pre + '/rumors', (req) => {
    const a = who(req, 'operator');
    const rm = game.startRumor(req.body?.kind, req.body?.level);
    audit(req, a, 'rumor', req.body ?? null);
    return rm;
  });
  r.del(pre + '/rumors/:id', (req) => {
    const a = who(req, 'operator');
    const rm = game.rumors.find((x) => x.id === Number(req.params.id));
    if (rm) rm.endsAt = clock.now();
    audit(req, a, 'rumor-cancel', req.params.id);
    return { ok: true };
  });

  // ───────────── 이벤트 ─────────────
  r.post(pre + '/broadcasts', (req) => {
    const a = who(req, 'staff');
    const text = String(req.body?.text ?? '').trim().slice(0, 80);
    if (!text) throw new GameError('BAD_REQUEST', '내용이 비었어요');
    game.feed({ kind: 'notice', text });
    audit(req, a, 'broadcast', text);
    return { ok: true };
  });
  r.get(pre + '/broadcasts', (req) => {
    who(req, 'staff');
    return { items: game.broadcasts.slice(0, 100) };
  });
  r.post(pre + '/event/phase', (req) => {
    const a = who(req, 'operator');
    const b = req.body ?? {};
    const before = game.endsAt;
    if (b.extendMinutes) {
      const ext = Math.min(Number(b.extendMinutes) * 60_000, 30 * 60_000 - game.extendedMs);
      if (ext > 0) {
        game.endsAt += ext;
        game.extendedMs += ext;
      }
    }
    audit(req, a, 'extend', b, { before, after: game.endsAt });
    return { ...game.eventInfo(), extendedMs: game.extendedMs };
  });
  // 일정 조정: 개장 시각(개장 전) / 마감 시각(마감 경매 전). 시각은 ms 타임스탬프
  r.post(pre + '/event/schedule', (req) => {
    const a = who(req, 'operator');
    const b = req.body ?? {};
    const num = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(v));
    const before = { t0: game.t0, endsAt: game.endsAt };
    const ch = game.reschedule({ openAt: num(b.openAt), endsAt: num(b.endsAt), keepLength: b.keepLength !== false });
    const hm = (t: number) => new Date(t).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
    if (ch.open) game.feed({ kind: 'notice', text: game.t0 <= clock.now() + 1000 ? '지금 개장해요!' : `개장 시각이 ${hm(game.t0)}로 바뀌었어요` });
    if (ch.end) game.feed({ kind: 'notice', text: `마감 시각이 ${hm(game.endsAt)}로 바뀌었어요` });
    // 열려 있는 화면들이 새 시각을 바로 받도록 (스냅샷도 이때 저장된다)
    if (ch.open || ch.end) game.emit('phase', game.phase());
    audit(req, a, 'schedule', b, { before, after: { t0: game.t0, endsAt: game.endsAt } });
    return game.eventInfo();
  });
  r.get(pre + '/event', (req) => {
    who(req, 'observer');
    return { ...game.eventInfo(), extendedMs: game.extendedMs, extendLeftMs: 30 * 60_000 - game.extendedMs, closingMs: game.cfg.closingMs };
  });

  // ───────────── 마감 정산 (책임자 2인 승인) ─────────────
  r.get(pre + '/settlement', (req) => {
    who(req, 'chief');
    const closed = game.phase() === 'closed';
    return {
      phase: game.phase(),
      settlement: game.settlement,
      prices: game.ex.levels.map((lm) => ({
        level: lm.level,
        final: closed ? (game.ex.finalPrices?.[lm.level] ?? lm.valuation) : null,
        valuation: lm.valuation,
        source: lm.finalSource ?? lm.valSource,
      })),
      preview: game.rankHuman.slice(0, 20),
    };
  });
  r.post(pre + '/settlement/request', (req) => {
    const a = who(req, 'chief');
    if (game.phase() !== 'closed') throw new GameError('PHASE_OPEN', '이벤트가 끝난 뒤에 확정할 수 있어요', 409);
    if (game.settlement.status === 'approved') throw new GameError('DONE', '이미 확정됐어요', 409);
    game.settlement = { status: 'requested', requestedBy: a.name, requestedAt: Date.now() };
    audit(req, a, 'settlement-request', null);
    return game.settlement;
  });
  r.post(pre + '/settlement/approve', (req) => {
    const a = who(req, 'chief');
    if (game.settlement.status !== 'requested') throw new GameError('NO_REQUEST', '확정 요청이 없어요', 409);
    if (game.settlement.requestedBy === a.name && a.op) throw new GameError('SELF_APPROVE', '자기 요청은 승인할 수 없어요', 403);
    game.settlement = { ...game.settlement, status: 'approved', approvedBy: a.name, approvedAt: Date.now() };
    game.computeRankings(clock.now());
    game.feed({ kind: 'notice', text: '최종 순위가 확정됐어요' });
    audit(req, a, 'settlement-approve', null);
    return game.settlement;
  });
  r.get(pre + '/settlement/export', (req) => {
    who(req, 'chief');
    const rows = ['rank,id,nickname,total'];
    for (const e of game.rankHuman) rows.push(`${e.rank},${e.id},"${e.nickname.replace(/"/g, '""')}",${e.total}`);
    return { csv: rows.join('\n') };
  });

  // ───────────── 보안 ─────────────
  r.get(pre + '/surveillance/alerts', (req) => {
    who(req, 'staff');
    return {
      items: game.alerts
        .slice(-200)
        .reverse()
        .map((al) => ({ ...al, nicknames: al.accounts.map((id) => game.accounts.get(id)?.nickname ?? '#' + id) })),
    };
  });
  r.patch(pre + '/surveillance/alerts/:id', (req) => {
    const a = who(req, 'operator');
    const al = game.alerts.find((x) => x.id === Number(req.params.id));
    if (!al) throw new GameError('NOT_FOUND', '경보를 찾을 수 없어요', 404);
    const note = String(req.body?.note ?? '').trim().slice(0, 200);
    if (!note) throw new GameError('REASON_REQUIRED', '처리 메모를 적어 주세요');
    const before = al.status;
    al.status = req.body?.status === 'actioned' ? 'actioned' : 'closed';
    (al as any).note = note;
    (al as any).by = a.name;
    (al as any).closedAt = Date.now();
    audit(req, a, 'alert', al.id, { reason: note, before, after: al.status });
    return al;
  });
  r.get(pre + '/sessions', (req) => {
    who(req, 'operator');
    const venue = String(req.query.get('venue') ?? '');
    const groups = new Map<string, { key: string; kind: 'ip' | 'device'; accounts: { id: number; nickname: string; status: string }[] }>();
    for (const a of game.accounts.values()) {
      if (a.kind !== 'human') continue;
      for (const ip of a.ips ?? []) {
        const g = groups.get('ip:' + ip) ?? { key: ip, kind: 'ip' as const, accounts: [] };
        g.accounts.push({ id: a.id, nickname: a.nickname, status: a.status });
        groups.set('ip:' + ip, g);
      }
      for (const d of a.devices ?? []) {
        const g = groups.get('dev:' + d) ?? { key: d, kind: 'device' as const, accounts: [] };
        g.accounts.push({ id: a.id, nickname: a.nickname, status: a.status });
        groups.set('dev:' + d, g);
      }
    }
    // 가장 많은 계정이 몰린 IP는 행사장 공유기로 본다 (또는 ?venue=IP)
    const ipGroups = [...groups.values()].filter((g) => g.kind === 'ip').sort((x, y) => y.accounts.length - x.accounts.length);
    const venueIp = venue || (ipGroups[0] && ipGroups[0].accounts.length >= 10 ? ipGroups[0].key : '');
    return {
      venueIp,
      items: [...groups.values()]
        .filter((g) => g.accounts.length > 1)
        .map((g) => ({ ...g, venue: g.kind === 'ip' && g.key === venueIp }))
        .sort((x, y) => Number(x.venue) - Number(y.venue) || y.accounts.length - x.accounts.length)
        .slice(0, 200),
    };
  });
  r.post(pre + '/sessions/:id/revoke', (req) => {
    const a = who(req, 'operator');
    const target = acc(req.params.id);
    auth.revokeAccount(target.id);
    game.emit('logout', target.id);
    audit(req, a, 'session-revoke', { id: target.id, nickname: target.nickname });
    return { ok: true };
  });
  r.get(pre + '/audit-logs', (req) => {
    who(req, 'observer');
    return { chain: store.verifyChain(), items: store.audit.slice(-1000).reverse() };
  });

  // ───────────── 보정 (책임자 2인 승인) ─────────────
  r.get(pre + '/adjustments', (req) => {
    who(req, 'chief');
    return { items: [...store.adjustments].reverse().slice(0, 200) };
  });
  r.post(pre + '/adjustments', (req) => {
    const a = who(req, 'chief');
    const b = req.body ?? {};
    const target = acc(b.accountId);
    if (target.kind !== 'human') throw new GameError('BAD_REQUEST', '사람 참가자만 보정할 수 있어요');
    const kind = b.asset?.kind;
    const asset: any = { kind };
    if (kind === 'card') {
      const l = Number(b.asset.level);
      if (!Number.isInteger(l) || l < 0 || l >= LEVELS) throw new GameError('BAD_LEVEL', '단계가 올바르지 않아요');
      asset.level = l;
    } else if (kind === 'item') {
      if (!ITEM_IDS.includes(b.asset.item)) throw new GameError('BAD_ITEM', '아이템이 올바르지 않아요');
      asset.item = b.asset.item;
    } else if (kind !== 'gold') throw new GameError('BAD_REQUEST', '자산 종류가 올바르지 않아요');
    const delta = Math.trunc(Number(b.delta));
    if (!delta || Math.abs(delta) > 1_000_000) throw new GameError('BAD_QTY', '수량이 올바르지 않아요');
    const reason = reasonOf(b, true, 120);
    const adj = {
      id: ++store.adjSeq,
      status: 'pending' as const,
      accountId: target.id,
      nickname: target.nickname,
      asset,
      delta,
      reason,
      requestedBy: a.name,
      requestedById: a.op?.id ?? 0,
      requestedAt: Date.now(),
    };
    store.adjustments.push(adj);
    audit(req, a, 'adjust-request', { id: adj.id, account: target.id, asset, delta }, { reason });
    return adj;
  });
  r.get(pre + '/adjustments/preview', (req) => {
    who(req, 'chief');
    const target = acc(req.query.get('accountId') ?? '');
    const kind = req.query.get('kind');
    const delta = Math.trunc(Number(req.query.get('delta') ?? 0));
    const level = Number(req.query.get('level') ?? 0);
    const before = game.totalOf(target);
    const add = kind === 'gold' ? delta : kind === 'card' ? delta * (game.ex.levels[level]?.valuation ?? 0) : 0;
    const after = before + add;
    const list = game.rankHuman.map((e) => (e.id === target.id ? after : e.total)).sort((x, y) => y - x);
    return {
      before,
      after,
      rankBefore: game.rankHuman.find((e) => e.id === target.id)?.rank ?? null,
      rankAfter: list.indexOf(after) + 1,
    };
  });
  const decide = (req: Req, approve: boolean) => {
    const a = who(req, 'chief');
    const adj = store.adjustments.find((x) => x.id === Number(req.params.id));
    if (!adj) throw new GameError('NOT_FOUND', '요청을 찾을 수 없어요', 404);
    if (adj.status !== 'pending') throw new GameError('DONE', '이미 처리된 요청이에요', 409);
    if (a.op && adj.requestedById === a.op.id) throw new GameError('SELF_APPROVE', '자기 요청은 승인할 수 없어요', 403);
    if (approve) {
      game.adjust(acc(adj.accountId), adj.asset, adj.delta, `adj:${adj.id}`);
      adj.status = 'approved';
    } else {
      adj.status = 'rejected';
      adj.rejectReason = reasonOf(req.body, true);
    }
    adj.decidedBy = a.name;
    adj.decidedAt = Date.now();
    audit(req, a, approve ? 'adjust-approve' : 'adjust-reject', { id: adj.id, account: adj.accountId }, { reason: adj.rejectReason ?? adj.reason });
    return adj;
  };
  r.post(pre + '/adjustments/:id/approve', (req) => decide(req, true));
  r.post(pre + '/adjustments/:id/reject', (req) => decide(req, false));

  // ───────────── 시스템 ─────────────
  const lagSamples: number[] = (game.lagSamples ??= []);
  if (!game.lagTimer) {
    let expect = Date.now() + 500;
    game.lagTimer = setInterval(() => {
      const now = Date.now();
      lagSamples.push(Math.max(0, now - expect));
      if (lagSamples.length > 7200) lagSamples.shift();
      expect = now + 500;
    }, 500);
    game.lagTimer.unref?.();
  }
  r.get(pre + '/system', (req) => {
    who(req, 'operator');
    const recent = lagSamples.slice(-120).sort((a, b) => a - b);
    const p95 = recent.length ? recent[Math.floor(recent.length * 0.95)] : 0;
    const mem = process.memoryUsage();
    let ledgerSize = 0;
    let snapshotAt = 0;
    let diskFree: number | null = null;
    try {
      ledgerSize = fs.statSync(path.join(cfg.dataDir, 'ledger.csv')).size;
    } catch {
      /* 없음 */
    }
    try {
      snapshotAt = fs.statSync(path.join(cfg.dataDir, 'state.json')).mtimeMs;
    } catch {
      /* 없음 */
    }
    try {
      const st = (fs as any).statfsSync?.(cfg.dataDir);
      if (st) diskFree = st.bavail * st.bsize;
    } catch {
      /* 지원 안 함 */
    }
    const sys = (game.sysTrend ??= []) as { t: number; lag: number; rss: number; ws: number }[];
    const now = Date.now();
    if (!sys.length || now - sys[sys.length - 1].t >= 60_000) {
      sys.push({ t: now, lag: p95, rss: mem.rss, ws: app.wsCount?.() ?? 0 });
      if (sys.length > 60) sys.shift();
    }
    return {
      lagP95: p95,
      memory: { rss: mem.rss, heap: mem.heapUsed },
      ws: app.wsCount?.() ?? 0,
      snapshotAt,
      ledgerSize,
      diskFree,
      uptime: process.uptime(),
      load: os.loadavg(),
      trend: sys,
    };
  });
  r.post(pre + '/snapshots', (req) => {
    const a = who(req, 'chief');
    if (!app.save) throw new GameError('UNAVAILABLE', '이 서버에서는 저장할 수 없어요', 503);
    app.save();
    audit(req, a, 'snapshot', null);
    return { ok: true, at: Date.now() };
  });
  r.get(pre + '/snapshots/download', (req) => {
    const a = who(req, 'chief');
    const file = path.join(cfg.dataDir, 'state.json');
    if (!fs.existsSync(file)) throw new GameError('NOT_FOUND', '저장된 상태가 없어요', 404);
    audit(req, a, 'snapshot-download', null);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  });
  r.get(pre + '/integrity', (req) => {
    who(req, 'observer');
    return { problems: game.checkIntegrity() };
  });
}
