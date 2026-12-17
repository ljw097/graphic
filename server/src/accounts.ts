// 계정 모델. 사람과 AI는 같은 구조이고 kind만 다르다.
import { LEVELS, POWER_MAX, POWER_REGEN_MS } from './rules.ts';

export type Role = 'player' | 'moderator' | 'admin' | 'superadmin' | 'agent' | 'system';
export type Kind = 'human' | 'agent' | 'system';

export interface Activity {
  at: number;
  type: 'fill' | 'enhance' | 'assemble' | 'bonus' | 'dealer' | 'order' | 'item';
  text: string;
}

export interface TestFlags {
  gold: boolean;
  sure: boolean;
  power: boolean;
  items: boolean;
  by: string;
  at: number;
}
export const TEST_GOLD = 10_000_000;
export const TEST_GOLD_FLOOR = 5_000_000;

export interface Account {
  id: number;
  kind: Kind;
  nickname: string;
  role: Role;
  status: 'active' | 'suspended' | 'retired';
  /** 정지 시각·사유·처리한 운영자 (참가자 화면에 보임) */
  suspendedAt?: number;
  suspendReason?: string;
  suspendedBy?: string;
  /** 임시 정지가 끝나는 시각 (0이면 해제할 때까지) */
  suspendUntil?: number;
  /** 아이템 보유량 (계정에 묶임, 거래 불가, 총자산에 안 들어감) */
  items: { thermal: number; cooler: number; scrap: number };
  /**
   * 테스트 계정 (운영자가 켬). 순위·송출·통계에서 빠지고, 켠 기능만 쓴다.
   * gold: 골드가 줄면 자동으로 채움 · sure: 강화 확률 100% · power: 전력 무제한(조립 확인 생략) · items: 그리스·쿨러 자동 채움
   */
  test?: TestFlags | null;
  /** 이벤트 전체 상점 구매량 */
  itemBought: { thermal: number };
  /** 가장 최근 정각 상자 */
  lastBox?: { round: number; gold: number; item: 'thermal' | 'cooler' | 'scrap' | null; at: number; opened: boolean };
  pinHash?: string;
  pinSalt?: string;
  pinFails: number;
  lockUntil: number;
  createdAt: number;
  gold: number;
  goldRes: number;
  cards: number[];
  cardsRes: number[];
  /** 평균 산 가격 (보유분 기준) */
  avgCost: number[];
  powerStored: number;
  powerAt: number;
  enhanceNonce: number;
  dealerSold: number;
  bonusCount: number;
  lastSeen: number;
  /** 최근 접속 IP·기기(UA 해시 앞 8자) (운영자 화면: 접속 묶음) */
  ips?: string[];
  devices?: string[];
  stats: {
    assembled: number;
    enhanceOk: number;
    enhanceBurn: number;
    maxLevel: number;
    trades: number;
    bestProfit: number;
    dealer: number;
    lastEnhancedLevel: number;
    /** 쿨러가 막아 지킨 횟수 */
    cooled: number;
    /** 쓴 아이템 수 */
    itemsUsed: number;
    /** 사람이 시장에서 판 카드 수와 단계 합 (평균 매도 단계) */
    sellQty: number;
    sellLevelSum: number;
  };
  assetHistory: { at: number; total: number }[];
  activity: Activity[];
  prefs: Record<string, unknown>;
  /** 순위 동점 처리: 지금 총자산에 처음 도달한 시각 */
  total: number;
  totalAt: number;
  rankHistory: { at: number; rank: number }[];
  agentLabel?: string;
  startCapital?: number;
}

export function newAccount(id: number, kind: Kind, nickname: string, role: Role, now: number): Account {
  return {
    id,
    kind,
    nickname,
    role,
    status: 'active',
    pinFails: 0,
    lockUntil: 0,
    createdAt: now,
    gold: 0,
    goldRes: 0,
    cards: new Array(LEVELS).fill(0),
    cardsRes: new Array(LEVELS).fill(0),
    avgCost: new Array(LEVELS).fill(0),
    powerStored: POWER_MAX,
    powerAt: now,
    enhanceNonce: 0,
    dealerSold: 0,
    bonusCount: 0,
    lastSeen: 0,
    items: { thermal: 0, cooler: 0, scrap: 0 },
    itemBought: { thermal: 0 },
    stats: {
      assembled: 0,
      enhanceOk: 0,
      enhanceBurn: 0,
      maxLevel: 0,
      trades: 0,
      bestProfit: 0,
      dealer: 0,
      lastEnhancedLevel: -1,
      cooled: 0,
      itemsUsed: 0,
      sellQty: 0,
      sellLevelSum: 0,
    },
    assetHistory: [],
    activity: [],
    prefs: {},
    total: 0,
    totalAt: now,
    rankHistory: [],
  };
}

/** 현재 전력 = min(10, 저장값 + 경과 ÷ 회복 주기). 회복 주기의 남은 시간은 이어진다. */
export function powerNow(acc: Account, now: number, regenMs = POWER_REGEN_MS) {
  if (acc.powerStored >= POWER_MAX) return { power: POWER_MAX, nextMs: 0 };
  const gained = Math.floor((now - acc.powerAt) / regenMs);
  const power = Math.min(POWER_MAX, acc.powerStored + gained);
  if (power >= POWER_MAX) return { power, nextMs: 0 };
  const nextMs = regenMs - ((now - acc.powerAt) % regenMs);
  return { power, nextMs };
}

export function usePower(acc: Account, now: number, regenMs = POWER_REGEN_MS): boolean {
  const { power } = powerNow(acc, now, regenMs);
  if (power < 1) return false;
  if (acc.powerStored >= POWER_MAX || power >= POWER_MAX) {
    acc.powerStored = power - 1;
    acc.powerAt = now;
  } else {
    const gained = power - acc.powerStored;
    acc.powerAt += gained * regenMs;
    acc.powerStored = power - 1;
  }
  return true;
}

export function pushActivity(acc: Account, a: Activity) {
  if (acc.kind !== 'human') return;
  acc.activity.unshift(a);
  if (acc.activity.length > 50) acc.activity.length = 50;
}

/** 평균 산 가격 갱신 */
export function addCost(acc: Account, level: number, qty: number, unitCost: number) {
  const held = acc.cards[level] + acc.cardsRes[level];
  const before = held - qty;
  acc.avgCost[level] = held > 0 ? Math.round((acc.avgCost[level] * Math.max(0, before) + unitCost * qty) / held) : 0;
}
export function resetCostIfEmpty(acc: Account, level: number) {
  if (acc.cards[level] + acc.cardsRes[level] === 0) acc.avgCost[level] = 0;
}

/** 예전 스냅샷의 계정에 새 항목(아이템·통계)을 채운다 */
export function upgradeAccount(acc: Account) {
  const a = acc as Partial<Account> & Account;
  a.items = Object.assign({ thermal: 0, cooler: 0, scrap: 0 }, a.items);
  a.itemBought = Object.assign({ thermal: 0 }, a.itemBought);
  a.stats = Object.assign({ cooled: 0, itemsUsed: 0, sellQty: 0, sellLevelSum: 0 }, a.stats);
  return acc;
}
