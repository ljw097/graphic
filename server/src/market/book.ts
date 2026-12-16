// 종목 하나의 호가창. 가격-시간 우선.
export type Side = 'buy' | 'sell';
export type OrderType = 'market' | 'limit';
export type Tif = 'end' | '1h' | '10m' | 'ioc';
export type OrderStatus = 'open' | 'filled' | 'cancelled' | 'expired' | 'pending';

export interface Order {
  id: number;
  accountId: number;
  level: number;
  side: Side;
  type: OrderType;
  price: number; // 지정가 (시장가는 보호 가격)
  qty: number;
  filled: number;
  /** 체결된 금액 합 (평균 체결가 계산용) */
  filledValue: number;
  status: OrderStatus;
  tif: Tif;
  expiresAt: number;
  createdAt: number;
  seq: number;
  /** 사자 주문에 아직 묶여 있는 골드 */
  reservedGold: number;
  clientKey?: string;
  cancelReason?: string;
}

const cmpBid = (a: Order, b: Order) => b.price - a.price || a.seq - b.seq;
const cmpAsk = (a: Order, b: Order) => a.price - b.price || a.seq - b.seq;

function insertSorted(arr: Order[], o: Order, cmp: (a: Order, b: Order) => number) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cmp(arr[mid], o) <= 0) lo = mid + 1;
    else hi = mid;
  }
  arr.splice(lo, 0, o);
}

export class Book {
  bids: Order[] = [];
  asks: Order[] = [];
  /** 변경된 가격 (방송용) */
  dirty = new Set<string>();
  constructor(public level: number) {}

  add(o: Order) {
    if (o.side === 'buy') insertSorted(this.bids, o, cmpBid);
    else insertSorted(this.asks, o, cmpAsk);
    this.dirty.add(o.side[0] + o.price);
  }
  remove(o: Order) {
    const arr = o.side === 'buy' ? this.bids : this.asks;
    const i = arr.indexOf(o);
    if (i >= 0) arr.splice(i, 1);
    this.dirty.add(o.side[0] + o.price);
  }
  bestBid() {
    return this.bids[0]?.price ?? 0;
  }
  bestAsk() {
    return this.asks[0]?.price ?? 0;
  }
  mid() {
    const b = this.bestBid();
    const a = this.bestAsk();
    return b && a ? (a + b) / 2 : 0;
  }
  depth(side: Side, levels: number) {
    const arr = side === 'buy' ? this.bids : this.asks;
    const out: [number, number][] = [];
    for (const o of arr) {
      const rem = o.qty - o.filled;
      if (rem <= 0) continue;
      const last = out[out.length - 1];
      if (last && last[0] === o.price) last[1] += rem;
      else {
        if (out.length >= levels) break;
        out.push([o.price, rem]);
      }
    }
    return out;
  }
  qtyAt(side: Side, price: number) {
    let q = 0;
    for (const o of side === 'buy' ? this.bids : this.asks) if (o.price === price) q += o.qty - o.filled;
    return q;
  }
}

/**
 * 단일가 결정: 체결량 최대 → 불균형 최소 → 기준가에 가까운 가격
 */
export function auctionPrice(book: Book, ref: number): { price: number; volume: number } | null {
  if (!book.bids.length || !book.asks.length || book.bestBid() < book.bestAsk()) return null;
  const prices = new Set<number>();
  for (const o of book.bids) prices.add(o.price);
  for (const o of book.asks) prices.add(o.price);
  let best: { price: number; volume: number; imb: number; dist: number } | null = null;
  for (const p of prices) {
    let buy = 0;
    let sell = 0;
    for (const o of book.bids) if (o.price >= p) buy += o.qty - o.filled;
    for (const o of book.asks) if (o.price <= p) sell += o.qty - o.filled;
    const volume = Math.min(buy, sell);
    if (volume <= 0) continue;
    const imb = Math.abs(buy - sell);
    const dist = Math.abs(p - ref);
    if (
      !best ||
      volume > best.volume ||
      (volume === best.volume && imb < best.imb) ||
      (volume === best.volume && imb === best.imb && dist < best.dist)
    )
      best = { price: p, volume, imb, dist };
  }
  return best ? { price: best.price, volume: best.volume } : null;
}
