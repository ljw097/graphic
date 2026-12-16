// 매칭 엔진: 21개 종목의 호가창, 연속 매매, 단일가(개장·VI·마감), 시세 통계.
// 주문을 낸 주체가 사람인지 AI인지 구분하지 않는다.
import { Book, auctionPrice, type Order, type Side } from './book.ts';
import {
  LEVELS,
  THEO,
  PRICE_BAND,
  VI_MOVE,
  VI_WINDOW_MS,
  VI_DURATION_MS,
  roundToTick,
  tickSize,
} from '../rules.ts';
import { clock } from '../clock.ts';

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
  indexBase = 0;
  index = 1000;
  indexHistory: { t: number; v: number }[] = [];
  supply: number[] = new Array(LEVELS).fill(0);
  finalPrices: number[] | null = null;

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

  private checkVi(lm: LevelMarket, now: number) {
    let lo = Infinity;
    let hi = 0;
    for (let i = lm.trades.length - 1; i >= 0; i--) {
      const t = lm.trades[i];
      if (t.at < now - VI_WINDOW_MS) break;
      if (t.price < lo) lo = t.price;
      if (t.price > hi) hi = t.price;
    }
    if (lo === Infinity) return;
    const p = lm.last;
    if (p > lo * (1 + VI_MOVE) || p < hi * (1 - VI_MOVE)) {
      lm.viUntil = now + VI_DURATION_MS;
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

  cancel(o: Order, reason = 'USER') {
    if (o.status === 'pending') {
      const i = this.preopen.indexOf(o);
      if (i >= 0) this.preopen.splice(i, 1);
    } else if (o.status === 'open' && o.type === 'limit') {
      this.levels[o.level].book.remove(o);
    } else if (o.status !== 'open') return;
    this.finish(o, 'cancelled', reason);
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

  /** 마감: 종목별 단일가 체결 뒤 모든 미체결 주문 취소. 최종 평가가 반환 */
  close(): number[] {
    const prices: number[] = [];
    for (let l = 0; l < LEVELS; l++) {
      const lm = this.levels[l];
      const p = this.uncross(l);
      if (p) prices.push(p);
      else {
        const v30 = this.vwap(lm, 30 * 60_000);
        prices.push(v30 || this.valuationOf(lm, clock.now()));
      }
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

  /** 평가가: 5분 VWAP(서로 다른 계정 3쌍 이상) → 중간 호가(차이 10% 이하) → 30분 내 마지막 체결가 → 이론가 80% */
  valuationOf(lm: LevelMarket, now: number): number {
    if (this.finalPrices) return this.finalPrices[lm.level];
    const s = lm.stats;
    if (s.pairs5 >= 3 && s.vwap5) return Math.round(s.vwap5);
    const b = lm.book.bestBid();
    const a = lm.book.bestAsk();
    if (b && a && (a - b) / b <= 0.1) return Math.round((a + b) / 2);
    if (lm.last && now - lm.lastAt <= 30 * 60_000) return lm.last;
    return Math.round(THEO[lm.level] * 0.8);
  }

  /** 정각: 기준가 = 직전 30분 VWAP, 가격 제한폭 갱신 */
  resetReference(now: number) {
    for (const lm of this.levels) {
      const v = this.vwap(lm, 30 * 60_000, now);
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
