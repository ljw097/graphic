// 단계별 유동성 측정: AI만으로 사전 시뮬레이션 + 개장 후 N분을 돌리고 단계별 매물·체결을 센다.
//   npx tsx scripts/liquidity.ts [개장 후 분=120] [시드]
import { config } from '../src/config.ts';
import { Game } from '../src/game.ts';
import { AgentRuntime } from '../src/agents/runtime.ts';
import { clock } from '../src/clock.ts';
import { LEVELS, THEO } from '../src/rules.ts';

const openMin = Number(process.argv[2] ?? 120);
const seed = Number(process.argv[3] ?? config.agentSeed);
const presim = config.presimMinutes;
const T0 = Date.now();
const start = T0 - presim * 60_000;
const cfg = { ...config, t0: T0, dataDir: '/tmp/liq-unused' };
const g = new Game(cfg as any, false);
const rt = new AgentRuntime(g, seed);
clock.startSim(start);
rt.spawnAll(config.agentCount);
rt.queue = new (rt.queue.constructor as any)((e: any) => e.at);
for (const ag of rt.agents) rt.scheduleWake(ag, start + Math.random() * 10_000);
const end = T0 + openMin * 60_000;
const winFrom = end - 60 * 60_000;
// 마지막 1시간 동안 1분마다 호가를 본다
const samp = Array.from({ length: LEVELS }, () => ({ n: 0, askOn: 0, bidOn: 0, asks: 0, bids: 0 }));
let nextSample = winFrom;
for (let t = start; t <= end; t += 50) {
  rt.run(t);
  g.tick(t);
  if (t >= nextSample) {
    nextSample += 60_000;
    for (let l = 0; l < LEVELS; l++) {
      const b = g.ex.levels[l].book;
      const x = samp[l];
      x.n++;
      if (b.asks.length) x.askOn++;
      if (b.bids.length) x.bidOn++;
      x.asks += b.asks.length;
      x.bids += b.bids.length;
    }
  }
}
const rows = [];
for (let l = 0; l < LEVELS; l++) {
  const lm = g.ex.levels[l];
  const px = lm.last || lm.valuation || THEO[l];
  const near = (o: any) => Math.abs(o.price - px) / px <= 0.1;
  const asks = lm.book.asks, bids = lm.book.bids;
  const askQ = asks.reduce((s: number, o: any) => s + o.qty - o.filled, 0);
  const bidQ = bids.reduce((s: number, o: any) => s + o.qty - o.filled, 0);
  const askNear = asks.filter(near).reduce((s: number, o: any) => s + o.qty - o.filled, 0);
  const bidNear = bids.filter(near).reduce((s: number, o: any) => s + o.qty - o.filled, 0);
  const tr = lm.trades.filter((t: any) => t.at >= winFrom);
  const best = { a: asks[0]?.price, b: bids[0]?.price };
  const spread = best.a && best.b ? ((best.a - best.b) / best.a) * 100 : null;
  rows.push({
    lv: '+' + l,
    price: Math.round(px),
    supply: g.ex.supply[l],
    asks: asks.length, askQ, askNear,
    bids: bids.length, bidQ, bidNear,
    spreadPct: spread === null ? '-' : spread.toFixed(1),
    askTimePct: Math.round((samp[l].askOn / samp[l].n) * 100),
    bidTimePct: Math.round((samp[l].bidOn / samp[l].n) * 100),
    avgAsks: +(samp[l].asks / samp[l].n).toFixed(1),
    trades1h: tr.length,
    qty1h: tr.reduce((s: number, t: any) => s + t.qty, 0),
  });
}
clock.endSim();
console.table(rows);
