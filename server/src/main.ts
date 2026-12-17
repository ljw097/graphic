// 카드 거래소 서버 진입점
import './env.ts'; // .env 파일을 config보다 먼저 읽는다
import { config } from './config.ts';
import { Game } from './game.ts';
import { AgentRuntime } from './agents/runtime.ts';
import { Auth } from './auth.ts';
import { RateLimiter } from './util.ts';
import { createServer } from './http/server.ts';
import { attachWs } from './http/ws.ts';
import type { App } from './http/api.ts';
import { loadState, saveState } from './persist.ts';
import { clock } from './clock.ts';
import { AdminStore } from './admin.ts';

const game = new Game(config);
const runtime = new AgentRuntime(game, config.agentSeed);
const auth = new Auth();
const limiter = new RateLimiter();
const admin = new AdminStore(config.dataDir);

const restored = loadState(config.dataDir, game, runtime, auth, admin);
if (restored) {
  console.log(`[boot] 저장된 상태에서 이어서 시작 (계정 ${game.accounts.size}개)`);
} else {
  runtime.spawnAll(config.agentCount);
  console.log(`[boot] AI ${runtime.agents.length}개 생성, 사전 시뮬레이션 ${config.presimMinutes}분 시작…`);
  const end = Date.now();
  const start = end - config.presimMinutes * 60_000;
  clock.startSim(start);
  // 모든 AI 깨어남 시각을 시뮬레이션 시작점 기준으로 다시 잡는다
  const ags = runtime.agents;
  runtime.queue = new (runtime.queue.constructor as any)((e: any) => e.at);
  for (const ag of ags) runtime.scheduleWake(ag, start + Math.random() * 10_000);
  const t1 = Date.now();
  let lastLog = t1;
  for (let t = start; t <= end; t += 50) {
    runtime.run(t);
    game.tick(t);
    if (Date.now() - lastLog > 5000) {
      lastLog = Date.now();
      console.log(`[presim] ${Math.round(((t - start) / (end - start)) * 100)}% · 체결 ${game.ex.tradeSeq}건`);
    }
  }
  clock.endSim();
  // 실제 시각으로 다시 깨우기
  runtime.queue = new (runtime.queue.constructor as any)((e: any) => e.at);
  for (const ag of ags) if (!ag.retired) runtime.scheduleWake(ag, Date.now() + Math.random() * 5000);
  console.log(
    `[presim] 완료 ${((Date.now() - t1) / 1000).toFixed(1)}초 · 체결 ${game.ex.tradeSeq}건 · 주문 ${runtime.submitted}건 · 버려진 주문 ${runtime.dropped}건`,
  );
  const prob = game.checkIntegrity();
  if (prob.length) console.warn('[presim] 정합성 문제', prob.slice(0, 5));
}

const app: App = { game, runtime, auth, cfg: config, limiter, admin };
const server = createServer(app);
const ws = attachWs(server, app);
app.wsCount = ws.count;

const loop = setInterval(() => {
  const now = Date.now();
  try {
    runtime.run(now);
    game.tick(now);
  } catch (e) {
    console.error('[loop]', e);
  }
}, 10);

const save = () => {
  try {
    saveState(config.dataDir, game, runtime, auth, admin);
  } catch (e) {
    console.error('[save]', e);
  }
};
const saver = setInterval(save, config.snapshotSec * 1000);
app.save = save;
// 단계가 바뀌는 순간(개장·마감 경매·종료)은 바로 저장한다
game.on('phase', save);
// 부팅 직후(사전 시뮬레이션 결과 포함) 바로 한 번 저장한다
save();

const checker = setInterval(() => {
  const p = game.checkIntegrity();
  if (p.length) {
    console.error('[integrity]', p.slice(0, 10));
    game.flagAlert('integrity', [], p.slice(0, 20));
  }
  limiter.sweep();
  auth.sweep();
  admin.sweep();
}, 60_000);

server.listen(config.port, config.host, () => {
  const info = game.eventInfo();
  console.log(`[http] http://localhost:${config.port}  입장 코드: ${config.entryCode}`);
  console.log(`[event] 단계 ${info.phase} · 개장 ${new Date(info.t0).toLocaleTimeString()} · 종료 ${new Date(info.endsAt).toLocaleTimeString()}`);
  if (admin.operators.length) console.log(`[admin] 운영자 계정 ${admin.operators.length}개`);
  else if (config.adminToken) console.log('[admin] 운영자 계정이 없어요. /admin 에서 ADMIN_TOKEN으로 첫 책임자 계정을 만드세요');
  else console.log('[admin] ADMIN_TOKEN이 없어 관리자 API는 꺼져 있어요');
});

function shutdown() {
  console.log('[shutdown] 상태 저장 중…');
  clearInterval(loop);
  clearInterval(saver);
  clearInterval(checker);
  try {
    saveState(config.dataDir, game, runtime, auth, admin);
  } catch (e) {
    console.error(e);
  }
  ws.close();
  // 장부 CSV의 남은 줄을 다 쓴 뒤에 끝낸다 (연결이 늦게 닫혀도 3초 뒤에는 끝낸다)
  Promise.all([game.ledger.close(), new Promise<void>((r) => server.close(() => r()))]).then(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
