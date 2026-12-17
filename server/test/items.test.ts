// 아이템(그리스·쿨러·부품 조각), 정지 알림, 운영자 역할·2인 승인 테스트
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import type http from 'node:http';
import { config } from '../src/config.ts';
import { Game, rollValue, boxItem, boxRoll } from '../src/game.ts';
import { AgentRuntime } from '../src/agents/runtime.ts';
import { Auth } from '../src/auth.ts';
import { RateLimiter, GameError } from '../src/util.ts';
import { buildApi, type App } from '../src/http/api.ts';
import { AdminStore } from '../src/admin.ts';
import { saveState, loadState } from '../src/persist.ts';
import { ENHANCE_P, ENHANCE_COST, appliedP, thermalUse, scrapDrop } from '../src/rules.ts';
import type { Req, Res } from '../src/http/router.ts';

function openGame(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpu-items-'))) {
  const now = Date.now();
  const cfg = { ...config, dataDir: dir, t0: now - 60_000, maxPlayers: 300 };
  return { g: new Game(cfg as any, false), dir, cfg };
}

/** 원하는 결과가 나오도록 강화 번호를 맞춘다 (시드는 테스트마다 무작위) */
function aimNonce(g: Game, accId: number, want: (roll: number) => boolean) {
  const acc = g.accounts.get(accId)!;
  for (let n = acc.enhanceNonce + 1; n < acc.enhanceNonce + 5000; n++) {
    if (want(rollValue(g.seed, accId, n))) {
      acc.enhanceNonce = n - 1;
      return;
    }
  }
  throw new Error('no nonce');
}

function giveCard(g: Game, accId: number, level: number, qty = 1) {
  const acc = g.accounts.get(accId)!;
  const cards = new Array(21).fill(0);
  cards[level] = qty;
  g.grant(acc, 0, cards, 'test');
}

test('그리스는 확률을 5%p 올리고(최대 95%) 단계에 맞는 개수를 쓴다', () => {
  const { g } = openGame();
  const a = g.signupHuman('그리스', 'h', 's');
  assert.equal(appliedP(0, true), 0.95, '+0은 이미 95%라 그대로');
  assert.equal(appliedP(7, true), Math.round((ENHANCE_P[7] + 0.05) * 1e4) / 1e4);
  assert.equal(thermalUse(7), 1);
  assert.equal(thermalUse(12), 2);
  assert.equal(thermalUse(16), 3);
  assert.equal(thermalUse(19), 5);
  // 상점에서 사기: 300 G, 1인 10개 한도
  g.buyItem(a, 'thermal', 4);
  assert.equal(a.items.thermal, 4);
  assert.equal(a.gold, 10_000 - 1_200);
  assert.throws(() => g.buyItem(a, 'thermal', 7), (e: GameError) => e.code === 'ITEM_BUY_LIMIT');
  assert.throws(() => g.buyItem(a, 'cooler', 1), (e: GameError) => e.code === 'NOT_FOR_SALE');
  // +12 강화: 그리스 2개, 성공 확률 = 기본 + 5%p (그 사이 값이 나오게 맞춘다)
  giveCard(g, a.id, 12);
  const p = ENHANCE_P[12];
  aimNonce(g, a.id, (r) => r >= p && r < p + 0.05);
  const log = g.enhance(a, 12, { thermal: true });
  assert.equal(log.result, 'success', '그리스가 없었으면 실패했을 값');
  assert.equal(log.items.thermal, 2);
  assert.equal(log.pApplied, appliedP(12, true));
  assert.equal(a.items.thermal, 2);
  assert.deepEqual(g.checkIntegrity(), []);
});

test('쿨러: 실패해도 한 단계만 내려가고 조각은 떨어지지 않는다. +5 아래에서는 못 쓴다', () => {
  const { g } = openGame();
  const a = g.signupHuman('쿨러', 'h', 's');
  g.adjust(a, { kind: 'item', item: 'cooler' }, 1, 'test');
  giveCard(g, a.id, 12);
  giveCard(g, a.id, 3);
  assert.throws(() => g.enhance(a, 3, { cooler: true }), (e: GameError) => e.code === 'ITEM_LEVEL');
  assert.equal(a.items.cooler, 1, '거부되면 아이템도 그대로');
  aimNonce(g, a.id, (r) => r >= ENHANCE_P[12]);
  const gold = a.gold;
  const log = g.enhance(a, 12, { cooler: true });
  assert.equal(log.result, 'cooled');
  assert.equal(log.to, 11);
  assert.equal(log.scrap, 0);
  assert.equal(a.cards[12], 0);
  assert.equal(a.cards[11], 1);
  assert.equal(a.items.cooler, 0);
  assert.equal(a.gold, gold - ENHANCE_COST[12], '강화비는 낸다');
  assert.equal(a.stats.cooled, 1);
  assert.deepEqual(g.checkIntegrity(), []);
});

test('희귀 이상 카드가 타면 부품 조각이 떨어지고, 조각으로 그리스·쿨러를 만든다', () => {
  const { g } = openGame();
  const a = g.signupHuman('조각', 'h', 's');
  assert.equal(scrapDrop(9), 0);
  assert.equal(scrapDrop(18), 3);
  giveCard(g, a.id, 18);
  g.adjust(a, { kind: 'gold' }, 20_000, 'test');
  aimNonce(g, a.id, (r) => r >= ENHANCE_P[18]);
  const log = g.enhance(a, 18);
  assert.equal(log.result, 'burned');
  assert.equal(log.scrap, 3);
  assert.equal(a.items.scrap, 3);
  g.craftItem(a, 'thermal', 1);
  assert.equal(a.items.scrap, 0);
  assert.equal(a.items.thermal, 1);
  assert.throws(() => g.craftItem(a, 'cooler', 1), (e: GameError) => e.code === 'INSUFFICIENT_ITEMS');
  g.adjust(a, { kind: 'item', item: 'scrap' }, 30, 'test');
  g.craftItem(a, 'cooler', 2);
  assert.throws(() => g.craftItem(a, 'cooler', 1), (e: GameError) => e.code === 'ITEM_HOLD_LIMIT', '쿨러는 2개까지');
  assert.deepEqual(g.checkIntegrity(), []);
});

test('골드가 모자라 강화가 거부되면 아이템을 차감하지 않는다', () => {
  const { g } = openGame();
  const a = g.signupHuman('거부', 'h', 's');
  g.buyItem(a, 'thermal', 2);
  giveCard(g, a.id, 15);
  g.adjust(a, { kind: 'gold' }, -a.gold, 'test');
  const nonce = a.enhanceNonce;
  assert.throws(() => g.enhance(a, 15, { thermal: true }), (e: GameError) => e.code === 'INSUFFICIENT_GOLD');
  assert.equal(a.items.thermal, 2);
  assert.equal(a.enhanceNonce, nonce, '강화 번호도 쓰지 않는다');
});

test('정각 상자는 HMAC으로 정해지고, 아이템은 재시작 뒤에도 남는다', async () => {
  const { g, dir } = openGame();
  const a = g.signupHuman('상자', 'h', 's');
  a.lastSeen = Date.now();
  const expect = boxItem(boxRoll(g.seed, a.id, 1));
  (g as any).payBonus(Date.now(), 1);
  assert.equal(a.gold, 10_500);
  assert.equal(a.items[expect], 1);
  assert.equal(a.lastBox?.item, expect);
  g.buyItem(a, 'thermal', 3);
  const rt = new AgentRuntime(g, 1);
  saveState(dir, g, rt, new Auth());
  const { g: g2 } = openGame(dir);
  loadState(dir, g2, new AgentRuntime(g2, 1), new Auth());
  const b = g2.accounts.get(a.id)!;
  assert.deepEqual(b.items, a.items);
  assert.equal(b.itemBought.thermal, 3);
  assert.deepEqual(g2.checkIntegrity(), []);
});

// ── HTTP ──
function makeApp(over: Record<string, unknown> = {}) {
  const o = openGame();
  const cfg = { ...o.cfg, ...over };
  const app: App = { game: o.g, runtime: new AgentRuntime(o.g, 1), auth: new Auth(), cfg: cfg as any, limiter: new RateLimiter(), admin: new AdminStore(o.dir) };
  const router = buildApi(app);
  const call = async (method: string, p: string, opts: { body?: unknown; headers?: Record<string, string>; cookies?: Record<string, string>; query?: string } = {}) => {
    const m = router.match(method, p);
    assert.ok(m && m !== 'method', `route ${method} ${p}`);
    const req: Req = {
      raw: {} as http.IncomingMessage,
      method,
      path: p,
      query: new URLSearchParams(opts.query ?? ''),
      params: m.params,
      body: opts.body,
      headers: { 'idempotency-key': 'k-' + Math.random().toString(36).slice(2, 12), ...(opts.headers ?? {}) },
      ip: '10.0.0.9',
      cookies: opts.cookies ?? {},
    };
    const res: Res = { status: 200, headers: {}, body: null };
    try {
      res.body = await m.handler(req, res);
    } catch (e) {
      if (!(e instanceof GameError)) throw e;
      res.status = e.status;
      res.body = { code: e.code, details: e.details };
    }
    return res;
  };
  return { app, call, dir: o.dir };
}

test('정지하면 기존 토큰·웹소켓 티켓·토큰 갱신이 모두 정지 안내(403)를 받는다', async () => {
  const token = 'suspend-test-token-0123456789abcdefghijk';
  const { app, call } = makeApp({ adminToken: token });
  const enter = await call('POST', '/api/v1/auth/enter', { body: { code: 'GPU2026', nickname: '정지대상', pin: '135790' } });
  assert.equal(enter.status, 200);
  const access = (enter.body as any).accessToken;
  const rt = /rt=([^;]*)/.exec(String(enter.headers['Set-Cookie']))![1];
  const bearer = { authorization: 'Bearer ' + access };
  assert.equal((await call('GET', '/api/v1/me/summary', { headers: bearer })).status, 200);
  const id = (enter.body as any).account.id;
  // 사유는 적지 않아도 된다
  const s = await call('POST', `/admin/v1/accounts/${id}/suspend`, { headers: { authorization: 'Bearer ' + token }, body: {} });
  assert.equal(s.status, 200);
  assert.equal((s.body as any).liveConnections, 0);
  const me = await call('GET', '/api/v1/me/summary', { headers: bearer });
  assert.equal(me.status, 403);
  assert.equal((me.body as any).code, 'SUSPENDED');
  assert.equal((me.body as any).details.reason, '운영 정책 위반', '사유가 없으면 기본 문구');
  assert.equal((await call('POST', '/api/v1/ws/ticket', { headers: bearer })).status, 403);
  const ref = await call('POST', '/api/v1/auth/refresh', { cookies: { rt } });
  assert.equal(ref.status, 403);
  assert.equal((ref.body as any).code, 'SUSPENDED');
  // 해제 뒤에는 다시 입장할 수 있다
  await call('POST', `/admin/v1/accounts/${id}/unsuspend`, { headers: { authorization: 'Bearer ' + token }, body: { reason: '확인 완료' } });
  const again = await call('POST', '/api/v1/auth/enter', { body: { code: 'GPU2026', nickname: '정지대상', pin: '135790' } });
  assert.equal(again.status, 200);
  assert.ok(app.admin!.audit.some((e) => e.action === 'suspend'));
});

test('운영자 역할: 첫 계정은 토큰으로 만들고, 그 뒤 토큰은 보기만. 역할별로 막히고, 보정은 본인이 승인하거나 바로 적용할 수 있다', async () => {
  const token = 'roles-test-token-0123456789abcdefghijklm';
  const { app, call, dir } = makeApp({ adminToken: token });
  const T = { authorization: 'Bearer ' + token };
  const mk = async (username: string, role: string, auth: Record<string, string>) =>
    call('POST', '/admin/v1/operators', { headers: auth, body: { username, name: username, role, password: 'password-1234' } });
  assert.equal((await mk('chief1', 'operator', T)).status, 200);
  assert.equal(app.admin!.operators[0].role, 'chief', '첫 계정은 책임자');
  // 계정이 생긴 뒤 공용 토큰: 보기는 되고 바꾸기는 안 됨
  assert.equal((await call('GET', '/admin/v1/dashboard', { headers: T })).status, 200);
  assert.equal((await mk('x', 'staff', T)).status, 403);
  const login = async (u: string) => {
    const r = await call('POST', '/admin/v1/auth/login', { body: { username: u, password: 'password-1234' } });
    assert.equal(r.status, 200, u);
    return { authorization: 'Bearer ' + (r.body as any).token };
  };
  const C1 = await login('chief1');
  assert.equal((await mk('chief2', 'chief', C1)).status, 200);
  assert.equal((await mk('staff1', 'staff', C1)).status, 200);
  const C2 = await login('chief2');
  const S = await login('staff1');
  // 스태프: 참가자 조회·30분 임시 정지는 되고, 시장 점검·영구 정지는 안 됨
  const p = app.game.signupHuman('대상자', 'h', 's');
  assert.equal((await call('GET', '/admin/v1/accounts', { headers: S })).status, 200);
  assert.equal((await call('POST', '/admin/v1/market/halt', { headers: S, body: {} })).status, 403);
  assert.equal((await call('POST', `/admin/v1/accounts/${p.id}/suspend`, { headers: S, body: { reason: '확인', minutes: 0 } })).status, 403);
  assert.equal((await call('POST', `/admin/v1/accounts/${p.id}/suspend`, { headers: S, body: { reason: '확인', minutes: 30 } })).status, 200);
  assert.ok(p.suspendUntil! > Date.now());
  // 보정: 요청만으로는 반영되지 않고, 승인하면 반영(요청한 본인도 승인 가능)
  const req = await call('POST', '/admin/v1/adjustments', { headers: C1, body: { accountId: p.id, asset: { kind: 'gold' }, delta: 1000, reason: '오류 보상' } });
  assert.equal(req.status, 200);
  const adjId = (req.body as any).id;
  assert.equal(p.gold, 10_000, '요청만으로는 반영되지 않는다');
  assert.equal((await call('POST', `/admin/v1/adjustments/${adjId}/approve`, { headers: C1 })).status, 200);
  assert.equal(p.gold, 11_000);
  assert.equal((await call('POST', `/admin/v1/adjustments/${adjId}/approve`, { headers: C2 })).status, 409, '두 번 승인되지 않는다');
  // 바로 적용: 사유 없이도 즉시 반영
  const now = await call('POST', '/admin/v1/adjustments', { headers: C2, body: { accountId: p.id, asset: { kind: 'gold' }, delta: 500, apply: true } });
  assert.equal(now.status, 200);
  assert.equal((now.body as any).status, 'approved');
  assert.equal(p.gold, 11_500);
  assert.deepEqual(app.game.checkIntegrity(), []);
  // 감사 로그: 계정 이름이 남고, 파일에 저장돼 다시 읽어도 사슬이 이어진다
  const names = new Set(app.admin!.audit.map((e) => e.operator));
  assert.ok(names.has('chief1') && names.has('chief2') && names.has('staff1'));
  const again = new AdminStore(dir);
  assert.equal(again.audit.length, app.admin!.audit.length);
  assert.equal(again.verifyChain().ok, true);
});

test('테스트 계정: 골드·아이템 자동 채움, 강화 확률 100%, 전력 무제한, 순위·통화량에서 빠짐', () => {
  const { g } = openGame();
  const t = g.signupHuman('테스터', 'h', 's');
  const p = g.signupHuman('일반', 'h', 's');
  const money0 = g.moneySupply();
  g.setTest(t, { gold: true, sure: true, power: true, items: true }, '책임1');
  assert.equal(t.gold, 10_000_000);
  assert.equal(t.items.thermal, 15);
  assert.equal(t.items.cooler, 2);
  assert.equal(g.moneySupply(), money0 - 10_000, '테스트 계정 골드는 통화량에 안 셈');
  // 확률 100%: 무조건 실패할 번호로 맞춰도 성공, 기록의 적용 확률은 1
  giveCard(g, t.id, 18);
  aimNonce(g, t.id, (r) => r > 0.99);
  const log = g.enhance(t, 18);
  assert.equal(log.result, 'success');
  assert.equal(log.pApplied, 1);
  assert.ok(log.roll < log.pApplied, '/verify 다시 계산과 일치');
  // 전력 무제한: 꾹 누르기 확인 없이 계속 조립
  for (let i = 0; i < 25; i++) g.assemble(t);
  assert.equal(g.powerOf(t).power, 10);
  // 골드가 줄어도 다음 동작 전에 다시 채움
  g.adjust(t, { kind: 'gold' }, -(t.gold - 1_000), 'spend');
  assert.equal(t.gold, 1_000);
  g.enhance(t, 0);
  assert.equal(t.gold, 10_000_000 - ENHANCE_COST[0], '강화 직전 다시 채움');
  g.computeRankings(Date.now());
  assert.ok(!g.rankHuman.some((e) => e.id === t.id), '순위에서 빠짐');
  assert.ok(g.rankHuman.some((e) => e.id === p.id));
  assert.deepEqual(g.checkIntegrity(), [], '장부 합은 그대로 맞음');
  // 끄면 원래대로 (채운 골드는 남지만 더 채우지 않고, 확률·전력은 정상)
  g.setTest(t, null, '책임1');
  assert.equal(t.test, null);
  g.computeRankings(Date.now());
  assert.ok(g.rankHuman.some((e) => e.id === t.id));
});
