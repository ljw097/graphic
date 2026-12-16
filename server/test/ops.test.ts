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
import { recoverFromJournals } from '../src/persist.ts';
import type { Req, Res } from '../src/http/router.ts';

function openGame(persist = false, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpu-ops-'))) {
  const now = Date.now();
  const cfg = { ...config, dataDir: dir, t0: now - 60_000, maxPlayers: 300 };
  return { g: new Game(cfg as any, persist), dir, cfg };
}

function makeApp() {
  const { g, cfg } = openGame();
  const app: App = { game: g, runtime: new AgentRuntime(g, 1), auth: new Auth(), cfg: cfg as any, limiter: new RateLimiter() };
  const router = buildApi(app);
  const call = async (method: string, p: string, opts: { body?: unknown; ip?: string; cookies?: Record<string, string> } = {}) => {
    const m = router.match(method, p);
    assert.ok(m && m !== 'method', `route ${method} ${p}`);
    const req: Req = {
      raw: {} as http.IncomingMessage,
      method,
      path: p,
      query: new URLSearchParams(),
      params: m.params,
      body: opts.body,
      headers: {},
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
