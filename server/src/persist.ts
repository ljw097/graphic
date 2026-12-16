// 상태 스냅샷: 주기적으로 디스크에 저장하고, 재시작하면 이어서 진행한다.
import fs from 'node:fs';
import path from 'node:path';
import type { Game } from './game.ts';
import type { AgentRuntime } from './agents/runtime.ts';
import type { Auth } from './auth.ts';
import type { Order } from './market/book.ts';
import { clock } from './clock.ts';

const VERSION = 1;

export function saveState(dir: string, game: Game, rt: AgentRuntime, auth: Auth) {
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
  };
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'state.json');
  fs.writeFileSync(file + '.tmp', JSON.stringify(data));
  fs.renameSync(file + '.tmp', file);
}

export function loadState(dir: string, game: Game, rt: AgentRuntime, auth: Auth): boolean {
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
  for (const a of g.accounts) {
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
  return true;
}
