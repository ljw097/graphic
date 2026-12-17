// 전역 화면 상태
import { api } from './api';

export interface Ticker {
  level: number;
  price: number;
  valuation: number;
  ref: number;
  changePct: number;
  volume: number;
  bid: number;
  ask: number;
  high: number;
  low: number;
  bandLo: number;
  bandHi: number;
  viUntil: number;
  atHigh: boolean;
  atLow: boolean;
  noTrade: boolean;
  lastAt: number;
  halted: boolean;
  expected: number;
  tick: number;
  spark: number[];
  flash?: 'up' | 'down' | '';
  flashAt?: number;
}

export interface EventInfo {
  phase: 'presim' | 'lobby' | 'open' | 'closing' | 'closed';
  now: number;
  t0: number;
  endsAt: number;
  closingAt: number;
  /** 이 시각부터 주문을 취소할 수 없음 (마감 1분 전) */
  cancelFreezeAt?: number;
  /** 실제 마감은 endsAt 뒤 0~이 값(ms) 사이 무작위 */
  randomEndMaxMs?: number;
  /** 실제 마감 시각 (종료 뒤에만) */
  closedAt?: number | null;
  lobbyAt: number;
  seedHash: string | null;
  seed: string | null;
  halted: boolean;
  dealerPaused: boolean;
  hourMs: number;
}

export interface Items {
  thermal: number;
  cooler: number;
  scrap: number;
}

export interface Balance {
  gold: number;
  goldRes: number;
  cards: number[];
  cardsRes: number[];
  total: number;
  items?: Items;
  /** 테스트 계정 기능 (운영자가 켬) */
  test?: TestFlags | null;
}
export interface TestFlags {
  gold: boolean;
  sure: boolean;
  power: boolean;
  items: boolean;
}

export interface BoxInfo {
  round: number;
  gold: number;
  item: 'thermal' | 'cooler' | 'scrap' | null;
  at: number;
  opened: boolean;
}

export interface Power {
  power: number;
  nextMs: number;
  max: number;
  at: number;
}

export interface FeedItem {
  kind: string;
  text: string;
  level?: number;
  at: number;
}

export const app = $state({
  ready: false,
  authed: false,
  offset: 0,
  now: Date.now(),
  event: null as EventInfo | null,
  me: null as { id: number; nickname: string } | null,
  bal: null as Balance | null,
  power: null as Power | null,
  summary: null as any,
  tickers: [] as Ticker[],
  index: 1000,
  indexChange: 0,
  rank: null as any,
  rankAt: 0,
  connected: true,
  polling: false,
  pendingOrders: 0,
  feedQueue: [] as FeedItem[],
  holdFeed: false,
  toast: null as { id: number; text: string; kind: string } | null,
  rules: null as any,
  goldDelta: null as { id: number; amount: number } | null,
  /** 정지 안내 (서 있으면 모든 화면 위에 전체 화면 안내) */
  suspended: null as { reason: string; at: number } | null,
  /** 아직 열지 않은 정각 상자 */
  box: null as BoxInfo | null,
  /** 강화 연출 중 (정각 상자 도착을 미룸) */
  fxBusy: false,
  /** 하단 탭 보관함 아이콘 배지 (조각 떨어짐) */
  vaultBadge: null as { id: number; n: number } | null,
  lastSubscribed: 0,
  /** 입장 뒤 계정 설정까지 받아 온 상태 (사용 안내 자동 표시 판단용) */
  sessionReady: false,
});

let toastId = 0;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function toast(text: string, kind: 'info' | 'error' | 'success' = 'info') {
  app.toast = { id: ++toastId, text, kind };
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (app.toast = null), 2400);
}

export const serverNow = () => Date.now() + app.offset;

/** 마감 1분 전부터는 주문 취소가 막힌다 */
export function cancelFrozen() {
  const ev = app.event;
  return !!ev && ev.phase === 'closing' && ev.cancelFreezeAt !== undefined && serverNow() >= ev.cancelFreezeAt;
}

export async function syncTime() {
  const t1 = Date.now();
  const { now } = await api<{ now: number }>('/time', { auth: false });
  const t2 = Date.now();
  app.offset = now - (t1 + t2) / 2;
}

export async function loadEvent() {
  app.event = await api<EventInfo>('/event', { auth: false });
}

export async function loadSummary() {
  const s = await api('/me/summary');
  app.summary = s;
  app.bal = { gold: s.gold, goldRes: s.goldRes, cards: s.cards, cardsRes: s.cardsRes, total: s.total, items: s.items, test: s.test ?? null };
  app.power = { ...s.power, at: Date.now() };
  app.pendingOrders = s.pendingOrders;
  if (s.rank) app.rank = s.rank;
  return s;
}

export async function loadTickers() {
  const t = await api('/market/tickers');
  applyTickers(t, true);
}

export function applyTickers(d: any, full = false) {
  if (typeof d.index === 'number') {
    app.index = d.index;
    app.indexChange = d.indexChange;
  }
  if (full || !app.tickers.length) {
    if (d.tickers.length === 21) app.tickers = d.tickers.map((t: Ticker) => ({ ...t, flash: '' }));
    return;
  }
  for (const t of d.tickers as Ticker[]) {
    const old = app.tickers[t.level];
    let flash: Ticker['flash'] = old?.flash ?? '';
    let flashAt = old?.flashAt ?? 0;
    if (old && t.lastAt !== old.lastAt && t.price !== old.price && Date.now() - flashAt > 1000) {
      flash = t.price > old.price ? 'up' : 'down';
      flashAt = Date.now();
    }
    app.tickers[t.level] = { ...t, flash, flashAt };
  }
}

/** 기기 타이머로 전력 추정 (서버 값으로 보정) */
export function powerNow(): { power: number; nextMs: number; max: number } {
  const p = app.power;
  if (!p) return { power: 0, nextMs: 0, max: 10 };
  if (p.power >= p.max) return { power: p.max, nextMs: 0, max: p.max };
  void app.now; // 1초마다 다시 계산되도록 의존
  const regen = app.rules?.power?.regenMs ?? 45_000;
  let power = p.power;
  let next = p.nextMs - (Date.now() - p.at);
  while (next <= 0 && power < p.max) {
    power++;
    next += regen;
  }
  return { power, nextMs: power >= p.max ? 0 : next, max: p.max };
}

export function available(level: number) {
  return app.bal?.cards[level] ?? 0;
}
export function holding(level: number) {
  return (app.bal?.cards[level] ?? 0) + (app.bal?.cardsRes[level] ?? 0);
}
export function items(): Items {
  return app.bal?.items ?? { thermal: 0, cooler: 0, scrap: 0 };
}
export function phase() {
  return app.event?.phase ?? 'lobby';
}

/** 서버 응답의 balance 로 잔고를 바로 맞춘다 */
export function setBalance(b: any) {
  if (!b) return;
  app.bal = { ...app.bal!, ...b };
}
