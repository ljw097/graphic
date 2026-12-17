export const won = (n: number | null | undefined) => (n == null || !isFinite(n) ? '–' : Math.round(n).toLocaleString('ko-KR'));
export const gold = (n: number | null | undefined) => `${won(n)} G`;
export const pct = (x: number | null | undefined, digits = 1) => {
  if (x == null || !isFinite(x)) return '–';
  const v = x * 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`;
};
export const arrow = (x: number) => (x > 0.00005 ? '▲' : x < -0.00005 ? '▼' : '–');
export const dir = (x: number) => (x > 0.00005 ? 'up' : x < -0.00005 ? 'down' : '');

export function hms(ms: number) {
  ms = Math.max(0, ms);
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${p(h)}:${p(m)}:${p(ss)}` : `${p(m)}:${p(ss)}`;
}
export function mss(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
export function clock(t: number) {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
export function ago(ms: number) {
  if (ms < 5000) return '방금';
  if (ms < 60_000) return `${Math.floor(ms / 1000)}초 전`;
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}분 전`;
  return `${Math.floor(ms / 3_600_000)}시간 전`;
}
/** 큰 금액 짧게: 2,507,340 → 250.7만 */
export function short(n: number) {
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(n >= 1e9 ? 0 : 1)}억`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(n >= 1e6 ? 0 : 1)}만`;
  return won(n);
}

export const GRADES = [
  { id: 'common', name: '일반', from: 0, to: 4 },
  { id: 'rare_g', name: '고급', from: 5, to: 9 },
  { id: 'rare', name: '희귀', from: 10, to: 14 },
  { id: 'hero', name: '영웅', from: 15, to: 17 },
  { id: 'legend', name: '전설', from: 18, to: 19 },
  { id: 'myth', name: '신화', from: 20, to: 20 },
] as const;
export type GradeId = (typeof GRADES)[number]['id'];
export const gradeOf = (level: number) => GRADES.find((g) => level >= g.from && level <= g.to) ?? GRADES[level > 20 ? 5 : 0];
export const GRADE_COLOR: Record<GradeId, string> = {
  common: '#8A8F98',
  rare_g: '#2F9E6B',
  rare: '#3B6FE0',
  hero: '#8B5CF6',
  legend: '#E8833A',
  myth: '#C9A227',
};
export const gradeColor = (level: number) => GRADE_COLOR[gradeOf(level).id];
/** 글자에 쓰는 등급색: 본문색 쪽으로 당겨 밝은·어두운 테마 모두 4.5:1 이상 */
export const gradeInk = (level: number) => `color-mix(in srgb, ${gradeColor(level)} 60%, var(--text))`;

export function tickSize(price: number) {
  if (price < 1_000) return 1;
  if (price < 10_000) return 5;
  if (price < 100_000) return 10;
  if (price < 1_000_000) return 50;
  if (price < 10_000_000) return 100;
  return 1_000;
}
export function stepTick(price: number, n: number) {
  let p = price;
  for (let i = 0; i < Math.abs(n); i++) {
    const t = n > 0 ? tickSize(p) : tickSize(Math.max(1, p - 1));
    p = Math.max(1, p + Math.sign(n) * t);
  }
  return p;
}
export function roundTick(p: number) {
  const t = tickSize(p);
  return Math.max(1, Math.round(p / t) * t);
}
export const fee = (amount: number) => (amount <= 0 ? 0 : Math.max(1, Math.round(amount * 0.0025)));

/** 성공 확률 색: 70% 이상 기본, 50~69% 주황, 50% 미만 빨강 */
export const oddsTone = (p: number) => (p >= 0.7 ? '' : p >= 0.5 ? 'odds-mid' : 'odds-low');

/** 등락: '▲ 4.2%' / '▼ 1.0%' (홈·거래 목록·관리자 모두 이 함수로) */
export function chg(x: number | null | undefined, digits = 1) {
  if (x == null || !isFinite(x)) return '–';
  const v = Math.abs(x * 100).toFixed(digits);
  if (Number(v) === 0) return `– ${v}%`;
  return `${x > 0 ? '▲' : '▼'} ${v}%`;
}
/** 비중·비율: 부호 없이 '42.3%' */
export function share(x: number | null | undefined, digits = 1) {
  if (x == null || !isFinite(x)) return '–';
  return `${(x * 100).toFixed(digits)}%`;
}

/** 화면 문구 사전 (R1: 매수·매도 용어 통일. 문구는 여기서만 가져온다) */
export const T = {
  buy: '매수',
  sell: '매도',
  goBuy: (lv: number) => `+${lv} 매수하기`,
  goSell: (lv: number) => `+${lv} 매도하기`,
  bought: '매수했어요',
  sold: '매도했어요',
  market: '시장가',
  limit: '지정가',
  bids: '매수 호가',
  asks: '매도 호가',
} as const;

// ── 아이템 ──
export type ItemId = 'thermal' | 'cooler' | 'scrap';
export const ITEM_NAMES: Record<ItemId, string> = { thermal: '서멀 그리스', cooler: '쿨러', scrap: '부품 조각' };
export const ITEM_SHORT: Record<ItemId, string> = { thermal: '그리스', cooler: '쿨러', scrap: '조각' };
export const ITEM_KIND: Record<ItemId, string> = { thermal: '확률 아이템', cooler: '보호 아이템', scrap: '재료' };
/** 강화할 카드 단계별 그리스 사용량 (서버 rules.ts와 같음) */
export const thermalUse = (level: number) => (level <= 9 ? 1 : level <= 14 ? 2 : level <= 17 ? 3 : 5);
export const scrapDrop = (level: number) => (level <= 9 ? 0 : level <= 14 ? 1 : level <= 17 ? 2 : 3);
export const appliedP = (p: number, thermal: boolean) => (thermal ? Math.min(0.95, Math.round((p + 0.05) * 1e4) / 1e4) : p);

/** 숫자 칸 입력을 정수로: 숫자가 아닌 글자는 버리고, 비면 0 (bind:value는 글자로 저장해 '5'+1 → '51'이 됐다) */
export function toInt(v: string | number | null | undefined) {
  const n = parseInt(String(v ?? '').replace(/[^0-9]/g, ''), 10);
  return Number.isFinite(n) ? n : 0;
}
