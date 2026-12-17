// 상태 스냅샷: 주기적으로 디스크에 저장하고, 재시작하면 이어서 진행한다.
import fs from 'node:fs';
import path from 'node:path';
import { NONCE_JOURNAL, type Game } from './game.ts';
import type { AgentRuntime } from './agents/runtime.ts';
import type { Auth } from './auth.ts';
import type { Order } from './market/book.ts';
import { clock } from './clock.ts';
import { upgradeAccount } from './accounts.ts';
import type { AdminStore } from './admin.ts';

const VERSION = 1;

export function saveState(dir: string, game: Game, rt: AgentRuntime, auth: Auth, admin?: AdminStore) {
  const ex = game.ex;
  const openOrders: Order[] = [];
  for (const set of ex.byAccount.values()) for (const o of set) openOrders.push(o);
  const data = {
    version: VERSION,
    savedAt: Date.now(),
    game: {
      seed: game.seed,
      seedHash: game.seedHash,
      t0: game.t0,
      endsAt: game.endsAt,
      extendedMs: game.extendedMs,
      accSeq: game.accSeq,
      dealerPaused: game.dealerPaused,
      bonusRounds: game.bonusRounds,
      refRounds: game.refRounds,
      lastPhase: game.lastPhase,
      finalized: game.finalized,
      randomEndMs: game.randomEndMs,
      aiPool: game.aiPool,
      feesCollected: game.feesCollected,
      rumors: game.rumors,
      rumorPlan: game.rumorPlan,
      rumorSeq: game.rumorSeq,
      broadcasts: game.broadcasts,
      alerts: game.alerts,
      ledgerSeq: game.ledger.txSeq,
      accounts: [...game.accounts.values()],
      orderHistory: [...game.orderHistory.entries()].map(([k, v]) => [k, v.map((o) => o.id), v.filter((o) => o.status !== 'open' && o.status !== 'pending')]),
      fills: [...game.fills.entries()],
      enhanceLogs: [...game.enhanceLogs.entries()],
      itemsPaused: game.itemsPaused,
      itemDefs: game.itemDefs,
      itemStats: game.itemStats,
      sellByLevel: game.sellByLevel,
      sellBuckets: game.sellBuckets,
      series: game.series,
      settlement: game.settlement,
      sanctions: game.sanctions.slice(0, 2000),
    },
    ex: {
      mode: ex.mode,
      countVolume: ex.countVolume,
      orderSeq: ex.orderSeq,
      tradeSeq: ex.tradeSeq,
      indexBase: ex.indexBase,
      indexHistory: ex.indexHistory,
      haltAll: ex.haltAll,
      halted: [...ex.halted],
      vi: ex.vi,
      finalPrices: ex.finalPrices,
      openOrders,
      preopen: ex.preopen.map((o) => o.id),
      levels: ex.levels.map((lm) => ({
        trades: lm.trades,
        last: lm.last,
        lastAt: lm.lastAt,
        ref: lm.ref,
        viUntil: lm.viUntil,
        hourHigh: lm.hourHigh,
        hourLow: lm.hourLow,
        volume: lm.volume,
        volumeAll: lm.volumeAll,
        candles: lm.candles,
        valuation: lm.valuation,
      })),
    },
    agents: {
      sentiment: rt.sentiment,
      replacements: rt.replacements,
      pendingReplace: rt.pendingReplace,
      knobs: [rt.activityKnob, rt.assembleRate, rt.spreadKnob],
      list: rt.agents.map((a) => ({
        id: a.id,
        arch: a.arch,
        serial: a.serial,
        p: a.p,
        startCapital: a.startCapital,
        restUntil: a.restUntil,
        riskCut: a.riskCut,
        st: a.st,
        retired: a.retired,
      })),
    },
    auth: auth.serialize(),
    admin: admin?.serialize(),
  };
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'state.json');
  fs.writeFileSync(file + '.tmp', JSON.stringify(data));
  fs.renameSync(file + '.tmp', file);
}

export function loadState(dir: string, game: Game, rt: AgentRuntime, auth: Auth, admin?: AdminStore): boolean {
  const file = path.join(dir, 'state.json');
  if (!fs.existsSync(file)) return false;
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (d.version !== VERSION) return false;
  const g = d.game;
  Object.assign(game, {
    seed: g.seed,
    seedHash: g.seedHash,
    t0: g.t0,
    endsAt: g.endsAt,
    extendedMs: g.extendedMs,
    accSeq: g.accSeq,
    dealerPaused: g.dealerPaused,
    bonusRounds: g.bonusRounds,
    refRounds: g.refRounds,
    lastPhase: g.lastPhase,
    finalized: g.finalized,
    randomEndMs: g.randomEndMs ?? game.randomEndMs,
    aiPool: g.aiPool,
    feesCollected: g.feesCollected,
    rumors: g.rumors,
    rumorPlan: g.rumorPlan,
    rumorSeq: g.rumorSeq,
    broadcasts: g.broadcasts,
    alerts: g.alerts,
  });
  game.ledger.txSeq = g.ledgerSeq;
  game.accounts.clear();
  game.byNick.clear();
  if (g.itemsPaused) game.itemsPaused = { ...game.itemsPaused, ...g.itemsPaused };
  if (g.itemDefs) game.itemDefs = { ...game.itemDefs, ...g.itemDefs };
  if (g.itemStats) game.itemStats = { ...game.itemStats, ...g.itemStats };
  if (g.sellByLevel) game.sellByLevel = g.sellByLevel;
  if (g.sellBuckets) game.sellBuckets = g.sellBuckets;
  if (g.series) game.series = g.series;
  if (g.settlement) game.settlement = g.settlement;
  if (g.sanctions) game.sanctions = g.sanctions;
  for (const a of g.accounts) {
    upgradeAccount(a);
    game.accounts.set(a.id, a);
    if (a.kind === 'human') game.byNick.set(a.nickname.toLowerCase(), a);
    if (a.kind === 'system') game.system = a;
  }
  game.ledger.system = game.system;

  const ex = game.ex;
  const x = d.ex;
  Object.assign(ex, {
    mode: x.mode,
    countVolume: x.countVolume,
    orderSeq: x.orderSeq,
    tradeSeq: x.tradeSeq,
    indexBase: x.indexBase,
    indexHistory: x.indexHistory,
    haltAll: x.haltAll,
    finalPrices: x.finalPrices,
  });
  ex.halted = new Set(x.halted);
  // 운영자가 바꾼 VI 설정은 재시작 뒤에도 이어 간다 (예전 스냅샷에는 없으니 .env 값을 그대로 둔다)
  if (x.vi) ex.vi = { ...ex.vi, ...x.vi };
  x.levels.forEach((s: any, i: number) => {
    const lm = ex.levels[i];
    Object.assign(lm, s);
    lm.setBand();
    lm.book.bids = [];
    lm.book.asks = [];
  });
  const byId = new Map<number, Order>();
  const preopenIds = new Set<number>(x.preopen);
  for (const o of x.openOrders as Order[]) {
    byId.set(o.id, o);
    ex.orders.set(o.id, o);
    ex.openOrdersOf(o.accountId).add(o);
    if (preopenIds.has(o.id)) ex.preopen.push(o);
    else ex.levels[o.level].book.add(o);
  }
  for (const [accId, ids, closed] of g.orderHistory as [number, number[], Order[]][]) {
    const closedById = new Map(closed.map((o) => [o.id, o]));
    game.orderHistory.set(
      accId,
      ids.map((id) => byId.get(id) ?? closedById.get(id)).filter(Boolean) as Order[],
    );
  }
  game.fills = new Map(g.fills);
  game.enhanceLogs = new Map(g.enhanceLogs);
  for (const logs of game.enhanceLogs.values()) for (const l of logs) game.rollIndex.set(l.rollId, l);

  const a = d.agents;
  rt.sentiment = a.sentiment;
  rt.replacements = a.replacements;
  rt.pendingReplace = a.pendingReplace;
  [rt.activityKnob, rt.assembleRate, rt.spreadKnob] = a.knobs;
  rt.agents = [];
  for (const s of a.list) {
    const acc = game.accounts.get(s.id)!;
    const ag = { ...s, acc, sent: [] };
    rt.agents.push(ag);
    if (!ag.retired) rt.scheduleWake(ag, clock.now() + Math.random() * 5000);
  }
  auth.restore(d.auth ?? []);
  admin?.restore(d.admin);
  recoverFromJournals(dir, game, d.savedAt);
  return true;
}

/**
 * 스냅샷 뒤에 일어난 일은 스냅샷에 없지만 기록 파일에는 남아 있다. 그 기록으로 번호들을 앞으로 당긴다.
 * - 사람 강화 번호: 이미 결과를 본 번호를 다시 쓰면 다음 결과를 미리 아는 셈이 되므로 반드시 건너뛴다.
 * - 장부·주문·체결 번호: 잃어버린 구간의 번호를 다시 쓰면 장부 CSV에 같은 번호가 두 번 생긴다.
 * 잃어버린 구간의 장부 줄은 무효라는 표시(restore 줄)를 장부에 남긴다.
 */
export function recoverFromJournals(dir: string, game: Game, savedAt = 0) {
  const nonces = readNonceJournal(path.join(dir, NONCE_JOURNAL));
  let bumped = 0;
  for (const [id, n] of nonces) {
    const acc = game.accounts.get(id);
    if (acc && acc.enhanceNonce < n) {
      acc.enhanceNonce = n;
      bumped++;
    }
  }
  const snapshotSeq = game.ledger.txSeq;
  const tail = readLedgerTail(path.join(dir, 'ledger.csv'));
  game.ledger.txSeq = Math.max(game.ledger.txSeq, tail.maxTx);
  game.ex.orderSeq = Math.max(game.ex.orderSeq, tail.maxOrder);
  game.ex.tradeSeq = Math.max(game.ex.tradeSeq, tail.maxTrade);
  // 스냅샷 뒤에 가입한 계정은 상태에 없다. 그 번호를 새 계정에 다시 주면 같은 강화 결과가 다시 나오므로 건너뛴다.
  const maxJournalAcc = Math.max(0, ...nonces.keys());
  game.accSeq = Math.max(game.accSeq, tail.maxAcc, maxJournalAcc);
  if (tail.maxTx > snapshotSeq) {
    game.ledger.marker('restore', `void ${snapshotSeq + 1}-${tail.maxTx} snapshot ${savedAt}`);
    console.warn(`[restore] 스냅샷 뒤 장부 ${tail.maxTx - snapshotSeq}건은 상태에 없어 무효로 표시했어요`);
  }
  if (bumped) console.warn(`[restore] 사람 ${bumped}명의 강화 번호를 기록 파일에 맞춰 앞으로 당겼어요`);
  return { bumped, ...tail, snapshotSeq };
}

export function readNonceJournal(file: string): Map<number, number> {
  const out = new Map<number, number>();
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const [a, b] = line.split(',');
    const id = Number(a);
    const n = Number(b);
    if (!Number.isInteger(id) || !Number.isInteger(n)) continue;
    if ((out.get(id) ?? 0) < n) out.set(id, n);
  }
  return out;
}

/** 장부 CSV 끝부분(최대 1MB)에서 가장 큰 장부·주문·체결 번호를 읽는다 */
export function readLedgerTail(file: string, bytes = 1 << 20) {
  const res = { maxTx: 0, maxOrder: 0, maxTrade: 0, maxAcc: 0 };
  if (!fs.existsSync(file)) return res;
  const size = fs.statSync(file).size;
  const start = Math.max(0, size - bytes);
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n');
    if (start > 0) lines.shift(); // 잘린 첫 줄
    for (const line of lines) {
      const c = line.split(',');
      if (c.length < 7) continue;
      const tx = Number(c[0]);
      const ref = Number(c[5]);
      if (Number.isInteger(tx) && tx > res.maxTx) res.maxTx = tx;
      const acc = Number(c[1]);
      if (Number.isInteger(acc) && acc > res.maxAcc) res.maxAcc = acc;
      if (!Number.isInteger(ref)) continue;
      if ((c[4] === 'order_reserve' || c[4] === 'order_release') && ref > res.maxOrder) res.maxOrder = ref;
      if (c[4] === 'fill' && ref > res.maxTrade) res.maxTrade = ref;
    }
  } finally {
    fs.closeSync(fd);
  }
  return res;
}
