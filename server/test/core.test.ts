// 핵심 규칙 테스트: 장부 합계, 매칭·수수료, 강화, 공정성 난수, AI 짧은 시뮬레이션 정합성
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { config } from '../src/config.ts';
import { Game, rollValue, reserveFor } from '../src/game.ts';
import { AgentRuntime } from '../src/agents/runtime.ts';
import { clock } from '../src/clock.ts';
import { fee, tickSize, isOnTick, START_GOLD, START_CARDS } from '../src/rules.ts';

function openGame() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpu-test-'));
  const now = Date.now();
  const cfg = { ...config, dataDir: dir, t0: now - 60_000, endsAt: now + 6 * 3_600_000, closingAt: now + 6 * 3_600_000 - 600_000, lobbyAt: now - 1_860_000 };
  const g = new Game(cfg as any, false);
  return g;
}

test('호가 단위와 수수료', () => {
  assert.equal(tickSize(999), 1);
  assert.equal(tickSize(1_000), 5);
  assert.equal(tickSize(250_000), 50);
  assert.ok(isOnTick(1_005));
  assert.ok(!isOnTick(1_003));
  assert.equal(fee(100), 1); // 최소 1G
  assert.equal(fee(10_000), 25);
  assert.ok(reserveFor(100, 3) >= 300 + fee(300));
});

test('공정성 난수는 같은 입력에 같은 값, 0~1 사이', () => {
  const seed = 'ab'.repeat(32);
  const a = rollValue(seed, 1025, 3);
  assert.equal(a, rollValue(seed, 1025, 3));
  assert.notEqual(a, rollValue(seed, 1025, 4));
  assert.ok(a >= 0 && a < 1);
});

test('사람 두 명이 사고팔면 골드·카드·수수료가 맞는다', () => {
  const g = openGame();
  assert.equal(g.phase(), 'open');
  const a = g.signupHuman('판매자', 'h', 's');
  const b = g.signupHuman('구매자', 'h', 's');
  assert.equal(a.gold, START_GOLD);
  assert.equal(a.cards[0], START_CARDS);
  const before = g.moneySupply();
  const sell = g.placeOrder(a, { level: 0, side: 'sell', type: 'limit', qty: 4, price: 80, tif: 'end' });
  assert.equal(sell.status, 'open');
  assert.equal(a.cardsRes[0], 4);
  const buy = g.placeOrder(b, { level: 0, side: 'buy', type: 'market', qty: 3 });
  assert.equal(buy.filled, 3);
  assert.equal(b.cards[0], START_CARDS + 3);
  assert.equal(b.gold, START_GOLD - 240 - fee(240));
  assert.equal(a.gold, START_GOLD + 240 - fee(240));
  assert.equal(a.cardsRes[0], 1);
  // 수수료(양쪽 각각)는 시스템 계정으로 빠져 유통 골드에서 사라진다
  assert.equal(g.moneySupply(), before - 2 * fee(240));
  assert.deepEqual(g.checkIntegrity(), []);
  g.cancelOrder(a, sell.id);
  assert.equal(a.cardsRes[0], 0);
  assert.equal(a.cards[0], START_CARDS - 3);
});

test('자기 주문끼리는 체결되지 않는다', () => {
  const g = openGame();
  const a = g.signupHuman('혼자', 'h', 's');
  g.placeOrder(a, { level: 0, side: 'sell', type: 'limit', qty: 1, price: 80, tif: 'end' });
  const o = g.placeOrder(a, { level: 0, side: 'buy', type: 'limit', qty: 1, price: 80, tif: 'end' });
  assert.equal(o.filled, 0);
  assert.equal(a.cards[0] + a.cardsRes[0], START_CARDS);
});

test('강화: 비용을 내고 성공하면 한 단계 위, 실패하면 카드가 사라진다', () => {
  const g = openGame();
  const a = g.signupHuman('강화', 'h', 's');
  let ok = 0;
  let burned = 0;
  for (let i = 0; i < 10; i++) {
    const before = { gold: a.gold, c0: a.cards[0], c1: a.cards[1] };
    const log = g.enhance(a, 0);
    assert.equal(a.gold, before.gold - log.cost);
    assert.equal(a.cards[0], before.c0 - 1);
    if (log.result === 'success') {
      ok++;
      assert.equal(a.cards[1], before.c1 + 1);
    } else {
      burned++;
      assert.equal(a.cards[1], before.c1);
    }
    assert.equal(log.roll, rollValue(g.seed, a.id, log.nonce));
  }
  assert.equal(ok + burned, 10);
  assert.throws(() => g.enhance(a, 0), /카드/);
  assert.deepEqual(g.checkIntegrity(), []);
});

test('AI 200명이 10분 동안 거래해도 장부가 맞는다', () => {
  const g = openGame();
  const rt = new AgentRuntime(g, 7);
  rt.spawnAll(200);
  const start = Date.now() - 10 * 60_000;
  clock.startSim(start);
  rt.queue = new (rt.queue.constructor as any)((e: any) => e.at);
  for (const ag of rt.agents) rt.scheduleWake(ag, start + Math.random() * 5000);
  for (let t = start; t <= start + 10 * 60_000; t += 50) {
    rt.run(t);
    g.tick(t);
  }
  clock.endSim();
  assert.ok(g.ex.tradeSeq > 100, `체결 ${g.ex.tradeSeq}건`);
  assert.deepEqual(g.checkIntegrity(), []);
});
