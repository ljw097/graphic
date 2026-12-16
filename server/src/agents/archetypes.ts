// AI 트레이더 성향 24종 (기획서 3번 탭)
export type ArchId =
  | 'mm_safe'
  | 'mm_fast'
  | 'dip'
  | 'arb'
  | 'pair'
  | 'value'
  | 'assembler'
  | 'mom'
  | 'trend'
  | 'breakout'
  | 'imbalance'
  | 'meanrev'
  | 'band'
  | 'contrarian'
  | 'noise'
  | 'fomo'
  | 'panic'
  | 'gambler'
  | 'rumor'
  | 'scalper'
  | 'whale'
  | 'longhold'
  | 'collector'
  | 'adaptive';

export type Family = 'liquidity' | 'value' | 'trend' | 'contra' | 'noise' | 'inst';

export interface ArchDef {
  id: ArchId;
  name: string;
  family: Family;
  count: number;
  capital: number;
  periodSec: number;
  levels: [number, number];
  /** 미체결 주문 수명 (초) */
  lifeSec: number;
  /** 행동 편향 적용 대상 */
  biased: boolean;
}

export const ARCHETYPES: ArchDef[] = [
  { id: 'mm_safe', name: '보수적 시장조성자', family: 'liquidity', count: 30, capital: 200_000, periodSec: 2, levels: [0, 12], lifeSec: 30, biased: false },
  { id: 'mm_fast', name: '공격적 시장조성자', family: 'liquidity', count: 16, capital: 100_000, periodSec: 1, levels: [0, 9], lifeSec: 10, biased: false },
  { id: 'dip', name: '저가 줍기', family: 'liquidity', count: 24, capital: 80_000, periodSec: 30, levels: [0, 20], lifeSec: 1800, biased: false },
  { id: 'arb', name: '강화 차익거래자', family: 'value', count: 40, capital: 50_000, periodSec: 10, levels: [0, 14], lifeSec: 60, biased: false },
  { id: 'pair', name: '단계 페어 트레이더', family: 'value', count: 20, capital: 60_000, periodSec: 15, levels: [0, 14], lifeSec: 120, biased: false },
  { id: 'value', name: '가치투자', family: 'value', count: 60, capital: 40_000, periodSec: 60, levels: [0, 20], lifeSec: 1800, biased: false },
  { id: 'assembler', name: '조립공', family: 'value', count: 120, capital: 5_000, periodSec: 45, levels: [0, 0], lifeSec: 300, biased: false },
  { id: 'mom', name: '단기 모멘텀', family: 'trend', count: 80, capital: 20_000, periodSec: 5, levels: [0, 12], lifeSec: 30, biased: true },
  { id: 'trend', name: '추세추종', family: 'trend', count: 50, capital: 40_000, periodSec: 30, levels: [0, 20], lifeSec: 300, biased: true },
  { id: 'breakout', name: '돌파 매매', family: 'trend', count: 30, capital: 30_000, periodSec: 10, levels: [0, 12], lifeSec: 60, biased: true },
  { id: 'imbalance', name: '호가 잔량 추종', family: 'trend', count: 24, capital: 20_000, periodSec: 2, levels: [0, 9], lifeSec: 10, biased: true },
  { id: 'meanrev', name: '평균회귀', family: 'contra', count: 60, capital: 30_000, periodSec: 10, levels: [0, 20], lifeSec: 300, biased: false },
  { id: 'band', name: '밴드 역추세', family: 'contra', count: 30, capital: 25_000, periodSec: 15, levels: [0, 12], lifeSec: 300, biased: false },
  { id: 'contrarian', name: '역발상', family: 'contra', count: 20, capital: 30_000, periodSec: 60, levels: [0, 20], lifeSec: 600, biased: false },
  { id: 'noise', name: '무작위 개미', family: 'noise', count: 120, capital: 10_000, periodSec: 40, levels: [0, 20], lifeSec: 600, biased: true },
  { id: 'fomo', name: 'FOMO 추격', family: 'noise', count: 50, capital: 15_000, periodSec: 20, levels: [0, 20], lifeSec: 60, biased: true },
  { id: 'panic', name: '공포 손절', family: 'noise', count: 50, capital: 15_000, periodSec: 20, levels: [0, 20], lifeSec: 60, biased: true },
  { id: 'gambler', name: '강화 도박사', family: 'noise', count: 60, capital: 20_000, periodSec: 30, levels: [0, 20], lifeSec: 120, biased: true },
  { id: 'rumor', name: '소문 반응', family: 'noise', count: 40, capital: 20_000, periodSec: 60, levels: [0, 20], lifeSec: 120, biased: true },
  { id: 'scalper', name: '스칼퍼', family: 'noise', count: 30, capital: 30_000, periodSec: 1, levels: [0, 7], lifeSec: 5, biased: true },
  { id: 'whale', name: '고래', family: 'inst', count: 6, capital: 1_000_000, periodSec: 5, levels: [5, 16], lifeSec: 60, biased: false },
  { id: 'longhold', name: '장기 보유', family: 'inst', count: 30, capital: 50_000, periodSec: 300, levels: [10, 14], lifeSec: 1800, biased: false },
  { id: 'collector', name: '수집가', family: 'inst', count: 30, capital: 40_000, periodSec: 120, levels: [0, 20], lifeSec: 600, biased: false },
  { id: 'adaptive', name: '적응형 학습자', family: 'inst', count: 10, capital: 30_000, periodSec: 10, levels: [0, 20], lifeSec: 120, biased: false },
];

export const ARCH_BY_ID = Object.fromEntries(ARCHETYPES.map((a) => [a.id, a])) as Record<ArchId, ArchDef>;
