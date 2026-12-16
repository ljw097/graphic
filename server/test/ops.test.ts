// 운영 안정성 테스트: 현장 공유 IP 속도 제한, 리프레시 토큰 유예, 프록시 신뢰 설정, 재시작 복구
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import type http from 'node:http';
import { config } from '../src/config.ts';
import { Game, NONCE_JOURNAL } from '../src/game.ts';
import { AgentRuntime } from '../src/agents/runtime.ts';
import { Auth, REFRESH_GRACE_MS } from '../src/auth.ts';
import { RateLimiter, GameError } from '../src/util.ts';
import { buildApi, type App } from '../src/http/api.ts';
import { clientIp } from '../src/http/server.ts';
import { recoverFromJournals, saveState, loadState } from '../src/persist.ts';
import type { Req, Res } from '../src/http/router.ts';

function openGame(persist = false, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpu-ops-'))) {
  const now = Date.now();
  const cfg = { ...config, dataDir: dir, t0: now - 60_000, maxPlayers: 300 };
  return { g: new Game(cfg as any, persist), dir, cfg };
}

function makeApp(over: Record<string, unknown> = {}) {
  const o = openGame();
  const g = o.g;
  const cfg = { ...o.cfg, ...over };
  const app: App = { game: g, runtime: new AgentRuntime(g, 1), auth: new Auth(), cfg: cfg as any, limiter: new RateLimiter() };
  const router = buildApi(app);
  const call = async (method: string, p: string, opts: { body?: unknown; ip?: string; cookies?: Record<string, string>; headers?: Record<string, string> } = {}) => {
    const m = router.match(method, p);
    assert.ok(m && m !== 'method', `route ${method} ${p}`);
    const req: Req = {
      raw: {} as http.IncomingMessage,
      method,
      path: p,
      query: new URLSearchParams(),
      params: m.params,
      body: opts.body,
      headers: opts.headers ?? {},
      ip: opts.ip ?? '10.0.0.1',
      cookies: opts.cookies ?? {},
    };
    const res: Res = { status: 200, headers: {}, body: null };
    try {
      res.body = await m.handler(req, res);
    } catch (e) {
      if (!(e instanceof GameError)) throw e;
      res.status = e.status;
      res.body = { code: e.code };
    }
    return res;
  };
  return { app, call };
}

const cookieOf = (res: Res) => /rt=([^;]*)/.exec(String(res.headers['Set-Cookie']))![1];

test('기본 설정은 안전한 쪽: Secure 쿠키를 켜고 X-Forwarded-For를 믿지 않는다', () => {
  if (process.env.INSECURE_COOKIES !== '1') assert.equal(config.insecureCookies, false);
  if (!process.env.TRUST_PROXY) assert.equal(config.trustProxy, 0);
  const rq = { socket: { remoteAddress: '203.0.113.9' }, headers: { 'x-forwarded-for': '1.2.3.4, 198.51.100.7' } } as any;
  assert.equal(clientIp(rq, 0), '203.0.113.9', '프록시를 믿지 않으면 꾸민 헤더를 무시');
  assert.equal(clientIp(rq, 1), '198.51.100.7', '프록시 1단이면 그 프록시가 붙인 맨 오른쪽 주소');
  assert.equal(clientIp(rq, 5), '1.2.3.4');
});

test('같은 공유기 IP에서 30명이 연달아 입장해도 막히지 않는다', async () => {
  const { call } = makeApp();
  for (let i = 0; i < 30; i++) {
    const r = await call('POST', '/api/v1/auth/enter', { body: { code: config.entryCode, nickname: `현장${i}`, pin: '482916' } });
    assert.equal(r.status, 200, `참가자 ${i}: ${JSON.stringify(r.body)}`);
  }
});

test('한 닉네임에 대한 PIN 대입은 여전히 잠긴다', async () => {
  const { call } = makeApp();
  assert.equal((await call('POST', '/api/v1/auth/enter', { body: { code: config.entryCode, nickname: '표적', pin: '482916' } })).status, 200);
  const codes: string[] = [];
  for (let i = 0; i < 7; i++) {
    const r = await call('POST', '/api/v1/auth/enter', { body: { code: config.entryCode, nickname: '표적', pin: '000001' } });
    codes.push((r.body as any).code);
  }
  assert.deepEqual(codes.slice(0, 5), ['BAD_PIN', 'BAD_PIN', 'BAD_PIN', 'BAD_PIN', 'BAD_PIN']);
  assert.equal(codes[5], 'PIN_LOCKED');
});

test('같은 IP의 여러 참가자가 토큰을 갱신해도 막히지 않는다', async () => {
  const { call } = makeApp();
  const cookies: string[] = [];
  for (let i = 0; i < 25; i++) {
    const r = await call('POST', '/api/v1/auth/enter', { body: { code: config.entryCode, nickname: `갱신${i}`, pin: '482916' } });
    cookies.push(cookieOf(r));
  }
  for (const rt of cookies) {
    const r = await call('POST', '/api/v1/auth/refresh', { cookies: { rt } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
});

test('리프레시 토큰: 유예 시간 안의 재사용은 받아 주고, 지난 뒤 재사용은 계열 전체를 폐기한다', () => {
  const auth = new Auth();
  const { token: t1, family } = auth.newFamily(7);
  const a = auth.rotate(t1);
  // 다른 탭이 같은 옛 토큰으로 동시에 갱신 / 응답 유실 뒤 재시도
  const b = auth.rotate(t1);
  assert.notEqual(a.token, b.token);
  // 먼저 받은 새 토큰도 아직 유예 안
  const c = auth.rotate(a.token);
  assert.ok(c.token);
  // 유예 시간이 지난 옛 토큰이 오면 탈취로 보고 폐기
  for (const x of family.recent ?? []) x.at -= REFRESH_GRACE_MS + 1;
  assert.throws(() => auth.rotate(t1), (e: any) => e.code === 'UNAUTHORIZED');
  assert.throws(() => auth.rotate(c.token), (e: any) => e.code === 'UNAUTHORIZED', '폐기된 계열의 최신 토큰도 무효');
});

test('재시작으로 상태가 되돌아가도 이미 본 강화 번호는 다시 쓰지 않고, 장부·주문 번호도 겹치지 않는다', async () => {
  const { g, dir, cfg } = openGame(true);
  const acc = g.signupHuman('복구', 'h', 's');
  // 스냅샷 시점
  const snap = { nonce: acc.enhanceNonce, tx: g.ledger.txSeq, order: g.ex.orderSeq };
  const seen: number[] = [];
  for (let i = 0; i < 3 && acc.cards[0] > 0; i++) seen.push(g.enhance(acc, 0).roll);
  g.placeOrder(acc, { level: 0, side: 'sell', type: 'limit', qty: 1, price: 125, tif: 'end' });
  const lastNonce = acc.enhanceNonce;
  const lastTx = g.ledger.txSeq;
  const lastOrder = g.ex.orderSeq;
  await g.ledger.close();
  assert.ok(fs.readFileSync(path.join(dir, NONCE_JOURNAL), 'utf8').includes(`${acc.id},${lastNonce}`));

  // 죽은 뒤 스냅샷으로 되돌아간 새 프로세스
  const g2 = new Game(cfg as any, true);
  g2.seed = g.seed;
  const restored = { ...acc, enhanceNonce: snap.nonce, cards: [...acc.cards], cardsRes: [...acc.cardsRes] };
  restored.cards[0] += restored.cardsRes[0];
  restored.cardsRes[0] = 0;
  g2.accounts.set(restored.id, restored);
  g2.ledger.txSeq = snap.tx;
  g2.ex.orderSeq = snap.order;
  const r = recoverFromJournals(dir, g2);
  assert.equal(r.bumped, 1);
  assert.equal(restored.enhanceNonce, lastNonce);
  assert.ok(g2.ledger.txSeq > lastTx, '장부 번호가 잃어버린 구간 뒤로 이어진다');
  assert.ok(g2.ex.orderSeq >= lastOrder);
  const next = g2.enhance(restored, 0);
  assert.equal(next.nonce, lastNonce + 1);
  assert.ok(!seen.includes(next.roll), '새 강화는 이미 본 결과를 다시 쓰지 않는다');
  // 스냅샷 뒤에 가입한 계정이 사라져도, 그 계정 번호를 새 계정에 다시 주지 않는다
  g2.accSeq = restored.id - 1;
  recoverFromJournals(dir, g2);
  assert.ok(g2.accSeq >= restored.id);
  const again = g2.signupHuman('다시가입', 'h', 's');
  assert.notEqual(again.id, restored.id);
  await g2.ledger.close();
  assert.match(fs.readFileSync(path.join(dir, 'ledger.csv'), 'utf8'), /,restore,void /);
});

test('운영자는 VI를 끄고 켜고 기준을 바꿀 수 있고, 설정은 재시작 뒤에도 남는다', async () => {
  const token = 'vi-test-token-0123456789abcdefghijklmnop';
  const { app, call } = makeApp({ adminToken: token });
  const auth = { authorization: 'Bearer ' + token };
  const g = app.game;

  const off = await call('POST', '/admin/v1/market/vi', { body: { on: false }, headers: auth });
  assert.equal(off.status, 200);
  assert.equal(g.ex.vi.on, false);
  assert.equal((g.eventInfo() as any).vi.on, false, '이벤트 정보로 상태가 보인다');

  const set = await call('POST', '/admin/v1/market/vi', { body: { on: true, movePct: 15, windowSec: 60, durationSec: 30 }, headers: auth });
  assert.equal(set.status, 200);
  assert.deepEqual(g.ex.vi, { on: true, move: 0.15, windowMs: 60_000, durationMs: 30_000 });

  const bad = await call('POST', '/admin/v1/market/vi', { body: { movePct: 80 }, headers: auth });
  assert.equal(bad.status, 400);
  assert.equal(g.ex.vi.move, 0.15, '잘못된 값은 반영하지 않는다');

  const noAuth = await call('POST', '/admin/v1/market/vi', { body: { on: false } });
  assert.equal(noAuth.status, 403);
  assert.equal(g.ex.vi.on, true);

  const rules = await call('GET', '/api/v1/event/rules');
  assert.equal((rules.body as any).vi.move, 0.15, '공개 규칙도 바뀐 값을 보여 준다');

  // 스냅샷 → 새 게임으로 복원
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpu-vi-'));
  saveState(dir, g, app.runtime, app.auth);
  const { g: g2 } = openGame(false, dir);
  assert.equal(g2.ex.vi.move, 0.1, '복원 전에는 기본값');
  loadState(dir, g2, new AgentRuntime(g2, 1), new Auth());
  assert.deepEqual(g2.ex.vi, { on: true, move: 0.15, windowMs: 60_000, durationMs: 30_000 });
});

test('운영자 일정 조정: 개장 전에는 개장을, 마감 경매 전에는 마감을 바꾸고 이상한 값은 거부한다', async () => {
  const token = 'schedule-test-token-0123456789abcdefghij';
  const { app, call } = makeApp({ adminToken: token });
  const auth = { authorization: 'Bearer ' + token };
  const g = app.game;
  const now = Date.now();
  // 개장 전 상태로: 10분 뒤 개장, 6시간
  g.t0 = now + 10 * 60_000;
  g.endsAt = g.t0 + 6 * 3_600_000;
  const len = g.endsAt - g.t0;

  // 개장을 30분 미루면 마감도 같이 밀린다
  let r = await call('POST', '/admin/v1/event/schedule', { body: { openAt: now + 40 * 60_000 }, headers: auth });
  assert.equal(r.status, 200);
  assert.equal(g.t0, now + 40 * 60_000);
  assert.equal(g.endsAt - g.t0, len);

  // 지금보다 이른 개장 = 지금 개장
  r = await call('POST', '/admin/v1/event/schedule', { body: { openAt: now - 60_000 }, headers: auth });
  assert.equal(r.status, 200);
  assert.ok(Math.abs(g.t0 - Date.now()) < 2000);
  assert.equal(g.phase(), 'open');

  // 개장 뒤에는 개장 시각을 못 바꾼다
  r = await call('POST', '/admin/v1/event/schedule', { body: { openAt: Date.now() + 60 * 60_000 }, headers: auth });
  assert.equal(r.status, 409);

  // 마감을 2시간 뒤로 당긴다
  const end2 = Date.now() + 2 * 3_600_000;
  r = await call('POST', '/admin/v1/event/schedule', { body: { endsAt: end2 }, headers: auth });
  assert.equal(r.status, 200);
  assert.equal(g.endsAt, end2);

  // 마감 경매가 1분 안에 시작되는 마감, 정규 거래 10분 미만은 거부
  r = await call('POST', '/admin/v1/event/schedule', { body: { endsAt: Date.now() + g.cfg.closingMs + 10_000 }, headers: auth });
  assert.equal(r.status, 400);
  assert.equal(g.endsAt, end2, '거부되면 그대로');

  // 토큰 없으면 거부
  r = await call('POST', '/admin/v1/event/schedule', { body: { endsAt: end2 + 3_600_000 } });
  assert.equal(r.status, 403);
});
