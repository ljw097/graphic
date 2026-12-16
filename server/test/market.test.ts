// 평가·조작 방지 테스트: 고강 카드 평가, 기준가·최종가 인정 조건, 마감 직전 취소 금지와 랜덤 엔드
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config.ts';
import { Game } from '../src/game.ts';
import { clock } from '../src/clock.ts';
import type { Account } from '../src/accounts.ts';
import { LEVELS, THEO, ENHANCE_COST, DEALER_PRICE, RANDOM_END_MAX_MS, fee, roundToTick } from '../src/rules.ts';

/** 게임 시계를 직접 움직이는 게임. 개장 1분 뒤에서 시작한다 */
function simGame() {
  const T = Date.now();
  clock.startSim(T);
  const cfg = { ...config, t0: T - 60_000, durationMs: 6 * 3_600_000, closingMs: 10 * 60_000, maxPlayers: 300 };
  const g = new Game(cfg as any, false);
  g.tick(T);
  return g;
}

function human(g: Game, name: string, gold = 0, cards: Record<number, number> = {}) {
  const a = g.signupHuman(name, 'h', 's');
  const c = new Array(LEVELS).fill(0);
  for (const [l, q] of Object.entries(cards)) c[Number(l)] = q;
  g.grant(a, gold, c, 'test');
  return a;
}

const sell = (g: Game, a: Account, level: number, qty: number, price: number, tif: 'end' | '10m' = 'end') =>
  g.placeOrder(a, { level, side: 'sell', type: 'limit', qty, price, tif });
const buy = (g: Game, a: Account, level: number, qty: number, price: number) =>
  g.placeOrder(a, { level, side: 'buy', type: 'limit', qty, price, tif: 'end' });

test('사는 사람이 없는 고강 카드는 이론가가 아니라 들어간 비용으로 평가한다', () => {
  const g = simGame();
  try {
    g.ex.updateStats(clock.now());
    const v = g.ex.levels.map((l) => l.valuation);
    assert.equal(v[0], DEALER_PRICE, '+0은 중고 매입가');
    for (let l = 1; l < LEVELS; l++) assert.equal(v[l], Math.round(Math.min(v[l - 1] + ENHANCE_COST[l - 1], THEO[l] * 0.8)));
    assert.ok(v[15] < 30_000, `+15 평가 ${v[15]}는 예전(이론가 80% = ${THEO[15] * 0.8})보다 훨씬 낮다`);
    assert.ok(v[20] < 100_000);
  } finally {
    clock.endSim();
  }
});

test('사자 주문이 있으면 지금 팔면 받는 값(최고 사자 − 수수료)으로 평가한다', () => {
  const g = simGame();
  try {
    const b = human(g, '매수자', 400_000);
    buy(g, b, 15, 1, 200_000);
    g.ex.updateStats(clock.now());
    assert.equal(g.ex.levels[15].valuation, 200_000 - fee(200_000));
  } finally {
    clock.endSim();
  }
});

test('두 계정이 1장씩 주고받아서는 기준가(가격 제한폭)를 끌어올릴 수 없다', () => {
  const g = simGame();
  try {
    const lm = g.ex.levels[5];
    const ref0 = lm.ref;
    const a = human(g, '짜고A', 0, { 5: 3 });
    const b = human(g, '짜고B', 10_000);
    sell(g, a, 5, 1, lm.bandHi);
    buy(g, b, 5, 1, lm.bandHi);
    assert.equal(lm.last, lm.bandHi, '체결은 된다');
    g.ex.resetReference(clock.now());
    assert.equal(lm.ref, ref0, '1쌍·1장은 기준가로 인정하지 않는다');

    // 서로 다른 3쌍 + 5장이면 인정
    const others = [human(g, '판매1', 0, { 5: 5 }), human(g, '판매2', 0, { 5: 5 })];
    const buyers = [human(g, '구매1', 10_000), human(g, '구매2', 10_000)];
    const p = lm.bandHi;
    sell(g, others[0], 5, 2, p);
    buy(g, buyers[0], 5, 2, p);
    sell(g, others[1], 5, 2, p);
    buy(g, buyers[1], 5, 2, p);
    g.ex.resetReference(clock.now());
    assert.notEqual(lm.ref, ref0);
  } finally {
    clock.endSim();
  }
});

test('마감 경매에서 1장만 짜고 체결해도 최종가가 되지 않는다', () => {
  const g = simGame();
  try {
    const closingAt = g.endsAt - 5 * 60_000;
    clock.advance(closingAt);
    g.tick(closingAt);
    assert.equal(g.phase(), 'closing');
    const lm = g.ex.levels[12];
    const a = human(g, '마감A', 0, { 12: 1 });
    const b = human(g, '마감B', 50_000);
    sell(g, a, 12, 1, lm.bandHi);
    buy(g, b, 12, 1, lm.bandHi);
    const end = g.closesAt;
    clock.advance(end);
    g.tick(end);
    assert.equal(g.phase(), 'closed');
    assert.equal(lm.last, lm.bandHi, '마감 단일가 체결은 일어났다');
    assert.notEqual(g.ex.finalPrices![12], lm.bandHi, '하지만 최종가로 인정하지 않는다');
    assert.ok(g.ex.finalPrices![12] < THEO[12]);
  } finally {
    clock.endSim();
  }
});

test('마감 1분 전부터는 취소·만료가 막히고, 실제 마감은 명목 마감 뒤 0~30초 사이다', () => {
  const g = simGame();
  try {
    assert.ok(g.randomEndMs >= 0 && g.randomEndMs <= RANDOM_END_MAX_MS);
    // 마감 경매 직전에 낸 10분짜리 주문: 취소 금지 구간 안(마감 30초 전)에 만료 시각이 온다
    const t0 = g.endsAt - 10 * 60_000 - 30_000;
    clock.advance(t0);
    g.tick(t0);
    assert.equal(g.phase(), 'open');
    const a = human(g, '취소시험', 0, { 3: 5 });
    const o2 = sell(g, a, 3, 1, 301, '10m');
    const t1 = g.endsAt - 5 * 60_000;
    clock.advance(t1);
    g.tick(t1);
    const o1 = sell(g, a, 3, 1, 300);
    // 마감 4분 전에는 취소할 수 있다
    g.cancelOrder(a, o1.id);
    assert.equal(o1.status, 'cancelled');

    const o3 = sell(g, a, 3, 1, 302);
    const t2 = g.endsAt - 30_000;
    clock.advance(t2);
    g.tick(t2);
    assert.ok(g.isCancelFrozen());
    assert.throws(() => g.cancelOrder(a, o3.id), (e: any) => e.code === 'CANCEL_FROZEN');
    assert.throws(() => g.cancelAll(a), (e: any) => e.code === 'CANCEL_FROZEN');
    // 10분 유효기간이 지나도 만료되지 않는다 (만료로 몰래 취소하는 것도 막음)
    const t3 = o2.expiresAt + 1;
    assert.ok(t3 > g.cancelFreezeAt && t3 < g.endsAt);
    clock.advance(t3);
    g.tick(t3);
    assert.equal(o2.status, 'open');
    // 실제 마감 시각은 종료 전에 공개하지 않는다
    assert.equal(g.eventInfo().closedAt, null);
    assert.equal((g.eventInfo() as any).randomEndMs, undefined);
    // 명목 마감이 지나도 랜덤 엔드 전까지는 마감 경매 중
    if (g.randomEndMs > 0) assert.equal(g.phase(g.endsAt), 'closing');
    assert.equal(g.phase(g.closesAt), 'closed');
    // 운영자 취소(계정 정지 등)는 허용
    assert.equal(g.cancelAll(a, undefined, 'ADMIN'), 2);
    clock.advance(g.closesAt);
    g.tick(g.closesAt);
    assert.equal(g.eventInfo().closedAt, g.closesAt);
    assert.deepEqual(g.checkIntegrity(), []);
  } finally {
    clock.endSim();
  }
});

test('변동성 완화(VI)는 켜고 끌 수 있고, 끄면 걸려 있던 VI도 바로 풀린다', () => {
  const g = simGame();
  try {
    const lm = g.ex.levels[5];
    const s = human(g, 'VI판매', 0, { 5: 10 });
    const b = human(g, 'VI구매', 100_000);
    // 끈 상태: 크게 뛰어도 멈추지 않는다
    g.ex.setVi({ on: false });
    sell(g, s, 5, 1, lm.bandLo);
    buy(g, b, 5, 1, lm.bandLo);
    sell(g, s, 5, 1, lm.bandHi);
    buy(g, b, 5, 1, lm.bandHi);
    assert.equal(lm.viUntil, 0, '꺼져 있으면 VI가 걸리지 않는다');

    // 켠 상태: 같은 움직임에 VI가 걸린다
    clock.advance(clock.now() + 10 * 60_000);
    g.ex.setVi({ on: true, move: 0.1 });
    sell(g, s, 5, 1, lm.bandLo);
    buy(g, b, 5, 1, lm.bandLo);
    sell(g, s, 5, 1, lm.bandHi);
    buy(g, b, 5, 1, lm.bandHi);
    assert.ok(lm.viUntil > clock.now(), '켜져 있으면 VI가 걸린다');
    assert.ok(g.ex.isAuction(5), 'VI 동안은 단일가 매매');

    // VI 중에 끄면 바로 풀리고 쌓인 주문이 체결된다
    sell(g, s, 5, 1, lm.bandHi);
    buy(g, b, 5, 1, lm.bandHi);
    const before = lm.trades.length;
    g.ex.setVi({ on: false });
    assert.equal(lm.viUntil, 0);
    assert.ok(!g.ex.isAuction(5));
    assert.ok(lm.trades.length > before, '쌓여 있던 주문이 한 가격에 체결된다');

    // 범위를 벗어난 값은 거부하고 설정은 그대로
    assert.throws(() => g.ex.setVi({ move: 0.9 }), RangeError);
    assert.throws(() => g.ex.setVi({ durationMs: 1000 }), RangeError);
    assert.equal(g.ex.vi.on, false);
    assert.equal(g.ex.vi.move, 0.1);
  } finally {
    clock.endSim();
  }
});

test('VI 기준을 넓히면 같은 움직임에도 멈추지 않는다', () => {
  const g = simGame();
  try {
    const lm = g.ex.levels[5];
    const s = human(g, '넓힘판매', 0, { 5: 10 });
    const b = human(g, '넓힘구매', 100_000);
    g.ex.setVi({ on: true, move: 0.5 });
    const lo = lm.bandLo;
    const hi = roundToTick(lo * 1.4, 'down');
    assert.ok(hi <= lm.bandHi && hi > lo * 1.1, '10%는 넘고 50%는 안 넘는 움직임');
    sell(g, s, 5, 1, lo);
    buy(g, b, 5, 1, lo);
    sell(g, s, 5, 1, hi);
    buy(g, b, 5, 1, hi);
    assert.equal(lm.viUntil, 0);
  } finally {
    clock.endSim();
  }
});
