// 게임 서버의 중심: 계정, 원장, 매칭 엔진, 조립·강화·납품·주문, 이벤트 단계, 순위.
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import {
  type Account,
  newAccount,
  powerNow,
  usePower,
  pushActivity,
  addCost,
  resetCostIfEmpty,
} from './accounts.ts';
import { Ledger, Tx } from './ledger.ts';
import { Exchange, type Trade, type ExchangeHost } from './market/exchange.ts';
import type { Order, Side, Tif } from './market/book.ts';
import {
  LEVELS,
  MAX_LEVEL,
  ENHANCE_P,
  ENHANCE_COST,
  THEO,
  START_GOLD,
  START_CARDS,
  HOURLY_BONUS,
  HOURLY_BONUS_MAX,
  DEALER_PRICE,
  DEALER_LIMIT,
  ORDER_LIMIT_PER_LEVEL,
  ORDER_LIMIT_TOTAL,
  MARKET_PROTECT,
  FEE_RATE,
  CANCEL_FREEZE_MS,
  RANDOM_END_MAX_MS,
  POWER_MAX,
  POWER_REGEN_MS,
  fee,
  isOnTick,
  roundToTick,
  tickSize,
} from './rules.ts';
import { clock } from './clock.ts';
import { GameError } from './util.ts';
import type { Config } from './config.ts';

export type Phase = 'presim' | 'lobby' | 'open' | 'closing' | 'closed';

export interface EnhanceLog {
  rollId: string;
  accountId: number;
  from: number;
  result: 'success' | 'burned';
  cost: number;
  nonce: number;
  roll: number;
  at: number;
  lostValue: number;
}

export interface FillView {
  at: number;
  level: number;
  side: Side;
  price: number;
  qty: number;
  fee: number;
  orderId: number;
}

export interface Rumor {
  id: number;
  kind: 'collectors' | 'dump0' | 'mining' | 'defect' | 'whale';
  level?: number;
  text: string;
  startsAt: number;
  endsAt: number;
}

export interface RankEntry {
  id: number;
  rank: number;
  nickname: string;
  kind: 'human' | 'agent';
  total: number;
  topLevel: number;
  change: number;
  growth1h: number;
  label?: string;
}

const STAFF = new Set(['moderator', 'admin', 'superadmin']);

/** 결과 = HMAC-SHA256(서버 시드, "계정id:강화번호") 앞 48비트 / 2^48 */
/** 사람 강화 번호 기록 파일 이름 (DATA_DIR 아래) */
export const NONCE_JOURNAL = 'enhance-nonce.log';

export function rollValue(seedHex: string, accountId: number, nonce: number) {
  const h = crypto.createHmac('sha256', Buffer.from(seedHex, 'hex')).update(`${accountId}:${nonce}`).digest();
  return h.readUIntBE(0, 6) / 2 ** 48;
}

export function reserveFor(price: number, qty: number) {
  const amount = price * qty;
  // 체결이 여러 번으로 나뉘어도 수수료(건당 최소 1G)가 넘치지 않도록 수량만큼 여유를 둔다
  return amount + Math.ceil(amount * FEE_RATE) + qty;
}

export class Game extends EventEmitter implements ExchangeHost {
  accounts = new Map<number, Account>();
  byNick = new Map<string, Account>();
  system: Account;
  ledger: Ledger;
  ex: Exchange;
  seed: string;
  seedHash: string;
  accSeq = 0;
  phaseOverride: Phase | null = null;
  t0: number;
  endsAt: number;
  /** 시장 점검으로 멈춘 누적 시간 */
  haltStartedAt = 0;
  extendedMs = 0;
  dealerPaused = false;
  bonusRounds = 0;
  refRounds = 0;
  lastPhase: Phase = 'presim';
  orderHistory = new Map<number, Order[]>();
  fills = new Map<number, FillView[]>();
  enhanceLogs = new Map<number, EnhanceLog[]>();
  rollIndex = new Map<string, EnhanceLog>();
  idem = new Map<string, { at: number; result: unknown }>();
  rankHuman: RankEntry[] = [];
  rankAll: RankEntry[] = [];
  rankAt = 0;
  rumors: Rumor[] = [];
  rumorPlan: number[] = [];
  rumorSeq = 0;
  broadcasts: { at: number; text: string; kind: string }[] = [];
  captcha = new Map<number, { q: string; a: number }>();
  assembleSamples = new Map<number, number[]>();
  enhanceStats: { at: number; from: number; ok: boolean }[] = [];
  aiPool = 3_000_000;
  feesCollected = 0;
  sentiment = 0;
  finalized = false;
  /** 랜덤 엔드: 실제 마감은 명목 마감(endsAt) 뒤 이만큼. 종료 전에는 공개하지 않는다 */
  randomEndMs = crypto.randomInt(0, RANDOM_END_MAX_MS + 1);
  private enhanceOut: fs.WriteStream | null = null;
  /** 사람 강화 번호 기록 (동기 쓰기). 재시작 때 강화 번호가 되돌아가 이미 본 결과가 다시 나오는 것을 막는다 */
  private nonceFd: number | null = null;

  constructor(public cfg: Config, persistLedger = true) {
    super();
    this.setMaxListeners(100);
    const now = clock.now();
    this.system = newAccount(0, 'system', '#system', 'system', now);
    this.system.powerStored = 0;
    this.accounts.set(0, this.system);
    this.ledger = new Ledger(persistLedger ? cfg.dataDir : null, this.system);
    if (persistLedger) {
      fs.mkdirSync(cfg.dataDir, { recursive: true });
      this.enhanceOut = fs.createWriteStream(path.join(cfg.dataDir, 'enhance.csv'), { flags: 'a' });
      this.nonceFd = fs.openSync(path.join(cfg.dataDir, NONCE_JOURNAL), 'a');
    }
    this.ex = new Exchange(this);
    // .env의 VI 기본값 (범위를 벗어나면 부팅 때 바로 알린다)
    if (cfg.vi) {
      try {
        this.ex.setVi(cfg.vi);
      } catch (e) {
        throw new Error(`VI 설정이 잘못됐어요: ${(e as Error).message}`);
      }
    }
    this.seed = crypto.randomBytes(32).toString('hex');
    this.seedHash = crypto.createHash('sha256').update(Buffer.from(this.seed, 'hex')).digest('hex');
    this.t0 = cfg.t0;
    this.endsAt = cfg.t0 + cfg.durationMs;
    this.planRumors();
  }

  // ───────────────────────── 이벤트 단계 ─────────────────────────

  phase(now = clock.now()): Phase {
    if (this.phaseOverride) return this.phaseOverride;
    if (now >= this.closesAt) return 'closed';
    if (now >= this.endsAt - this.cfg.closingMs) return 'closing';
    if (now >= this.t0) return 'open';
    if (now >= this.t0 - this.cfg.lobbyMs || !clock.simulating) return 'lobby';
    return 'presim';
  }

  /** 실제 마감 시각 (명목 마감 + 랜덤 엔드) */
  get closesAt() {
    return this.endsAt + this.randomEndMs;
  }
  /** 이 시각부터 취소할 수 없다 */
  get cancelFreezeAt() {
    return this.endsAt - CANCEL_FREEZE_MS;
  }
  isCancelFrozen(now = clock.now()) {
    return this.phase(now) === 'closing' && now >= this.cancelFreezeAt;
  }

  eventInfo() {
    const now = clock.now();
    const closed = this.phase(now) === 'closed';
    return {
      phase: this.phase(now),
      now,
      t0: this.t0,
      endsAt: this.endsAt,
      closingAt: this.endsAt - this.cfg.closingMs,
      cancelFreezeAt: this.cancelFreezeAt,
      randomEndMaxMs: RANDOM_END_MAX_MS,
      /** 실제 마감 시각은 종료 뒤에만 공개 */
      closedAt: closed ? this.closesAt : null,
      lobbyAt: this.t0 - this.cfg.lobbyMs,
      seedHash: this.phase(now) === 'lobby' ? null : this.seedHash,
      seed: this.phase(now) === 'closed' ? this.seed : null,
      halted: this.ex.haltAll,
      haltedLevels: [...this.ex.halted],
      dealerPaused: this.dealerPaused,
      vi: { ...this.ex.vi },
      hourMs: this.cfg.hourMs,
    };
  }

  // ───────────────────────── 계정 ─────────────────────────

  createAccount(kind: 'human' | 'agent', nickname: string, role: Account['role']): Account {
    const acc = newAccount(++this.accSeq, kind, nickname, role, clock.now());
    this.accounts.set(acc.id, acc);
    if (kind === 'human') this.byNick.set(nickname.toLowerCase(), acc);
    return acc;
  }

  grant(acc: Account, gold: number, cards: number[], reason: string) {
    const tx = new Tx();
    if (gold) tx.move(this.system, 'G', acc, 'G', gold);
    cards.forEach((q, lv) => {
      if (q) tx.move(this.system, 'C' + lv, acc, 'C' + lv, q);
    });
    this.ledger.commit(reason, acc.id, tx);
    cards.forEach((q, lv) => {
      if (q) addCost(acc, lv, q, reason === 'signup' ? 0 : THEO[lv]);
    });
  }

  /** 은퇴한 AI의 남은 골드를 재정 풀(시스템)로 */
  grantBack(acc: Account, gold: number) {
    this.ledger.commit('ai_retire', acc.id, new Tx().move(acc, 'G', this.system, 'G', gold));
  }

  signupHuman(nickname: string, pinHash: string, pinSalt: string): Account {
    const humans = [...this.accounts.values()].filter((a) => a.kind === 'human').length;
    if (humans >= this.cfg.maxPlayers) throw new GameError('FULL', '참가 인원이 가득 찼어요', 403);
    const acc = this.createAccount('human', nickname, 'player');
    acc.pinHash = pinHash;
    acc.pinSalt = pinSalt;
    const cards = new Array(LEVELS).fill(0);
    cards[0] = START_CARDS;
    this.grant(acc, START_GOLD, cards, 'signup');
    acc.total = START_GOLD + START_CARDS * this.ex.levels[0].valuation;
    acc.totalAt = clock.now();
    acc.assetHistory.push({ at: clock.now(), total: acc.total });
    return acc;
  }

  isPlayer(acc: Account) {
    return acc.status === 'active' && !STAFF.has(acc.role) && acc.kind !== 'system';
  }

  canAct(acc: Account) {
    if (acc.status !== 'active') throw new GameError('SUSPENDED', '이용이 정지된 계정이에요', 403);
    if (STAFF.has(acc.role)) throw new GameError('FORBIDDEN', '운영진 계정은 게임에 참여할 수 없어요', 403);
  }

  // ───────────────────────── 조립 ─────────────────────────

  assemble(acc: Account, meta?: { holdMs?: number }) {
    this.canAct(acc);
    const ph = this.phase();
    if (acc.kind === 'human' ? ph !== 'open' : ph !== 'open' && ph !== 'lobby' && ph !== 'presim')
      throw new GameError('PHASE_CLOSED', ph === 'lobby' ? '개장 후에 조립할 수 있어요' : '지금은 조립할 수 없어요', 423);
    if (acc.kind === 'human') this.macroCheck(acc, meta?.holdMs);
    const now = clock.now();
    if (!usePower(acc, now)) throw new GameError('POWER_EMPTY', '전력이 모자라요', 400, powerNow(acc, now));
    const tx = new Tx().move(this.system, 'C0', acc, 'C0', 1);
    this.ledger.commit('assemble', acc.id, tx);
    addCost(acc, 0, 1, 0);
    acc.stats.assembled++;
    pushActivity(acc, { at: now, type: 'assemble', text: '+0 카드 1장을 조립했어요' });
    this.emitBalance(acc);
    return { power: powerNow(acc, now), cards: acc.cards[0] };
  }

  private macroCheck(acc: Account, holdMs?: number) {
    if (this.captcha.has(acc.id)) {
      const c = this.captcha.get(acc.id)!;
      throw new GameError('CAPTCHA_REQUIRED', '사람인지 확인할게요', 428, { question: c.q });
    }
    if (typeof holdMs !== 'number' || holdMs < 900) {
      throw new GameError('HOLD_REQUIRED', '1초 동안 꾹 눌러 주세요', 400);
    }
    const now = clock.now();
    const s = this.assembleSamples.get(acc.id) ?? [];
    s.push(holdMs, now);
    if (s.length > 40) s.splice(0, s.length - 40);
    this.assembleSamples.set(acc.id, s);
    if (s.length >= 40) {
      const holds = s.filter((_, i) => i % 2 === 0);
      const times = s.filter((_, i) => i % 2 === 1);
      const gaps = times.slice(1).map((t, i) => t - times[i]);
      const sd = (a: number[]) => {
        const m = a.reduce((x, y) => x + y, 0) / a.length;
        return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length);
      };
      // 누르는 시간과 간격의 편차가 거의 없으면 사람이 아닌 패턴
      if (sd(holds) < 8 && sd(gaps) < 30) {
        const a = 2 + Math.floor(Math.random() * 8);
        const b = 2 + Math.floor(Math.random() * 8);
        this.captcha.set(acc.id, { q: `${a} + ${b} = ?`, a: a + b });
        this.assembleSamples.delete(acc.id);
        this.flagAlert('macro', [acc.id], { holdsSd: sd(holds), gapsSd: sd(gaps) });
        throw new GameError('CAPTCHA_REQUIRED', '사람인지 확인할게요', 428, { question: this.captcha.get(acc.id)!.q });
      }
    }
  }

  solveCaptcha(acc: Account, answer: number) {
    const c = this.captcha.get(acc.id);
    if (!c) return true;
    if (Number(answer) !== c.a) throw new GameError('CAPTCHA_WRONG', '답이 달라요', 400, { question: c.q });
    this.captcha.delete(acc.id);
    return true;
  }

  alerts: { id: number; type: string; accounts: number[]; evidence: unknown; at: number; status: string }[] = [];
  flagAlert(type: string, accounts: number[], evidence: unknown) {
    this.alerts.push({ id: this.alerts.length + 1, type, accounts, evidence, at: clock.now(), status: 'open' });
  }

  // ───────────────────────── 강화 ─────────────────────────

  enhance(acc: Account, level: number): EnhanceLog {
    this.canAct(acc);
    const ph = this.phase();
    if (acc.kind === 'human' ? ph !== 'open' : ph !== 'open' && ph !== 'lobby' && ph !== 'presim')
      throw new GameError('PHASE_CLOSED', '지금은 강화할 수 없어요', 423);
    if (!Number.isInteger(level) || level < 0 || level > MAX_LEVEL) throw new GameError('BAD_LEVEL', '단계가 올바르지 않아요');
    if (level === MAX_LEVEL) throw new GameError('MAX_LEVEL', '최대 단계예요');
    if (acc.cards[level] < 1) throw new GameError('INSUFFICIENT_CARDS', `+${level} 카드가 없어요`);
    const cost = ENHANCE_COST[level];
    if (acc.gold < cost) throw new GameError('INSUFFICIENT_GOLD', '골드가 부족해요', 400, { need: cost });
    const nonce = ++acc.enhanceNonce;
    // 결과를 계산하기 전에 강화 번호를 디스크에 남긴다. 기록에 실패하면 강화하지 않는다.
    if (this.nonceFd !== null && acc.kind === 'human') {
      try {
        fs.writeSync(this.nonceFd, `${acc.id},${nonce}\n`);
      } catch (e) {
        acc.enhanceNonce--;
        console.error('[nonce journal]', e);
        throw new GameError('UNAVAILABLE', '잠시 문제가 생겼어요. 다시 시도해 주세요', 503);
      }
    }
    const roll = rollValue(this.seed, acc.id, nonce);
    const ok = roll < ENHANCE_P[level];
    const tx = new Tx()
      .move(acc, 'C' + level, this.system, 'C' + level, 1)
      .move(acc, 'G', this.system, 'G', cost);
    if (ok) tx.move(this.system, 'C' + (level + 1), acc, 'C' + (level + 1), 1);
    const now = clock.now();
    const avgBefore = acc.avgCost[level];
    this.ledger.commit(ok ? 'enhance_ok' : 'enhance_burn', `${acc.id}:${nonce}`, tx);
    resetCostIfEmpty(acc, level);
    if (ok) addCost(acc, level + 1, 1, avgBefore + cost);
    const log: EnhanceLog = {
      rollId: `${acc.id}-${nonce}`,
      accountId: acc.id,
      from: level,
      result: ok ? 'success' : 'burned',
      cost,
      nonce,
      roll,
      at: now,
      lostValue: ok ? 0 : this.ex.levels[level].valuation,
    };
    this.enhanceOut?.write(`${log.rollId},${level},${log.result},${cost},${roll},${now}\n`);
    this.enhanceStats.push({ at: now, from: level, ok });
    if (acc.kind === 'human') {
      const arr = this.enhanceLogs.get(acc.id) ?? [];
      arr.unshift(log);
      if (arr.length > 500) arr.length = 500;
      this.enhanceLogs.set(acc.id, arr);
      this.rollIndex.set(log.rollId, log);
      pushActivity(acc, {
        at: now,
        type: 'enhance',
        text: ok ? `+${level} → +${level + 1} 강화 성공` : `+${level} 카드가 타버렸어요`,
      });
    }
    if (ok) {
      acc.stats.enhanceOk++;
      acc.stats.maxLevel = Math.max(acc.stats.maxLevel, level + 1);
    } else acc.stats.enhanceBurn++;
    acc.stats.lastEnhancedLevel = ok ? level + 1 : level;
    if (ok && level + 1 >= 15 && !clock.simulating) {
      this.feed({
        kind: 'enhance',
        text: `${acc.kind === 'agent' ? 'AI · ' + (acc.agentLabel ?? acc.nickname) : acc.nickname} 님이 +${level + 1} 카드를 만들었어요`,
        level: level + 1,
      });
    }
    this.emitBalance(acc);
    return log;
  }

  // ───────────────────────── 중고 매입상 ─────────────────────────

  dealer(acc: Account, qty: number) {
    this.canAct(acc);
    if (this.phase() !== 'open' && !(acc.kind === 'agent' && this.phase() !== 'closing' && this.phase() !== 'closed'))
      throw new GameError('PHASE_CLOSED', '지금은 매입상에 팔 수 없어요', 423);
    if (this.dealerPaused) throw new GameError('DEALER_PAUSED', '중고 매입상이 잠시 쉬고 있어요', 423);
    if (!Number.isInteger(qty) || qty < 1) throw new GameError('BAD_QTY', '수량이 올바르지 않아요');
    if (acc.dealerSold + qty > DEALER_LIMIT)
      throw new GameError('DEALER_LIMIT', `매입 한도를 넘어요 (남은 한도 ${DEALER_LIMIT - acc.dealerSold}장)`);
    const tx = new Tx().move(acc, 'C0', this.system, 'C0', qty).move(this.system, 'G', acc, 'G', qty * DEALER_PRICE);
    this.ledger.commit('dealer', acc.id, tx);
    resetCostIfEmpty(acc, 0);
    acc.dealerSold += qty;
    acc.stats.dealer += qty;
    pushActivity(acc, { at: clock.now(), type: 'dealer', text: `+0 카드 ${qty}장을 매입상에 팔았어요 (+${qty * DEALER_PRICE} G)` });
    this.emitBalance(acc);
    return { sold: qty, gold: qty * DEALER_PRICE, remaining: DEALER_LIMIT - acc.dealerSold };
  }

  // ───────────────────────── 주문 ─────────────────────────

  placeOrder(
    acc: Account,
    req: { level: number; side: Side; type: 'market' | 'limit'; qty: number; price?: number; tif?: Tif; clientKey?: string },
  ): Order {
    this.canAct(acc);
    const ph = this.phase();
    const now = clock.now();
    if (ph === 'closed' || (ph === 'presim' && acc.kind === 'human'))
      throw new GameError('PHASE_CLOSED', '지금은 주문할 수 없어요', 423);
    const { level, side, type, qty } = req;
    if (!Number.isInteger(level) || level < 0 || level > MAX_LEVEL) throw new GameError('BAD_LEVEL', '단계가 올바르지 않아요');
    if (side !== 'buy' && side !== 'sell') throw new GameError('BAD_SIDE', '매수/매도를 골라 주세요');
    if (type !== 'market' && type !== 'limit') throw new GameError('BAD_TYPE', '주문 방식이 올바르지 않아요');
    if (!Number.isInteger(qty) || qty < 1 || qty > 10_000) throw new GameError('BAD_QTY', '수량은 1~10,000장이에요');
    if (type === 'market' && (ph === 'lobby' || ph === 'closing'))
      throw new GameError('PHASE_CLOSED', '지금은 지정가 주문만 받아요', 423);
    const lm = this.ex.levels[level];
    if (type === 'market' && this.ex.isHalted(level)) throw new GameError('MARKET_HALTED', '시장 점검 중이에요', 423);
    if (type === 'market' && lm.viUntil > now)
      throw new GameError('VI_ACTIVE', 'VI 발동 중이라 지정가 주문만 받아요', 423);
    const open = this.ex.openOrdersOf(acc.id);
    let onLevel = 0;
    for (const o of open) if (o.level === level) onLevel++;
    if (onLevel >= ORDER_LIMIT_PER_LEVEL || open.size >= ORDER_LIMIT_TOTAL)
      throw new GameError('ORDER_LIMIT', '미체결 주문이 너무 많아요 (종목당 20건, 전체 100건)');

    let price: number;
    let tif: Tif;
    if (type === 'limit') {
      price = Number(req.price);
      if (!isOnTick(price)) throw new GameError('INVALID_TICK', `가격은 ${tickSize(price || 1)} G 단위로 정해 주세요`);
      if (price < lm.bandLo || price > lm.bandHi)
        throw new GameError('PRICE_OUT_OF_BAND', `가격 제한 범위(${lm.bandLo.toLocaleString()}~${lm.bandHi.toLocaleString()} G)를 벗어났어요`, 400, {
          lo: lm.bandLo,
          hi: lm.bandHi,
        });
      tif = req.tif === '1h' || req.tif === '10m' ? req.tif : 'end';
    } else {
      const best = side === 'buy' ? lm.book.bestAsk() : lm.book.bestBid();
      if (!best) throw new GameError('NO_LIQUIDITY', side === 'buy' ? '지금은 매도 호가가 없어요' : '지금은 매수 호가가 없어요');
      price =
        side === 'buy'
          ? Math.min(lm.bandHi, roundToTick(best * (1 + MARKET_PROTECT), 'down'))
          : Math.max(lm.bandLo, roundToTick(best * (1 - MARKET_PROTECT), 'up'));
      tif = 'ioc';
    }
    const id = this.ex.nextOrderId();
    const o: Order = {
      id,
      accountId: acc.id,
      level,
      side,
      type,
      price,
      qty,
      filled: 0,
      filledValue: 0,
      status: 'open',
      tif,
      expiresAt: tif === '1h' ? now + 3_600_000 : tif === '10m' ? now + 600_000 : 0,
      createdAt: now,
      seq: id,
      reservedGold: 0,
      clientKey: req.clientKey,
    };
    const tx = new Tx();
    if (side === 'buy') {
      o.reservedGold = reserveFor(price, qty);
      if (acc.gold < o.reservedGold) {
        throw new GameError('INSUFFICIENT_GOLD', '골드가 부족해요', 400, { need: o.reservedGold, have: acc.gold });
      }
      tx.reserve(acc, 'G', o.reservedGold);
    } else {
      if (acc.cards[level] < qty) throw new GameError('INSUFFICIENT_CARDS', `팔 수 있는 +${level} 카드가 모자라요`);
      tx.reserve(acc, 'C' + level, qty);
    }
    this.ledger.commit('order_reserve', id, tx);
    if (acc.kind === 'human') {
      const h = this.orderHistory.get(acc.id) ?? [];
      h.unshift(o);
      if (h.length > 200) h.length = 200;
      this.orderHistory.set(acc.id, h);
    }
    this.ex.submit(o, type === 'limit' && this.isPreopenFor(acc));
    this.emitBalance(acc);
    return o;
  }

  private assertCancelOpen() {
    if (this.isCancelFrozen())
      throw new GameError('CANCEL_FROZEN', '마감 1분 전부터는 주문을 취소할 수 없어요', 423);
  }

  cancelOrder(acc: Account, id: number) {
    const o = this.ex.orders.get(id);
    if (!o || o.accountId !== acc.id) throw new GameError('NOT_FOUND', '주문을 찾을 수 없어요', 404);
    if (this.phase() === 'closed') throw new GameError('PHASE_CLOSED', '이벤트가 끝났어요', 423);
    this.assertCancelOpen();
    this.ex.cancel(o);
    return o;
  }

  /** reason이 'ADMIN'이면 취소 금지 구간에도 취소한다 (계정 정지·AI 비상 정지) */
  cancelAll(acc: Account, level?: number, reason: 'USER' | 'ADMIN' = 'USER') {
    if (reason === 'USER' && acc.kind === 'human') this.assertCancelOpen();
    let n = 0;
    for (const o of [...this.ex.openOrdersOf(acc.id)]) {
      if (level === undefined || o.level === level) {
        if (this.ex.cancel(o, reason)) n++;
      }
    }
    return n;
  }

  /** 시장가 주문 미리보기 */
  quote(acc: Account, level: number, side: Side, qty: number) {
    const lm = this.ex.levels[level];
    if (!lm) throw new GameError('BAD_LEVEL', '단계가 올바르지 않아요');
    const book = side === 'buy' ? lm.book.asks : lm.book.bids;
    const best = book[0]?.price ?? 0;
    const limit = best
      ? side === 'buy'
        ? Math.min(lm.bandHi, roundToTick(best * (1 + MARKET_PROTECT), 'down'))
        : Math.max(lm.bandLo, roundToTick(best * (1 - MARKET_PROTECT), 'up'))
      : 0;
    let filled = 0;
    let value = 0;
    for (const o of book) {
      if (filled >= qty) break;
      if (o.accountId === acc.id) break;
      if (side === 'buy' ? o.price > limit : o.price < limit) break;
      const q = Math.min(qty - filled, o.qty - o.filled);
      filled += q;
      value += q * o.price;
    }
    const f = fee(value);
    let maxQty = 0;
    if (side === 'buy') {
      let g = acc.gold;
      for (const o of book) {
        if (o.accountId === acc.id || o.price > limit) break;
        const rem = o.qty - o.filled;
        const can = Math.floor(g / (limit * (1 + FEE_RATE) + 1));
        const take = Math.min(rem, can);
        maxQty += take;
        g -= take * o.price;
        if (take < rem) break;
      }
      maxQty = Math.min(maxQty, Math.floor(acc.gold / (limit * (1 + FEE_RATE) + 1)) || 0);
    } else maxQty = acc.cards[level];
    return {
      level,
      side,
      qty,
      fillable: filled,
      avgPrice: filled ? Math.round(value / filled) : 0,
      value,
      fee: f,
      total: side === 'buy' ? value + f : value - f,
      best,
      limit,
      maxQty,
      goldAfter: side === 'buy' ? acc.gold - value - f : acc.gold + value - f,
    };
  }

  // ───────────────────────── 매칭 엔진 콜백 ─────────────────────────

  settle(t: Trade, buy: Order, sell: Order) {
    const buyer = this.accounts.get(buy.accountId)!;
    const seller = this.accounts.get(sell.accountId)!;
    const amount = t.price * t.qty;
    const fb = fee(amount);
    const fs_ = fee(amount);
    const tx = new Tx()
      .add(buyer, 'G*', -(amount + fb))
      .add(seller, 'G', amount - fs_)
      .add(this.system, 'G', fb + fs_)
      .move(seller, `C${t.level}*`, buyer, `C${t.level}`, t.qty);
    this.ledger.commit('fill', t.id, tx);
    this.feesCollected += fb + fs_;
    buy.reservedGold -= amount + fb;
    addCost(buyer, t.level, t.qty, t.price);
    const profit = (t.price - seller.avgCost[t.level]) * t.qty - fs_;
    if (profit > seller.stats.bestProfit) seller.stats.bestProfit = profit;
    resetCostIfEmpty(seller, t.level);
    buyer.stats.trades++;
    seller.stats.trades++;
    for (const [acc, side, f, o] of [
      [buyer, 'buy', fb, buy],
      [seller, 'sell', fs_, sell],
    ] as const) {
      if (acc.kind !== 'human') continue;
      const arr = this.fills.get(acc.id) ?? [];
      arr.unshift({ at: t.at, level: t.level, side, price: t.price, qty: t.qty, fee: f, orderId: o.id });
      if (arr.length > 300) arr.length = 300;
      this.fills.set(acc.id, arr);
      pushActivity(acc, {
        at: t.at,
        type: 'fill',
        text: `+${t.level} 카드 ${t.qty}장 ${side === 'buy' ? '샀어요' : '팔았어요'} · ${t.price.toLocaleString()} G`,
      });
      this.emit('fill', acc, { level: t.level, side, price: t.price, qty: t.qty, orderId: o.id, done: o.filled >= o.qty });
    }
    this.emitBalance(buyer);
    this.emitBalance(seller);
    // 사람 계정끼리 시세에서 20% 넘게 벗어난 체결 → 자전거래 경보
    if (buyer.kind === 'human' && seller.kind === 'human') {
      const v = this.ex.levels[t.level].valuation;
      if (v && Math.abs(t.price / v - 1) > 0.2) this.flagAlert('wash', [buyer.id, seller.id], { trade: t, valuation: v });
    }
  }

  release(o: Order) {
    const acc = this.accounts.get(o.accountId)!;
    const tx = new Tx();
    if (o.side === 'buy' && o.reservedGold > 0) {
      tx.release(acc, 'G', o.reservedGold);
      o.reservedGold = 0;
    } else if (o.side === 'sell' && o.qty - o.filled > 0) {
      tx.release(acc, 'C' + o.level, o.qty - o.filled);
    }
    if (tx.entries.length) {
      this.ledger.commit('order_release', o.id, tx);
      this.emitBalance(acc);
    }
  }

  orderUpdated(o: Order) {
    const acc = this.accounts.get(o.accountId);
    if (acc?.kind === 'human') this.emit('order', acc, o);
    else if (acc?.kind === 'agent') this.emit('agentOrder', acc, o);
  }

  traded(t: Trade) {
    this.emit('trade', t);
  }

  viStarted(level: number, until: number) {
    this.emit('vi', level, until);
  }

  emitBalance(acc: Account) {
    if (acc.kind === 'human') this.emit('balance', acc);
  }

  feed(msg: { kind: string; text: string; level?: number; [k: string]: unknown }) {
    const m = { ...msg, at: clock.now() };
    this.broadcasts.unshift({ at: m.at, text: m.text, kind: m.kind });
    if (this.broadcasts.length > 100) this.broadcasts.length = 100;
    this.emit('feed', m);
  }

  // ───────────────────────── 평가·순위 ─────────────────────────

  totalOf(acc: Account) {
    let t = acc.gold + acc.goldRes;
    for (let l = 0; l < LEVELS; l++) {
      const q = acc.cards[l] + acc.cardsRes[l];
      if (q) t += q * this.ex.levels[l].valuation;
    }
    return Math.round(t);
  }

  cardValue(acc: Account) {
    let t = 0;
    for (let l = 0; l < LEVELS; l++) t += (acc.cards[l] + acc.cardsRes[l]) * this.ex.levels[l].valuation;
    return Math.round(t);
  }

  topLevel(acc: Account) {
    for (let l = MAX_LEVEL; l >= 0; l--) if (acc.cards[l] + acc.cardsRes[l] > 0) return l;
    return -1;
  }

  computeRankings(now: number) {
    const list: Account[] = [];
    for (const acc of this.accounts.values()) {
      if (acc.kind === 'system' || acc.status === 'suspended' || STAFF.has(acc.role)) continue;
      if (acc.kind === 'agent' && acc.status === 'retired') continue;
      const total = this.totalOf(acc);
      if (total !== acc.total) {
        acc.total = total;
        acc.totalAt = now;
      }
      list.push(acc);
    }
    list.sort((a, b) => b.total - a.total || a.totalAt - b.totalAt || a.id - b.id);
    const growth = (a: Account) => {
      const h = a.assetHistory;
      let base = h[0]?.total ?? a.total;
      for (const x of h) {
        if (x.at <= now - this.cfg.hourMs) base = x.total;
        else break;
      }
      return base ? a.total / base - 1 : 0;
    };
    const rankAgo = (a: Account, scope: 'h' | 'a') => {
      const hist = a.rankHistory;
      let r = 0;
      for (const x of hist) {
        if (x.at <= now - this.cfg.hourMs) r = scope === 'h' ? x.rank : r;
        else break;
      }
      return r || hist[0]?.rank || 0;
    };
    const entry = (a: Account, rank: number, scope: 'h' | 'a'): RankEntry => {
      const ago = scope === 'h' ? rankAgo(a, 'h') : 0;
      return {
        id: a.id,
        rank,
        nickname: a.nickname,
        kind: a.kind as 'human' | 'agent',
        total: a.total,
        topLevel: this.topLevel(a),
        change: ago ? ago - rank : 0,
        growth1h: growth(a),
        label: a.agentLabel,
      };
    };
    const humans = list.filter((a) => a.kind === 'human');
    this.rankHuman = humans.map((a, i) => entry(a, i + 1, 'h'));
    this.rankAll = list.map((a, i) => entry(a, i + 1, 'a'));
    this.rankAt = now;
    this.emit('ranking');
  }

  /** 5분마다: 자산 추이·순위 기록 */
  snapshotHistory(now: number) {
    for (const r of this.rankHuman) {
      const a = this.accounts.get(r.id)!;
      a.assetHistory.push({ at: now, total: a.total });
      a.rankHistory.push({ at: now, rank: r.rank });
      if (a.assetHistory.length > 200) a.assetHistory.shift();
      if (a.rankHistory.length > 200) a.rankHistory.shift();
    }
    for (const r of this.rankAll) {
      const a = this.accounts.get(r.id)!;
      if (a.kind !== 'agent') continue;
      a.assetHistory.push({ at: now, total: a.total });
      if (a.assetHistory.length > 100) a.assetHistory.shift();
    }
  }

  recomputeSupply() {
    const s = new Array(LEVELS).fill(0);
    for (const a of this.accounts.values()) {
      if (a.kind === 'system') continue;
      for (let l = 0; l < LEVELS; l++) s[l] += a.cards[l] + a.cardsRes[l];
    }
    this.ex.updateSupply(s);
  }

  // ───────────────────────── 시장 소문 ─────────────────────────

  planRumors() {
    const n = 6 + Math.floor(Math.random() * 4);
    const usable = this.cfg.durationMs - this.cfg.closingMs - 30 * 60_000;
    const minGap = Math.min(25 * 60_000, usable / (n + 1));
    const times: number[] = [];
    let guard = 0;
    while (times.length < n && guard++ < 1000) {
      const t = this.t0 + 15 * 60_000 + Math.random() * usable;
      if (times.every((x) => Math.abs(x - t) >= minGap)) times.push(t);
    }
    this.rumorPlan = times.sort((a, b) => a - b);
  }

  /**
   * 운영자 일정 조정. 개장 전에는 개장 시각을, 마감 경매 전에는 마감 시각을 바꿀 수 있다.
   * - openAt: 지금보다 이르면 지금 개장. 개장 시각을 옮기면 기본으로 마감도 같은 만큼 옮긴다(keepLength).
   * - endsAt: 마감 경매가 시작되기 전에만. 바뀐 마감은 지금부터 마감 경매 길이 + 1분 뒤보다 늦어야 한다.
   */
  reschedule(p: { openAt?: number; endsAt?: number; keepLength?: boolean }) {
    const now = clock.now();
    const ph = this.phase(now);
    const MIN_OPEN_MS = 10 * 60_000; // 정규 거래는 최소 10분
    let t0 = this.t0;
    let endsAt = this.endsAt;
    if (p.openAt !== undefined) {
      if (!Number.isFinite(p.openAt)) throw new GameError('BAD_REQUEST', '개장 시각을 읽지 못했어요');
      if (ph !== 'lobby' && ph !== 'presim') throw new GameError('BAD_PHASE', '이미 개장해서 개장 시각은 바꿀 수 없어요', 409);
      const next = Math.max(now, p.openAt);
      if (p.keepLength !== false && p.endsAt === undefined) endsAt += next - t0;
      t0 = next;
    }
    if (p.endsAt !== undefined) {
      if (!Number.isFinite(p.endsAt)) throw new GameError('BAD_REQUEST', '마감 시각을 읽지 못했어요');
      if (ph === 'closing' || ph === 'closed') throw new GameError('BAD_PHASE', '마감 경매가 시작돼서 마감 시각은 바꿀 수 없어요', 409);
      endsAt = p.endsAt;
    }
    if (endsAt - this.cfg.closingMs - t0 < MIN_OPEN_MS)
      throw new GameError('BAD_REQUEST', `정규 거래가 10분은 있어야 해요 (마감 경매 ${Math.round(this.cfg.closingMs / 60_000)}분 별도)`);
    if (endsAt - this.cfg.closingMs < now + 60_000) throw new GameError('BAD_REQUEST', '마감 경매가 1분 뒤 이후에 시작되도록 정해 주세요');
    // 예정된 소문도 개장 시각만큼 옮기고, 새 마감에 걸리는 것은 뺀다
    const shift = t0 - this.t0;
    this.rumorPlan = this.rumorPlan.map((x) => x + shift).filter((x) => x < endsAt - this.cfg.closingMs - 10 * 60_000);
    const changed = { open: t0 !== this.t0, end: endsAt !== this.endsAt };
    this.t0 = t0;
    this.endsAt = endsAt;
    return changed;
  }

  startRumor(kind?: Rumor['kind'], level?: number) {
    const kinds: Rumor['kind'][] = ['collectors', 'dump0', 'mining', 'defect', 'whale'];
    const k = kind ?? kinds[Math.floor(Math.random() * kinds.length)];
    const lv = k === 'whale' ? (level ?? 3 + Math.floor(Math.random() * 7)) : undefined;
    const dur = { collectors: 15, dump0: 10, mining: 20, defect: 15, whale: 10 }[k] * 60_000;
    const text = {
      collectors: '하이엔드 카드 수집가들이 몰려온대요',
      dump0: '중고 +0 카드가 쏟아진대요',
      mining: '채굴 붐이 다시 온대요',
      defect: '오버클럭 카드 불량 의혹이 돌아요',
      whale: `큰손이 +${lv} 카드를 사 모은대요`,
    }[k];
    const now = clock.now();
    const r: Rumor = { id: ++this.rumorSeq, kind: k, level: lv, text, startsAt: now, endsAt: now + dur };
    this.rumors.push(r);
    this.feed({ kind: 'rumor', text: `시장 소문 · ${text}`, rumor: r });
    this.emit('rumor', r);
    return r;
  }

  activeRumors(now = clock.now()) {
    return this.rumors.filter((r) => r.startsAt <= now && r.endsAt > now);
  }

  // ───────────────────────── 1초 스케줄러 ─────────────────────────

  private lastSecond = 0;
  private lastRank = 0;
  private lastHist = 0;

  tick(now: number) {
    const ph = this.phase(now);
    if (ph !== this.lastPhase) this.transition(this.lastPhase, ph, now);
    this.ex.cancelFrozen = ph === 'closing' && now >= this.cancelFreezeAt;
    if (now - this.lastSecond >= 1000) {
      this.lastSecond = now;
      this.ex.tick(now);
      this.ex.updateStats(now);
      this.recomputeSupply();
      this.ex.updateIndex(now);
      if (ph === 'open' || ph === 'closing') {
        // 정각: 기준가 갱신·정각 보너스
        const hours = Math.floor((now - this.t0) / this.cfg.hourMs);
        if (hours > this.refRounds) {
          this.refRounds = hours;
          this.ex.resetReference(now);
          if (hours <= HOURLY_BONUS_MAX && !this.finalized) this.payBonus(now, hours);
        }
        while (this.rumorPlan.length && this.rumorPlan[0] <= now) {
          this.rumorPlan.shift();
          if (ph === 'open') this.startRumor();
        }
      }
      // 통화량 감시
      if (now - this.lastRank >= 30_000) {
        this.lastRank = now;
        this.computeRankings(now);
      }
      if (now - this.lastHist >= 5 * 60_000) {
        this.lastHist = now;
        this.snapshotHistory(now);
      }
      if (this.enhanceStats.length && this.enhanceStats[0].at < now - 10 * 60_000) {
        let i = 0;
        while (i < this.enhanceStats.length && this.enhanceStats[i].at < now - 10 * 60_000) i++;
        this.enhanceStats.splice(0, i);
      }
      for (const [k, v] of this.idem) if (now - v.at > 10 * 60_000) this.idem.delete(k);
      this.emit('second', now);
    }
  }

  private transition(from: Phase, to: Phase, now: number) {
    this.lastPhase = to;
    if (to === 'open') {
      this.ex.openMarket();
      this.ex.resetReference(now);
      this.lastRank = 0;
      this.feed({ kind: 'phase', text: '개장했어요! 조립과 강화가 열렸어요', phase: 'open' });
    }
    if (to === 'closing') {
      if (from === 'lobby' || from === 'presim') this.ex.openMarket();
      this.ex.startClosing();
      this.feed({ kind: 'phase', text: '마감 경매가 시작됐어요. 지정가 주문만 받아요', phase: 'closing' });
    }
    if (to === 'closed') {
      this.ex.cancelFrozen = false;
      if (from === 'lobby' || from === 'presim') this.ex.openMarket();
      this.ex.close();
      this.finalized = true;
      this.computeRankings(now);
      this.snapshotHistory(now);
      this.feed({ kind: 'phase', text: '이벤트가 끝났어요. 최종 순위를 확인하세요', phase: 'closed' });
    }
    this.emit('phase', to);
  }

  /** 로비 중 사람 주문은 개장 단일가로 모은다 */
  isPreopenFor(acc: Account) {
    return acc.kind === 'human' && this.phase() === 'lobby';
  }

  private payBonus(now: number, round: number) {
    if (round <= this.bonusRounds) return;
    this.bonusRounds = round;
    for (const acc of this.accounts.values()) {
      if (acc.kind !== 'human' || !this.isPlayer(acc)) continue;
      if (acc.bonusCount >= HOURLY_BONUS_MAX) continue;
      if (now - acc.lastSeen > 90_000) continue;
      this.ledger.commit('bonus', round, new Tx().move(this.system, 'G', acc, 'G', HOURLY_BONUS));
      acc.bonusCount++;
      pushActivity(acc, { at: now, type: 'bonus', text: `정각 보너스 +${HOURLY_BONUS} G` });
      this.emit('bonus', acc, HOURLY_BONUS);
      this.emitBalance(acc);
    }
  }

  // ───────────────────────── 정합성 점검 ─────────────────────────

  checkIntegrity() {
    const problems: string[] = [];
    const sums: Record<string, number> = {};
    for (const a of this.accounts.values()) {
      sums.G = (sums.G ?? 0) + a.gold + a.goldRes;
      for (let l = 0; l < LEVELS; l++) sums['C' + l] = (sums['C' + l] ?? 0) + a.cards[l] + a.cardsRes[l];
      if (a.kind === 'system') continue;
      let g = 0;
      const c = new Array(LEVELS).fill(0);
      for (const o of this.ex.openOrdersOf(a.id)) {
        if (o.side === 'buy') g += o.reservedGold;
        else c[o.level] += o.qty - o.filled;
      }
      if (g !== a.goldRes) problems.push(`acc ${a.id} goldRes ${a.goldRes} != orders ${g}`);
      for (let l = 0; l < LEVELS; l++)
        if (c[l] !== a.cardsRes[l]) problems.push(`acc ${a.id} C${l}* ${a.cardsRes[l]} != orders ${c[l]}`);
      if (a.gold < 0 || a.goldRes < 0) problems.push(`acc ${a.id} negative gold`);
    }
    for (const [k, v] of Object.entries(sums)) if (v !== 0) problems.push(`sum ${k} = ${v}`);
    return problems;
  }

  /** 총 골드 통화량 (사람+AI) */
  moneySupply() {
    let g = 0;
    for (const a of this.accounts.values()) if (a.kind !== 'system') g += a.gold + a.goldRes;
    return g;
  }

  powerOf(acc: Account) {
    return { ...powerNow(acc, clock.now()), max: POWER_MAX, regenMs: POWER_REGEN_MS };
  }
}
