// 매칭 엔진: 21개 종목의 호가창, 연속 매매, 단일가(개장·VI·마감), 시세 통계.
// 주문을 낸 주체가 사람인지 AI인지 구분하지 않는다.
import { Book, auctionPrice, type Order, type Side } from './book.ts';
import {
  LEVELS,
  THEO,
  ENHANCE_COST,
  DEALER_PRICE,
  QUALIFY_PAIRS,
  QUALIFY_QTY,
  fee,
  PRICE_BAND,
  VI_MOVE,
  VI_WINDOW_MS,
  VI_DURATION_MS,
  roundToTick,
  tickSize,
} from '../rules.ts';
import { clock } from '../clock.ts';

export type ViSettings = { on: boolean; move: number; windowMs: number; durationMs: number };
/** VI 설정 허용 범위 */
export const VI_LIMITS = { move: [0.01, 0.5], windowMs: [10_000, 1_800_000], durationMs: [10_000, 1_800_000] } as const;

export interface Trade {
  id: number;
  level: number;
  price: number;
  qty: number;
  buyAcc: number;
  sellAcc: number;
  buyOrderId: number;
  sellOrderId: number;
  taker: Side | 'auction';
  at: number;
}

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export const INTERVALS = { '10s': 10_000, '1m': 60_000, '5m': 300_000, '15m': 900_000 } as const;
export type Interval = keyof typeof INTERVALS;
const CANDLE_CAP = 3000;

export interface LevelStats {
  vwap5: number;
  vwap30: number;
  pairs5: number;
  ret1m: number;
  ret5m: number;
  ret10m: number;
  ma5: number;
  ma30: number;
  high15: number;
  low15: number;
  bbMid: number;
  bbStd: number;
  vol10m: number;
  netBuy5m: number;
  move1m: number;
  avgMove1m: number;
  spark: number[];
}

export class LevelMarket {
  book: Book;
  trades: Trade[] = []; // 최근 60분
  /** 평가가의 출처: 5분 VWAP / 중간 호가 / 지금 팔면 받는 값 / 들어간 비용 */
  valSource: 'vwap' | 'mid' | 'bid' | 'cost' = 'cost';
  /** 마감가의 근거: 경매 체결 / 30분 VWAP / 다음 규칙 */
  finalSource: string | null = null;
  last = 0;
  lastAt = 0;
  ref: number;
  bandLo = 0;
  bandHi = 0;
  viUntil = 0;
  hourHigh = 0;
  hourLow = 0;
  volume = 0; // 이벤트(개장 후) 누적
  volumeAll = 0;
  candles: Record<Interval, Candle[]> = { '10s': [], '1m': [], '5m': [], '15m': [] };
  valuation: number;
  stats: LevelStats;
  changed = true;
  constructor(public level: number) {
    this.book = new Book(level);
    this.ref = THEO[level];
    this.valuation = THEO[level];
    this.setBand();
    this.stats = {
      vwap5: 0,
      vwap30: 0,
      pairs5: 0,
      ret1m: 0,
      ret5m: 0,
      ret10m: 0,
      ma5: 0,
      ma30: 0,
      high15: 0,
      low15: 0,
      bbMid: 0,
      bbStd: 0,
      vol10m: 0,
      netBuy5m: 0,
      move1m: 0,
      avgMove1m: 0,
      spark: [],
    };
  }
  setBand() {
    this.bandLo = Math.max(1, roundToTick(this.ref * (1 - PRICE_BAND), 'up'));
    this.bandHi = roundToTick(this.ref * (1 + PRICE_BAND), 'down');
  }
  /** 화면·AI가 쓰는 대표 가격 */
  price() {
    return this.last || this.valuation;
  }
}

export interface ExchangeHost {
  settle(t: Trade, buy: Order, sell: Order): void;
  release(o: Order): void;
  orderUpdated(o: Order): void;
  traded(t: Trade): void;
  viStarted(level: number, until: number): void;
}

export type Mode = 'continuous' | 'closing' | 'closed';

/** 취소 금지 구간에도 허용하는 취소 사유 */
const SYSTEM_CANCEL = new Set(['CLOSED', 'ADMIN']);

/** 체결 묶음이 가격으로 인정되는가: 서로 다른 계정 짝 3쌍 이상 + 합계 5장 이상 */
export function qualifies(trades: Trade[]) {
  let qty = 0;
  const pairs = new Set<string>();
  for (const t of trades) {
    qty += t.qty;
    pairs.add(t.buyAcc < t.sellAcc ? `${t.buyAcc}-${t.sellAcc}` : `${t.sellAcc}-${t.buyAcc}`);
  }
  return pairs.size >= QUALIFY_PAIRS && qty >= QUALIFY_QTY;
}

export class Exchange {
  levels: LevelMarket[] = [];
  orders = new Map<number, Order>();
  /** 계정별 미체결 주문 */
  byAccount = new Map<number, Set<Order>>();
  /** 개장 전 사람 예약 주문 */
  preopen: Order[] = [];
  mode: Mode = 'continuous';
  /** 개장 후부터 이벤트 누적 거래량을 센다 */
  countVolume = false;
  orderSeq = 0;
  tradeSeq = 0;
  halted = new Set<number>();
  haltAll = false;
  /** 변동성 완화(VI): windowMs 안에 move 넘게 움직이면 durationMs 동안 단일가 매매로 멈춘다 */
  vi: ViSettings = { on: true, move: VI_MOVE, windowMs: VI_WINDOW_MS, durationMs: VI_DURATION_MS };
  indexBase = 0;
  index = 1000;
  indexHistory: { t: number; v: number }[] = [];
  supply: number[] = new Array(LEVELS).fill(0);
  finalPrices: number[] | null = null;
  /** 마감 직전: 사용자·AI의 취소와 유효기간 만료를 막는다 (운영자·종료 처리는 예외) */
  cancelFrozen = false;

  constructor(public host: ExchangeHost) {
    for (let i = 0; i < LEVELS; i++) this.levels.push(new LevelMarket(i));
  }

  nextOrderId() {
    return ++this.orderSeq;
  }

  openOrdersOf(accId: number): Set<Order> {
    let s = this.byAccount.get(accId);
    if (!s) {
      s = new Set();
      this.byAccount.set(accId, s);
    }
    return s;
  }

  isAuction(level: number, now = clock.now()) {
    return this.mode === 'closing' || this.levels[level].viUntil > now;
  }

  /** 검증과 묶음 처리가 끝난 주문을 받는다 */
  submit(o: Order, preopen = false) {
    this.orders.set(o.id, o);
    this.openOrdersOf(o.accountId).add(o);
    const lm = this.levels[o.level];
    if (preopen) {
      o.status = 'pending';
      this.preopen.push(o);
      this.host.orderUpdated(o);
      return;
    }
    o.status = 'open';
    if (this.isAuction(o.level) || this.isHalted(o.level)) {
      if (o.tif === 'ioc') return this.finish(o, 'cancelled', 'AUCTION');
      lm.book.add(o);
      this.host.orderUpdated(o);
      return;
    }
    this.match(o);
  }

  isHalted(level: number) {
    return this.haltAll || this.halted.has(level);
  }

  private match(o: Order) {
    const lm = this.levels[o.level];
    const book = lm.book;
    const opp = o.side === 'buy' ? book.asks : book.bids;
    while (o.filled < o.qty) {
      const best = opp[0];
      if (!best) break;
      if (o.side === 'buy' ? best.price > o.price : best.price < o.price) break;
      if (best.accountId === o.accountId) {
        // 자기 체결 방지: 나중 주문(들어온 주문)의 남은 수량을 취소
        this.finish(o, 'cancelled', 'SELF_TRADE');
        return;
      }
      const q = Math.min(o.qty - o.filled, best.qty - best.filled);
      const buy = o.side === 'buy' ? o : best;
      const sell = o.side === 'buy' ? best : o;
      this.execute(lm, buy, sell, best.price, q, o.side);
      if (best.filled >= best.qty) {
        book.remove(best);
        this.finish(best, 'filled');
      } else {
        book.dirty.add(best.side[0] + best.price);
        this.host.orderUpdated(best);
      }
      if (lm.viUntil > clock.now()) break; // 방금 VI가 걸림
    }
    if (o.filled >= o.qty) return this.finish(o, 'filled');
    if (o.tif === 'ioc') return this.finish(o, 'cancelled', o.type === 'market' ? 'PROTECTED' : 'IOC');
    book.add(o);
    this.host.orderUpdated(o);
  }

  private execute(lm: LevelMarket, buy: Order, sell: Order, price: number, qty: number, taker: Side | 'auction') {
    const now = clock.now();
    const t: Trade = {
      id: ++this.tradeSeq,
      level: lm.level,
      price,
      qty,
      buyAcc: buy.accountId,
      sellAcc: sell.accountId,
      buyOrderId: buy.id,
      sellOrderId: sell.id,
      taker,
      at: now,
    };
    buy.filled += qty;
    sell.filled += qty;
    buy.filledValue += price * qty;
    sell.filledValue += price * qty;
    this.host.settle(t, buy, sell);
    this.record(lm, t);
    this.host.traded(t);
    if (taker !== 'auction') this.checkVi(lm, now);
  }

  private record(lm: LevelMarket, t: Trade) {
    lm.trades.push(t);
    lm.last = t.price;
    lm.lastAt = t.at;
    lm.changed = true;
    lm.volumeAll += t.qty;
    if (this.countVolume) lm.volume += t.qty;
    lm.hourHigh = Math.max(lm.hourHigh || t.price, t.price);
    lm.hourLow = Math.min(lm.hourLow || t.price, t.price);
    for (const k of Object.keys(INTERVALS) as Interval[]) {
      const len = INTERVALS[k];
      const start = Math.floor(t.at / len) * len;
      const arr = lm.candles[k];
      const c = arr[arr.length - 1];
      if (c && c.t === start) {
        c.h = Math.max(c.h, t.price);
        c.l = Math.min(c.l, t.price);
        c.c = t.price;
        c.v += t.qty;
      } else {
        arr.push({ t: start, o: t.price, h: t.price, l: t.price, c: t.price, v: t.qty });
        if (arr.length > CANDLE_CAP) arr.splice(0, arr.length - CANDLE_CAP);
      }
    }
  }

  /**
   * VI 설정 바꾸기. 범위를 벗어난 값은 거부한다.
   * 끄면 지금 걸려 있는 VI도 바로 풀고 쌓인 주문을 한 가격에 체결한다.
   */
  setVi(p: Partial<ViSettings>): ViSettings {
    const next = { ...this.vi, ...p };
    if (typeof next.on !== 'boolean') throw new RangeError('on은 true/false여야 해요');
    const inRange = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi;
    if (!inRange(next.move, VI_LIMITS.move[0], VI_LIMITS.move[1])) throw new RangeError('VI 기준은 1~50%여야 해요');
    if (!inRange(next.windowMs, VI_LIMITS.windowMs[0], VI_LIMITS.windowMs[1])) throw new RangeError('VI 감시 시간은 10초~30분이어야 해요');
    if (!inRange(next.durationMs, VI_LIMITS.durationMs[0], VI_LIMITS.durationMs[1])) throw new RangeError('VI 정지 시간은 10초~30분이어야 해요');
    this.vi = next;
    if (!next.on && this.mode === 'continuous') {
      for (const lm of this.levels) {
        if (!lm.viUntil) continue;
        lm.viUntil = 0;
        lm.changed = true;
        if (!this.isHalted(lm.level)) this.uncross(lm.level);
      }
    }
    return this.vi;
  }

  private checkVi(lm: LevelMarket, now: number) {
    if (!this.vi.on) return;
    let lo = Infinity;
    let hi = 0;
    for (let i = lm.trades.length - 1; i >= 0; i--) {
      const t = lm.trades[i];
      if (t.at < now - this.vi.windowMs) break;
      if (t.price < lo) lo = t.price;
      if (t.price > hi) hi = t.price;
    }
    if (lo === Infinity) return;
    const p = lm.last;
    if (p > lo * (1 + this.vi.move) || p < hi * (1 - this.vi.move)) {
      lm.viUntil = now + this.vi.durationMs;
      lm.changed = true;
      this.host.viStarted(lm.level, lm.viUntil);
    }
  }

  /** 주문 종료 처리: 남은 묶음 해제 */
  finish(o: Order, status: 'filled' | 'cancelled' | 'expired', reason?: string) {
    o.status = status;
    if (reason) o.cancelReason = reason;
    this.openOrdersOf(o.accountId).delete(o);
    this.host.release(o);
    this.host.orderUpdated(o);
    // 오래된 종료 주문은 메모리에서 정리 (사람 주문 기록은 게임 쪽에 남는다)
    this.orders.delete(o.id);
  }

  /** 취소. 취소 금지 구간이면 운영자·종료 처리가 아닌 취소는 하지 않고 false를 돌려준다 */
  cancel(o: Order, reason = 'USER'): boolean {
    if (this.cancelFrozen && !SYSTEM_CANCEL.has(reason)) return false;
    if (o.status === 'pending') {
      const i = this.preopen.indexOf(o);
      if (i >= 0) this.preopen.splice(i, 1);
    } else if (o.status === 'open' && o.type === 'limit') {
      this.levels[o.level].book.remove(o);
    } else if (o.status !== 'open') return false;
    this.finish(o, 'cancelled', reason);
    return true;
  }

  /** 단일가 매매: 한 가격에 몰아서 체결 */
  uncross(level: number): number {
    const lm = this.levels[level];
    const book = lm.book;
    const ap = auctionPrice(book, lm.ref || lm.last || THEO[level]);
    if (!ap) return 0;
    const price = ap.price;
    let remaining = ap.volume;
    let bi = 0;
    let ai = 0;
    while (remaining > 0 && bi < book.bids.length && ai < book.asks.length) {
      const b = book.bids[bi];
      const a = book.asks[ai];
      if (b.price < price || a.price > price) break;
      if (b.accountId === a.accountId) {
        // 자기 체결 방지: 나중에 낸 쪽 취소
        const later = b.seq > a.seq ? b : a;
        book.remove(later);
        this.finish(later, 'cancelled', 'SELF_TRADE');
        continue;
      }
      const q = Math.min(remaining, b.qty - b.filled, a.qty - a.filled);
      this.execute(lm, b, a, price, q, 'auction');
      remaining -= q;
      if (b.filled >= b.qty) {
        book.remove(b);
        this.finish(b, 'filled');
      } else this.host.orderUpdated(b);
      if (a.filled >= a.qty) {
        book.remove(a);
        this.finish(a, 'filled');
      } else this.host.orderUpdated(a);
    }
    book.dirty.add('x');
    lm.changed = true;
    return price;
  }

  /** 개장: 예약 주문을 넣고 종목별 단일가 체결 */
  openMarket() {
    const pending = this.preopen.splice(0);
    pending.sort((a, b) => a.seq - b.seq);
    this.mode = 'continuous';
    this.countVolume = true;
    for (const o of pending) {
      o.status = 'open';
      this.levels[o.level].book.add(o);
    }
    for (let l = 0; l < LEVELS; l++) this.uncross(l);
    for (const o of pending) if (o.status === 'open') this.host.orderUpdated(o);
    this.indexBase = 0; // 개장 시점 = 1,000
    this.updateIndex(clock.now());
  }

  startClosing() {
    this.mode = 'closing';
    for (const lm of this.levels) lm.changed = true;
  }

  /**
   * 마감: 종목별 단일가 체결 뒤 모든 미체결 주문 취소. 최종 평가가 반환.
   * 마감 단일가는 그 체결이 인정 조건(서로 다른 3쌍 + 5장)을 채울 때만 쓰고,
   * 아니면 인정되는 30분 VWAP, 그것도 없으면 평가가 규칙을 따른다. 낮은 단계부터 차례로 정한다.
   */
  close(): number[] {
    const prices: number[] = [];
    const now = clock.now();
    for (let l = 0; l < LEVELS; l++) {
      const lm = this.levels[l];
      const before = lm.trades.length;
      const p = this.uncross(l);
      let price = p && qualifies(lm.trades.slice(before)) ? p : 0;
      lm.finalSource = 'auction';
      if (!price) {
        price = Math.round(this.qualifiedVwap(lm, 30 * 60_000, now));
        lm.finalSource = 'vwap30';
      }
      if (!price) {
        price = this.valuationOf(lm, now);
        lm.finalSource = lm.valSource;
      }
      prices.push(price);
      lm.valuation = price; // 다음 단계의 대체 평가가 이 값을 쓴다
    }
    this.mode = 'closed';
    for (const o of [...this.orders.values()]) if (o.status === 'open' || o.status === 'pending') this.cancel(o, 'CLOSED');
    this.finalPrices = prices;
    for (let l = 0; l < LEVELS; l++) this.levels[l].valuation = prices[l];
    return prices;
  }

  expectedClose(level: number) {
    const lm = this.levels[level];
    return auctionPrice(lm.book, lm.ref)?.price ?? 0;
  }

  /** 1초마다: VI 종료, 만료, 통계 */
  tick(now: number) {
    for (const lm of this.levels) {
      if (lm.viUntil && lm.viUntil <= now && this.mode === 'continuous') {
        lm.viUntil = 0;
        this.uncross(lm.level);
        lm.changed = true;
      }
    }
    // 취소 금지 구간에는 유효기간 만료도 미룬다 (만료를 이용한 마지막 순간 취소를 막기 위해)
    if (this.cancelFrozen) return;
    for (const set of this.byAccount.values()) {
      for (const o of set) {
        if (o.expiresAt && o.expiresAt <= now && (o.status === 'open' || o.status === 'pending')) {
          if (o.status === 'open') this.levels[o.level].book.remove(o);
          else {
            const i = this.preopen.indexOf(o);
            if (i >= 0) this.preopen.splice(i, 1);
          }
          this.finish(o, 'expired');
        }
      }
    }
  }

  vwap(lm: LevelMarket, windowMs: number, now = clock.now()) {
    let v = 0;
    let q = 0;
    for (let i = lm.trades.length - 1; i >= 0; i--) {
      const t = lm.trades[i];
      if (t.at < now - windowMs) break;
      v += t.price * t.qty;
      q += t.qty;
    }
    return q ? v / q : 0;
  }

  /** 인정 조건(서로 다른 계정 3쌍 이상 + 합계 5장 이상)을 채우는 구간의 VWAP. 못 채우면 0 */
  qualifiedVwap(lm: LevelMarket, windowMs: number, now = clock.now()) {
    const from = now - windowMs;
    let i = lm.trades.length;
    while (i > 0 && lm.trades[i - 1].at >= from) i--;
    const win = lm.trades.slice(i);
    if (!qualifies(win)) return 0;
    let v = 0;
    let q = 0;
    for (const t of win) {
      v += t.price * t.qty;
      q += t.qty;
    }
    return v / q;
  }

  /**
   * 평가가 (첫 번째로 성립하는 값):
   * 1. 인정되는 5분 VWAP (서로 다른 계정 3쌍 + 5장)
   * 2. 중간 호가 (최고 사자와 최저 파자 차이 10% 이하)
   * 3. 지금 팔면 받는 값 = 최고 사자 가격 − 수수료
   * 4. 사는 사람도 없으면 실제로 들어간 비용 = 아래 단계 평가가 + 강화비 (+0은 중고 매입가)
   *    팔 수 없는 고강 카드가 이론가로 부풀려져 운 한 번에 순위가 뒤집히지 않게 한다.
   */
  valuationOf(lm: LevelMarket, now: number): number {
    if (this.finalPrices) return this.finalPrices[lm.level];
    const q5 = this.qualifiedVwap(lm, 5 * 60_000, now);
    if (q5) {
      lm.valSource = 'vwap';
      return Math.round(q5);
    }
    const b = lm.book.bestBid();
    const a = lm.book.bestAsk();
    if (b && a && (a - b) / b <= 0.1) {
      lm.valSource = 'mid';
      return Math.round((a + b) / 2);
    }
    if (b) {
      lm.valSource = 'bid';
      return Math.max(1, b - fee(b));
    }
    lm.valSource = 'cost';
    return this.costFloor(lm.level);
  }

  /** 사는 사람이 없을 때의 평가: 아래 단계 평가가 + 강화비 (이론가의 80%를 넘지 않음) */
  costFloor(level: number): number {
    if (level === 0) return DEALER_PRICE;
    const below = this.levels[level - 1].valuation || this.costFloor(level - 1);
    return Math.round(Math.min(below + ENHANCE_COST[level - 1], THEO[level] * 0.8));
  }

  /**
   * 정각: 기준가 = 직전 30분의 인정되는 VWAP(서로 다른 3쌍 + 5장), 가격 제한폭 갱신.
   * 인정되지 않으면 직전 기준가를 이어 쓴다. 두 계정이 상한가로 1장씩 주고받아 제한폭을 끌어올리는 것을 막는다.
   */
  resetReference(now: number) {
    for (const lm of this.levels) {
      const v = this.qualifiedVwap(lm, 30 * 60_000, now);
      if (v) lm.ref = roundToTick(v);
      else if (!lm.ref) lm.ref = lm.last || THEO[lm.level];
      lm.setBand();
      lm.hourHigh = 0;
      lm.hourLow = 0;
      lm.changed = true;
    }
  }

  updateStats(now: number) {
    for (const lm of this.levels) {
      // 60분 넘은 체결 정리
      let cut = 0;
      while (cut < lm.trades.length && lm.trades[cut].at < now - 60 * 60_000) cut++;
      if (cut) lm.trades.splice(0, cut);
      const s = lm.stats;
      s.vwap5 = this.vwap(lm, 5 * 60_000, now);
      s.vwap30 = this.vwap(lm, 30 * 60_000, now);
      const pairs = new Set<string>();
      let vol10 = 0;
      let net = 0;
      for (let i = lm.trades.length - 1; i >= 0; i--) {
        const t = lm.trades[i];
        if (t.at < now - 10 * 60_000) break;
        vol10 += t.qty;
        if (t.at >= now - 5 * 60_000) {
          pairs.add(t.buyAcc < t.sellAcc ? `${t.buyAcc}-${t.sellAcc}` : `${t.sellAcc}-${t.buyAcc}`);
          if (t.taker === 'buy') net += t.qty;
          else if (t.taker === 'sell') net -= t.qty;
        }
      }
      s.pairs5 = pairs.size;
      s.vol10m = vol10;
      s.netBuy5m = net;
      const m = lm.candles['1m'];
      const p = lm.price();
      const closeAgo = (min: number) => {
        const t = now - min * 60_000;
        for (let i = m.length - 1; i >= 0; i--) if (m[i].t <= t) return m[i].c;
        return 0;
      };
      const ret = (min: number) => {
        const c = closeAgo(min);
        return c ? p / c - 1 : 0;
      };
      s.ret1m = ret(1);
      s.ret5m = ret(5);
      s.ret10m = ret(10);
      const closes = (n: number) => {
        const out: number[] = [];
        const startT = Math.floor(now / 60_000) * 60_000;
        let j = m.length - 1;
        let lastC = p;
        for (let k = 0; k < n; k++) {
          const t = startT - k * 60_000;
          while (j >= 0 && m[j].t > t) j--;
          if (j >= 0 && m[j].t === t) lastC = m[j].c;
          else if (j >= 0) lastC = m[j].c;
          out.push(lastC);
        }
        return out.reverse();
      };
      const c60 = closes(60);
      s.spark = c60;
      const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
      s.ma5 = avg(c60.slice(-5));
      s.ma30 = avg(c60.slice(-30));
      const last20 = c60.slice(-20);
      s.bbMid = avg(last20);
      s.bbStd = Math.sqrt(avg(last20.map((x) => (x - s.bbMid) ** 2)));
      const last15 = c60.slice(-15);
      s.high15 = Math.max(...last15);
      s.low15 = Math.min(...last15);
      const moves = [];
      for (let k = 1; k < c60.length; k++) moves.push(Math.abs(c60[k] / c60[k - 1] - 1));
      s.move1m = moves[moves.length - 1] ?? 0;
      s.avgMove1m = avg(moves) || 0.001;
      const val = this.valuationOf(lm, now);
      if (val !== lm.valuation) lm.changed = true;
      lm.valuation = val;
    }
  }

  updateSupply(supply: number[]) {
    this.supply = supply;
  }

  updateIndex(now: number) {
    let cap = 0;
    for (let l = 0; l < LEVELS; l++) cap += this.supply[l] * this.levels[l].valuation;
    if (!this.indexBase && cap > 0) this.indexBase = cap;
    this.index = this.indexBase ? Math.round((cap / this.indexBase) * 1000 * 10) / 10 : 1000;
    const t = Math.floor(now / 60_000) * 60_000;
    const last = this.indexHistory[this.indexHistory.length - 1];
    if (last && last.t === t) last.v = this.index;
    else {
      this.indexHistory.push({ t, v: this.index });
      if (this.indexHistory.length > 1500) this.indexHistory.shift();
    }
  }

  indexChange(now: number) {
    const t = now - 60 * 60_000;
    let base = this.indexHistory[0]?.v ?? this.index;
    for (const h of this.indexHistory) {
      if (h.t <= t) base = h.v;
      else break;
    }
    return base ? this.index / base - 1 : 0;
  }

  ticker(level: number, now: number) {
    const lm = this.levels[level];
    const price = lm.last || lm.valuation;
    const noTrade = !lm.lastAt || now - lm.lastAt > 30 * 60_000;
    return {
      level,
      price,
      valuation: lm.valuation,
      ref: lm.ref,
      changePct: lm.ref ? price / lm.ref - 1 : 0,
      volume: lm.volume,
      bid: lm.book.bestBid(),
      ask: lm.book.bestAsk(),
      high: lm.hourHigh,
      low: lm.hourLow,
      bandLo: lm.bandLo,
      bandHi: lm.bandHi,
      viUntil: lm.viUntil > now ? lm.viUntil : 0,
      atHigh: lm.last >= lm.bandHi,
      atLow: lm.last > 0 && lm.last <= lm.bandLo,
      noTrade,
      lastAt: lm.lastAt,
      halted: this.isHalted(level),
      expected: this.mode === 'closing' ? this.expectedClose(level) : 0,
      tick: tickSize(price),
      spark: lm.stats.spark.filter((_, i) => i % 3 === 2 || i === lm.stats.spark.length - 1),
    };
  }
}
