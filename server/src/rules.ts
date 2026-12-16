// 게임 규칙 (기획서 1번 탭). 이벤트 중에는 바뀌지 않는다.

export const LEVELS = 21; // +0 ~ +20
export const MAX_LEVEL = 20;

/** +n → +n+1 성공 확률 */
export const ENHANCE_P = [
  0.95, 0.92, 0.89, 0.86, 0.83, 0.8, 0.76, 0.72, 0.68, 0.64, 0.6, 0.55, 0.5, 0.45, 0.4, 0.35, 0.3, 0.25, 0.2,
  0.15,
];

/** +n → +n+1 강화 비용 (G) */
export const ENHANCE_COST = [
  20, 30, 40, 50, 80, 110, 150, 210, 300, 410, 580, 810, 1130, 1590, 2220, 3110, 4360, 6100, 8540, 11950,
];

/** 이론가 V(n+1) = (V(n) + c(n)) / p(n), V0 = 100 (기획서 표 값) */
export const THEO = [
  100, 130, 170, 240, 330, 500, 760, 1200, 1950, 3310, 5820, 10660, 20850, 43970, 101230, 258640, 747840,
  2507340, 10053780, 50311590, 335490300,
];

export const FEE_RATE = 0.0025;
export const fee = (amount: number) => (amount <= 0 ? 0 : Math.max(1, Math.round(amount * FEE_RATE)));

export const POWER_MAX = 10;
export const POWER_REGEN_MS = 45_000;

export const START_GOLD = 10_000;
export const START_CARDS = 10;
export const HOURLY_BONUS = 500;
export const HOURLY_BONUS_MAX = 5;
export const DEALER_PRICE = 50;
export const DEALER_LIMIT = 300;

export const ORDER_LIMIT_PER_LEVEL = 20;
export const ORDER_LIMIT_TOTAL = 100;
export const PRICE_BAND = 0.3;
export const VI_MOVE = 0.1;
export const VI_WINDOW_MS = 120_000;
export const VI_DURATION_MS = 120_000;
export const MARKET_PROTECT = 0.05;

/**
 * 가격으로 인정하는 체결 묶음의 조건. 평가가(5분 VWAP)·기준가(30분 VWAP)·마감가 모두에 쓴다.
 * 서로 다른 계정 짝이 3쌍 이상이고, 합계 5장 이상일 때만 그 가격을 믿는다.
 */
export const QUALIFY_PAIRS = 3;
export const QUALIFY_QTY = 5;
/** 마감 직전 취소 금지 구간 */
export const CANCEL_FREEZE_MS = 60_000;
/** 실제 마감 시각을 명목 마감 뒤 0~이 값 사이에서 무작위로 정한다 (랜덤 엔드) */
export const RANDOM_END_MAX_MS = 30_000;

export function tickSize(price: number): number {
  if (price < 1_000) return 1;
  if (price < 10_000) return 5;
  if (price < 100_000) return 10;
  if (price < 1_000_000) return 50;
  if (price < 10_000_000) return 100;
  return 1_000;
}

export const isOnTick = (price: number) => Number.isInteger(price) && price > 0 && price % tickSize(price) === 0;

export function roundToTick(price: number, mode: 'down' | 'up' | 'near' = 'near'): number {
  if (price < 1) return 1;
  const t = tickSize(price);
  const f = mode === 'down' ? Math.floor : mode === 'up' ? Math.ceil : Math.round;
  let p = f(price / t) * t;
  // 경계(예: 999 → 1,000)에서 호가 단위가 바뀌는 경우 재보정
  const t2 = tickSize(p);
  if (t2 !== t) p = f(p / t2) * t2;
  return Math.max(1, p);
}

export const stepTick = (price: number, n: number) => {
  let p = price;
  const dir = Math.sign(n);
  for (let i = 0; i < Math.abs(n); i++) {
    const t = dir > 0 ? tickSize(p) : tickSize(Math.max(1, p - 1));
    p = Math.max(1, p + dir * t);
  }
  return p;
};

export type Grade = 'common' | 'rare_g' | 'rare' | 'hero' | 'legend' | 'myth';
export function grade(level: number): Grade {
  if (level <= 4) return 'common';
  if (level <= 9) return 'rare_g';
  if (level <= 14) return 'rare';
  if (level <= 17) return 'hero';
  if (level <= 19) return 'legend';
  return 'myth';
}

export const symbol = (level: number) => `GP${String(level).padStart(2, '0')}`;

export function publicRules() {
  return {
    levels: LEVELS,
    enhance: ENHANCE_P.map((p, i) => ({ from: i, to: i + 1, p, cost: ENHANCE_COST[i], theo: THEO[i + 1] })),
    theo: THEO,
    feeRate: FEE_RATE,
    power: { max: POWER_MAX, regenMs: POWER_REGEN_MS },
    start: { gold: START_GOLD, cards: START_CARDS },
    hourlyBonus: { amount: HOURLY_BONUS, max: HOURLY_BONUS_MAX },
    dealer: { price: DEALER_PRICE, limit: DEALER_LIMIT },
    ticks: [
      [0, 1],
      [1_000, 5],
      [10_000, 10],
      [100_000, 50],
      [1_000_000, 100],
      [10_000_000, 1_000],
    ],
    band: PRICE_BAND,
    vi: { move: VI_MOVE, windowMs: VI_WINDOW_MS, durationMs: VI_DURATION_MS },
    orderLimits: { perLevel: ORDER_LIMIT_PER_LEVEL, total: ORDER_LIMIT_TOTAL },
  };
}
