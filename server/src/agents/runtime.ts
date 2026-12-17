// AI 런타임: 1,024개 규칙 기반 트레이더의 스케줄러와 의사결정 루프.
// 사람과 같은 Game API(주문·조립·강화·납품)를 같은 검증으로 호출한다.
import type { Game, Rumor } from '../game.ts';
import type { Account } from '../accounts.ts';
import type { Side } from '../market/book.ts';
import { ARCHETYPES, ARCH_BY_ID, type ArchDef, type ArchId } from './archetypes.ts';
import { ENHANCE_COST, ENHANCE_P, LEVELS, THEO, roundToTick, stepTick, tickSize, powerSafe } from './shared.ts';
import { Heap, Rng, clamp } from '../util.ts';
import { clock } from '../clock.ts';
import { GameError } from '../util.ts';
import { thermalUse } from '../rules.ts';

type Intent =
  | { kind: 'order'; level: number; side: Side; type: 'market' | 'limit'; qty: number; price?: number; tif?: '10m' | '1h' | 'end' }
  | { kind: 'assemble' }
  | { kind: 'enhance'; level: number }
  | { kind: 'dealer'; qty: number };

export interface AgentParams {
  periodMul: number;
  look: number;
  thr: number;
  risk: number;
  prefs: number[];
  spread: number;
  margin: number;
  /** 이 개체만 다루는 단계 범위 (상위 단계 시장조성자) */
  band?: [number, number];
}

/**
 * 상위 단계 시장조성자: 보수적 시장조성자 30명 중 6명(5명마다 1명)은 +9~+17을 맡아 매물과 사자 호가를 함께 낸다.
 * 나머지 24명은 예전처럼 +0~+12를 맡는다.
 * 상위 카드는 강화로만 생기고 AI 자본으로는 사기 어려워서, 이들이 없으면 +10 이상에 파는 사람이 거의 없다.
 */
export const HIGH_MM = { every: 5, band: [9, 17] as [number, number], capital: [1_500_000, 3_000_000] as [number, number], lifeSec: 120 };
const isHighMm = (arch: ArchId, serial: number) => arch === 'mm_safe' && serial % HIGH_MM.every === 1;
/** 상위 시장조성자가 처음 들고 시작하는 카드 수 범위 */
const HIGH_STOCK: Record<number, [number, number]> = { 9: [3, 5], 10: [3, 5], 11: [3, 5], 12: [2, 4], 13: [2, 3], 14: [1, 2], 15: [1, 1], 16: [0, 1] };

export interface Agent {
  id: number;
  arch: ArchId;
  serial: number;
  acc: Account;
  p: AgentParams;
  startCapital: number;
  restUntil: number;
  riskCut: number;
  st: Record<string, any>;
  sent: number[];
  retired: boolean;
}

type Ev = { at: number; agent: Agent; kind: 'wake' } | { at: number; agent: Agent; kind: 'act'; intent: Intent };

export class AgentRuntime {
  agents: Agent[] = [];
  rng: Rng;
  queue = new Heap<Ev>((e) => e.at);
  sentiment = 0;
  private lastSentAt = 0;
  private indexMinAgo: { t: number; v: number }[] = [];
  private tokens = 400;
  private tokenAt = 0;
  stoppedArch = new Set<ArchId>();
  stoppedLevels = new Set<number>();
  stoppedAll = false;
  activityKnob = 1;
  assembleRate = 0.8;
  spreadKnob = 0;
  replacements = 0;
  pendingReplace: { at: number; arch: ArchId }[] = [];
  /** 종목별 자동 보호: 추세·FOMO·공포 계열 쉬는 시각 */
  cooldown = new Array(LEVELS).fill(0);
  dropped = 0;
  dropBy: Record<string, number> = {};
  submitted = 0;
  lastHeartbeat = 0;
  poolSpentHour: { at: number; amount: number }[] = [];
  feesAtHour: { at: number; fees: number }[] = [];

  constructor(
    public game: Game,
    seed: number,
  ) {
    this.rng = new Rng(seed);
    game.on('rumor', (r: Rumor) => this.onRumor(r));
  }

  // ───────────────────────── 생성 ─────────────────────────

  spawnAll(total: number) {
    const scale = total / 1024;
    for (const def of ARCHETYPES) {
      const n = Math.max(def.count > 0 ? 1 : 0, Math.round(def.count * scale));
      for (let i = 0; i < n; i++) this.spawn(def, i + 1);
    }
  }

  spawn(def: ArchDef, serial: number, capitalOverride?: number): Agent {
    const r = this.rng;
    const acc = this.game.createAccount('agent', `ai-${def.id}-${serial}-${this.agents.length}`, 'agent');
    acc.agentLabel = `${def.name} #${serial}`;
    const high = isHighMm(def.id, serial);
    const capital = Math.round(capitalOverride ?? (high ? r.range(HIGH_MM.capital[0], HIGH_MM.capital[1]) : clamp(r.logNormal(def.capital, 0.6), def.capital * 0.2, def.capital * 5)));
    const [lo, hi] = def.levels;
    const prefs: number[] = [];
    const nPref = def.id === 'collector' ? 1 : Math.min(hi - lo + 1, r.int(2, 5));
    while (prefs.length < nPref) {
      const lv = r.weighted(
        Array.from({ length: hi - lo + 1 }, (_, i) => lo + i),
        (l) => 1 / (1 + Math.max(0, l - 6) * 0.6),
      );
      if (!prefs.includes(lv)) prefs.push(lv);
    }
    const p: AgentParams = {
      periodMul: r.logNormal(1, 0.4),
      look: r.range(0.5, 1.5),
      thr: r.range(0.5, 1.5),
      risk: r.beta(2, 2),
      prefs,
      spread: r.range(0, 1),
      margin: r.range(0.03, 0.08),
    };
    if (high) p.band = [...HIGH_MM.band];
    // 자본의 30%는 카드(주로 +0~+9), 나머지는 골드
    const cards = new Array(LEVELS).fill(0);
    let cardBudget = capital * 0.3;
    if (high) {
      for (const [l, [a, b]] of Object.entries(HIGH_STOCK)) cards[Number(l)] = r.int(a, b);
      cardBudget = 0;
    } else if (def.id === 'mm_safe' || def.id === 'mm_fast') {
      const levels = Array.from({ length: def.levels[1] + 1 }, (_, i) => i);
      const per = cardBudget / levels.length;
      for (const l of levels) {
        let q = Math.floor(per / THEO[l]);
        if (q === 0 && r.chance(per / THEO[l])) q = 1;
        cards[l] = q;
      }
      cardBudget = 0;
    } else if (def.id === 'longhold') {
      const l = r.int(10, 12);
      cards[l] = Math.floor(cardBudget / THEO[l]);
      cardBudget -= cards[l] * THEO[l];
    }
    let guard = 0;
    while (cardBudget > 100 && guard++ < 200) {
      const l = r.weighted(
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
        (x) => (x <= Math.min(9, hi) ? 1 / (1 + x * 0.35) : 0) + (prefs.includes(x) ? 1 : 0),
      );
      if (THEO[l] > cardBudget) {
        if (l === 0) break;
        continue;
      }
      const q = Math.max(1, Math.floor((cardBudget * r.range(0.2, 0.6)) / THEO[l]));
      cards[l] += q;
      cardBudget -= q * THEO[l];
    }
    const cardValue = cards.reduce((s, q, l) => s + q * THEO[l], 0);
    const gold = Math.max(0, capital - cardValue);
    this.game.grant(acc, gold, cards, 'ai_capital');
    const ag: Agent = {
      id: acc.id,
      arch: def.id,
      serial,
      acc,
      p,
      startCapital: capital,
      restUntil: 0,
      riskCut: 1,
      st: {},
      sent: [],
      retired: false,
    };
    acc.startCapital = capital;
    this.agents.push(ag);
    this.scheduleWake(ag, clock.now() + r.range(0, def.periodSec * 1000));
    return ag;
  }

  // ───────────────────────── 스케줄러 ─────────────────────────

  activity(now: number) {
    const g = this.game;
    let m = (1 + 0.8 * Math.abs(this.sentiment)) * this.activityKnob;
    const sinceOpen = now - g.t0;
    const toClose = g.endsAt - g.cfg.closingMs - now;
    if (sinceOpen >= 0 && sinceOpen < 30 * 60_000) m *= 1.3;
    else if (toClose >= 0 && toClose < g.cfg.hourMs) m *= 1.3;
    else if (sinceOpen >= 2 * g.cfg.hourMs && sinceOpen < 4 * g.cfg.hourMs) m *= 0.9;
    for (const r of g.activeRumors(now)) if (r.kind === 'mining') m *= 1.25;
    return m;
  }

  scheduleWake(ag: Agent, at?: number) {
    const def = ARCH_BY_ID[ag.arch];
    const now = clock.now();
    const mean = (def.periodSec * 1000 * ag.p.periodMul) / this.activity(now);
    this.queue.push({ at: at ?? now + Math.max(200, this.rng.exp(mean)), agent: ag, kind: 'wake' });
  }

  /** 10ms마다(또는 시뮬레이션 단계마다) 호출 */
  run(now: number) {
    let guard = 0;
    while (this.queue.size && this.queue.peek()!.at <= now && guard++ < 5000) {
      const ev = this.queue.pop()!;
      clock.simulating && clock.advance(Math.max(clock.now(), ev.at));
      if (ev.agent.retired) continue;
      if (ev.kind === 'wake') this.wake(ev.agent);
      else this.act(ev.agent, ev.intent);
    }
    if (clock.simulating) clock.advance(now);
    if (now - this.lastSentAt >= 1000) this.second(now);
  }

  private second(now: number) {
    this.lastSentAt = now;
    // 시장 심리 S
    const idx = this.game.ex.index;
    this.indexMinAgo.push({ t: now, v: idx });
    while (this.indexMinAgo.length && this.indexMinAgo[0].t < now - 60_000) this.indexMinAgo.shift();
    const r1 = this.indexMinAgo.length ? idx / this.indexMinAgo[0].v - 1 : 0;
    const s = clamp(this.sentiment, -0.995, 0.995);
    // 1초마다 갱신하므로 1분 수익률은 60으로 나눠 1분에 한 번 반영한 것과 같게 한다
    this.sentiment = Math.tanh(0.995 * Math.atanh(s) + 0.04 * this.rng.normal() + (3 * r1) / 60 + this.impulse);
    this.impulse = 0;
    this.game.sentiment = this.sentiment;
    // 자동 보호: 1분에 25% 넘게 움직인 종목은 추세·노이즈 계열 5분 쉼
    for (const lm of this.game.ex.levels) if (Math.abs(lm.stats.ret1m) > 0.25) this.cooldown[lm.level] = now + 5 * 60_000;
    // 은퇴 개체 교체
    this.checkReplacements(now);
  }

  private impulse = 0;

  onRumor(r: Rumor) {
    const d = { collectors: 0.3, dump0: -0.1, mining: 0.4, defect: -0.4, whale: 0.1 }[r.kind];
    this.impulse += d;
    // 소문 반응형은 0.5~20초 안에 깨어남
    const now = clock.now();
    for (const ag of this.agents) {
      if (ag.retired) continue;
      if (ag.arch === 'rumor' || (ag.arch === 'collector' && r.kind === 'collectors') || (ag.arch === 'fomo' && r.kind === 'whale'))
        this.queue.push({ at: now + this.rng.range(500, 20_000), agent: ag, kind: 'wake' });
    }
  }

  private tokenOk(now: number) {
    this.tokens = Math.min(400, this.tokens + ((now - this.tokenAt) / 1000) * 400);
    this.tokenAt = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  // ───────────────────────── 의사결정 루프 ─────────────────────────

  private wake(ag: Agent) {
    const now = clock.now();
    const g = this.game;
    const ph = g.phase(now);
    this.scheduleWake(ag);
    if (ph === 'closed' || this.stoppedAll || this.stoppedArch.has(ag.arch)) return;
    if (ag.restUntil > now) return;
    const def = ARCH_BY_ID[ag.arch];
    // 8. 정리: 수명이 지난 미체결 주문 취소
    for (const o of [...g.ex.openOrdersOf(ag.id)]) {
      if (now - o.createdAt > (ag.p.band ? HIGH_MM.lifeSec : def.lifeSec) * 1000) g.ex.cancel(o, 'AGENT_STALE');
    }
    // 4. 위험 관리: 시작 자본 대비 −30% → 30분 쉬고 위험 선호 절반, 10% 미만 → 은퇴
    const total = g.totalOf(ag.acc);
    if (total < ag.startCapital * 0.1) return this.retire(ag, now);
    if (total < ag.startCapital * 0.7 * (ag.st.ddBase ?? 1) && !ag.st.ddHit) {
      ag.st.ddHit = true;
      ag.riskCut = 0.5;
      ag.restUntil = now + 30 * 60_000;
      return;
    }
    // 개체당 초당 3건 한도: 최근 1초에 보낸 주문 + 대기 중인 주문을 뺀 만큼만 낸다
    ag.sent = ag.sent.filter((t) => t > now - 1000);
    const budget = 3 - ag.sent.length - (ag.st.pending ?? 0);
    if (budget < (def.family === 'liquidity' ? 2 : 1)) return;
    let intents: Intent[] = [];
    if (ph === 'closing') intents = this.closingIntents(ag, def);
    else {
      try {
        intents = this.decide(ag, ag.arch === 'adaptive' ? this.adaptivePick(ag, total) : ag.arch, now);
      } catch (e) {
        intents = [];
      }
    }
    let orders = 0;
    for (const it of intents) {
      if (it.kind === 'order') {
        if (orders >= budget) continue;
        if (this.stoppedLevels.has(it.level)) continue;
        if (def.family !== 'liquidity' && def.family !== 'value' && this.cooldown[it.level] > now) {
          if (def.family === 'trend' || ag.arch === 'fomo' || ag.arch === 'panic') continue;
        }
        if (!this.riskOk(ag, it, total)) continue;
        orders++;
        ag.st.pending = (ag.st.pending ?? 0) + 1;
      }
      // 6. 생각 시간 200~1,500ms (시장조성자도 최소 200ms)
      const think = def.family === 'liquidity' && ag.arch !== 'dip' ? this.rng.range(200, 500) : this.rng.range(200, 1500);
      this.queue.push({ at: now + think, agent: ag, kind: 'act', intent: it });
    }
  }

  private riskOk(ag: Agent, it: Extract<Intent, { kind: 'order' }>, total: number) {
    if (it.side === 'sell') return ag.acc.cards[it.level] >= it.qty;
    const lm = this.game.ex.levels[it.level];
    const px = it.price ?? (lm.book.bestAsk() || lm.price());
    const held = (ag.acc.cards[it.level] + ag.acc.cardsRes[it.level]) * lm.valuation;
    // 한 단계에 자산의 40%까지만 (상위 시장조성자는 카드 한 장이 비싸서 60%)
    if (held + px * it.qty > total * (ag.p.band ? 0.6 : 0.4) && ag.arch !== 'collector' && ag.arch !== 'longhold') return false;
    const supply = this.game.ex.supply[it.level];
    if (supply > 40 && ag.acc.cards[it.level] + it.qty > supply * 0.05 && ag.arch !== 'mm_safe') return false;
    return ag.acc.gold >= px * it.qty * 1.003 + it.qty;
  }

  private act(ag: Agent, it: Intent) {
    const now = clock.now();
    const g = this.game;
    if (g.phase(now) === 'closed') return;
    if (it.kind === 'order') {
      ag.st.pending = Math.max(0, (ag.st.pending ?? 1) - 1);
      // 총량 상한: 개체당 초당 3건, 전체 초당 400건
      ag.sent = ag.sent.filter((t) => t > now - 1000);
      if (ag.sent.length >= 3 || !this.tokenOk(now)) {
        this.dropped++;
        this.dropBy[ag.arch] = (this.dropBy[ag.arch] ?? 0) + 1;
        return;
      }
      ag.sent.push(now);
    }
    try {
      switch (it.kind) {
        case 'order': {
          const lm = g.ex.levels[it.level];
          let price = it.price;
          if (it.type === 'limit' && price !== undefined) price = clamp(roundToTick(price), lm.bandLo, lm.bandHi);
          g.placeOrder(ag.acc, { level: it.level, side: it.side, type: it.type, qty: it.qty, price, tif: it.tif ?? 'end' });
          this.submitted++;
          break;
        }
        case 'assemble':
          g.assemble(ag.acc);
          break;
        case 'enhance': {
          const log = g.enhance(ag.acc, it.level, this.itemPlan(ag, it.level));
          this.afterEnhance(ag, it.level, log.result === 'success');
          break;
        }
        case 'dealer':
          g.dealer(ag.acc, it.qty);
          break;
      }
    } catch (e) {
      if (!(e instanceof GameError)) throw e;
      if (it.kind === 'enhance') this.afterEnhance(ag, it.level, null);
    }
  }

  private retire(ag: Agent, now: number) {
    const g = this.game;
    g.cancelAll(ag.acc);
    ag.retired = true;
    ag.acc.status = 'retired';
    const gold = ag.acc.gold;
    if (gold > 0) {
      g.grantBack(ag.acc, gold);
      g.aiPool += gold;
    }
    if (this.replacements < 100) this.pendingReplace.push({ at: now + 30 * 60_000, arch: ag.arch });
  }

  private checkReplacements(now: number) {
    if (!this.pendingReplace.length) return;
    const g = this.game;
    this.feesAtHour.push({ at: now, fees: g.feesCollected });
    while (this.feesAtHour.length > 1 && this.feesAtHour[0].at < now - g.cfg.hourMs) this.feesAtHour.shift();
    this.poolSpentHour = this.poolSpentHour.filter((x) => x.at > now - g.cfg.hourMs);
    const feeLastHour = g.feesCollected - (this.feesAtHour[0]?.fees ?? g.feesCollected);
    const spent = this.poolSpentHour.reduce((s, x) => s + x.amount, 0);
    while (this.pendingReplace.length && this.pendingReplace[0].at <= now) {
      if (this.replacements >= 100) {
        this.pendingReplace = [];
        g.flagAlert('ai_replace_cap', [], { replacements: this.replacements });
        return;
      }
      const def = ARCH_BY_ID[this.pendingReplace[0].arch];
      const want = Math.round(clamp(this.rng.logNormal(def.capital, 0.6), def.capital * 0.2, def.capital * 5));
      const budget = Math.min(g.aiPool, Math.max(0, feeLastHour - spent));
      if (budget < def.capital * 0.2) return; // 다음 기회까지 대기
      this.pendingReplace.shift();
      const cap = Math.min(want, budget);
      g.aiPool -= cap;
      this.poolSpentHour.push({ at: now, amount: cap });
      this.replacements++;
      this.spawnReplacement(def, cap);
    }
  }

  private spawnReplacement(def: ArchDef, capital: number) {
    const serial = this.agents.filter((a) => a.arch === def.id).length + 1;
    this.spawn(def, serial, capital);
  }

  // ───────────────────────── 시장 보기 ─────────────────────────

  private mv(level: number) {
    const lm = this.game.ex.levels[level];
    const bid = lm.book.bestBid();
    const ask = lm.book.bestAsk();
    const mid = bid && ask ? (bid + ask) / 2 : 0;
    const price = lm.last || mid || lm.valuation || THEO[level];
    return { lm, bid, ask, mid, price, s: lm.stats, tick: tickSize(price) };
  }

  /** 강화 등가: 바로 아래 단계를 사서 강화했을 때 한 장을 얻는 데 드는 기대 비용 */
  private parity(level: number) {
    const below = this.mv(level - 1);
    const base = below.mid || below.price;
    return (base + ENHANCE_COST[level - 1]) / ENHANCE_P[level - 1];
  }

  /** 기준 가격에 개체별 편차를 더하고, 30%는 최우선 호가에 붙인다 */
  private px(level: number, side: Side, base: number, width = 0.01) {
    const v = this.mv(level);
    if (this.rng.chance(0.3)) {
      const best = side === 'buy' ? v.bid : v.ask;
      if (best) return best;
    }
    let p = base * (1 + (side === 'buy' ? -1 : 1) * Math.abs(this.rng.normal()) * width);
    // 어림수 가격 편향: 1,000G·10,000G 근처로 20% 더 몰림
    const round = p >= 10_000 ? 10_000 : p >= 1_000 ? 1_000 : p >= 100 ? 100 : 0;
    if (round && this.rng.chance(0.2)) {
      const r = Math.round(p / round) * round;
      if (Math.abs(r / p - 1) < 0.05) p = r;
    }
    return roundToTick(p);
  }

  private qty(ag: Agent, level: number, conviction: number, k = 0.08) {
    const v = this.mv(level);
    const capital = ag.startCapital * ag.riskCut;
    const raw = (this.rng.logNormal(1, 0.8) * capital * conviction * (0.3 + ag.p.risk) * k) / v.price;
    if (level >= 10) return 1;
    return Math.max(1, Math.min(500, Math.round(raw)));
  }

  private pickLevel(ag: Agent, def: ArchDef, filter?: (l: number) => boolean) {
    const [lo, hi] = def.levels;
    const cands: number[] = [];
    for (let l = lo; l <= hi; l++) if (!filter || filter(l)) cands.push(l);
    if (!cands.length) return -1;
    // 관심 쏠림: 최근 10분 거래량 비례 + 선호 단계 가중
    return this.rng.weighted(cands, (l) => {
      const v = this.game.ex.levels[l].stats.vol10m;
      const pref = ag.p.prefs.includes(l) ? 3 : 1;
      const low = 1 / (1 + Math.max(0, l - 9) * 0.8);
      return (def.biased ? 1 + Math.sqrt(v) : 2) * pref * low;
    });
  }

  private hasSell(ag: Agent, level: number) {
    for (const o of this.game.ex.openOrdersOf(ag.id)) if (o.level === level && o.side === 'sell') return true;
    return false;
  }

  private sellPressure(ag: Agent, level: number) {
    // 처분 효과: 이익 난 카드는 팔 확률 ×1.5, 손실 난 카드는 ×0.7
    const v = this.mv(level);
    const avg = ag.acc.avgCost[level];
    if (!avg) return 1;
    return v.price > avg ? 1.5 : 0.7;
  }

  // ───────────────────────── 성향별 신호 ─────────────────────────

  private decide(ag: Agent, arch: ArchId, now: number): Intent[] {
    const def = ARCH_BY_ID[arch];
    const g = this.game;
    const S = this.sentiment;
    const r = this.rng;
    const acc = ag.acc;
    const out: Intent[] = [];
    const order = (level: number, side: Side, type: 'market' | 'limit', qty: number, price?: number, tif?: '10m' | '1h' | 'end') => {
      if (level < 0 || level > 20 || qty < 1) return;
      if (side === 'sell' && acc.cards[level] < 1) return;
      if (side === 'sell') qty = Math.min(qty, acc.cards[level]);
      const v = this.mv(level);
      if (type === 'market' && !(side === 'buy' ? v.ask : v.bid)) {
        type = 'limit';
        price = side === 'buy' ? stepTick(Math.round(v.price), 1) : stepTick(Math.round(v.price), -1);
      }
      out.push({ kind: 'order', level, side, type, qty, price, tif });
    };
    // 따라 하기: 직전 5분 순매수가 많은 종목에 매수 확률 +10%
    const herd = (l: number) => (def.biased && g.ex.levels[l].stats.netBuy5m > 5 ? 0.1 : 0);
    const rumors = g.activeRumors(now);

    switch (arch) {
      case 'mm_safe':
      case 'mm_fast': {
        const fast = arch === 'mm_fast';
        const band = ag.p.band;
        const l = band ? r.int(band[0], band[1]) : this.pickLevel(ag, def, (x) => x <= def.levels[1]);
        const v = this.mv(l);
        if (fast && v.s.move1m > v.s.avgMove1m * 3 && v.s.avgMove1m > 0) {
          ag.restUntil = now + 30_000;
          g.cancelAll(acc);
          return [];
        }
        let fair = v.mid && v.lm.last ? (v.mid + v.lm.last) / 2 : v.mid || v.lm.last || v.lm.valuation || THEO[l];
        // 자기 호가를 따라 계속 밀려 올라가지 않도록 30분 거래량가중평균가에 묶어 둔다
        if (v.s.vwap30) fair = fair * 0.6 + v.s.vwap30 * 0.4;
        // 오랫동안 거래가 없으면 평가가 쪽으로 천천히 끌림.
        // 상위 단계는 이론가가 지나치게 커서, 바로 아래 단계 가격에서 강화했을 때의 값(강화 등가)에 붙인다
        if (band && l > 0) {
          const parity = this.parity(l);
          if (!v.lm.lastAt) fair = parity;
          else if (now - v.lm.lastAt > 10 * 60_000) fair = fair * 0.5 + parity * 0.5;
        } else if (!v.lm.lastAt || now - v.lm.lastAt > 10 * 60_000) fair = fair * 0.8 + THEO[l] * 0.2;
        const tick = tickSize(fair);
        const ticks = fast ? 1 : 2 + Math.floor(ag.p.spread * 3) + this.spreadKnob;
        const half = Math.max(ticks * tick, fair * (l >= 10 ? 0.004 + ag.p.spread * 0.004 : 0));
        const target = band ? (ag.startCapital * 0.45) / (band[1] - band[0] + 1) : (ag.startCapital * 0.3) / (def.levels[1] + 1);
        const held = (acc.cards[l] + acc.cardsRes[l]) * fair;
        const skew = clamp((held - target) / Math.max(1, target), -1, 1);
        const center = fair - skew * half * 0.8;
        for (const o of [...g.ex.openOrdersOf(acc.id)]) if (o.level === l) g.ex.cancel(o, 'REQUOTE');
        const bid = roundToTick(center - half, 'down');
        const ask = Math.max(stepTick(bid, 1), roundToTick(center + half, 'up'));
        const sizeVal = ag.startCapital * (fast ? 0.004 : 0.012) * (0.5 + ag.p.risk);
        const q = l >= 10 ? 1 : Math.max(1, Math.round((sizeVal / fair) * r.logNormal(1, 0.4)));
        if (acc.gold > bid * q * 1.01 + q) order(l, 'buy', 'limit', q, bid);
        if (acc.cards[l] > 0) order(l, 'sell', 'limit', Math.min(q, acc.cards[l]), ask);
        return out;
      }
      case 'dip': {
        // 체결된 카드는 +10%에 되팔기
        for (let l = 0; l < LEVELS && out.length < 2; l++) {
          if (acc.cards[l] > 0 && acc.avgCost[l] > 0) order(l, 'sell', 'limit', acc.cards[l], acc.avgCost[l] * 1.1, '1h');
        }
        const l = this.pickLevel(ag, def);
        const v = this.mv(l);
        const ref = v.s.vwap30 || v.price;
        const disc = 0.08 + 0.07 * ag.p.thr * 0.66;
        order(l, 'buy', 'limit', this.qty(ag, l, 0.5), ref * (1 - disc), 'end');
        return out;
      }
      case 'arb': {
        // 1) 강화에 성공한 카드는 바로 판다
        const st = ag.st;
        st.sells ??= [];
        st.sells = st.sells.filter((l: number) => acc.cards[l] > 0);
        for (const l of st.sells.slice(0, 2)) {
          const v = this.mv(l);
          order(l, 'sell', v.bid ? 'market' : 'limit', acc.cards[l], v.price);
        }
        // 2) 사 둔 카드는 강화 (한 번 깨어날 때 최대 4장)
        if (st.enh !== undefined) {
          const n = Math.min(4, acc.cards[st.enh], Math.floor(acc.gold / ENHANCE_COST[st.enh]));
          if (n > 0) {
            const its: Intent[] = [];
            for (let i = 0; i < n; i++) its.push({ kind: 'enhance', level: st.enh });
            return [...out, ...its];
          }
          if ((st.tries = (st.tries ?? 0) + 1) > 3) st.enh = undefined;
          return out;
        }
        // 3) (다음 단계 최고 사자 × 성공률 − 비용 − 현재 단계 최저 파자) / 현재 단계 최저 파자 > 마진 이면 산다
        let best = -1;
        let bestM = 0;
        for (let n = 0; n <= 14; n++) {
          const a = this.mv(n).ask;
          const b1 = this.mv(n + 1).bid;
          if (!a || !b1) continue;
          const m = (b1 * 0.9975 * ENHANCE_P[n] - ENHANCE_COST[n] - a * 1.0025) / a;
          if (m > ag.p.margin && m > bestM && acc.gold > a + ENHANCE_COST[n] + 10) {
            best = n;
            bestM = m;
          }
        }
        if (best >= 0) {
          const a = this.mv(best).ask;
          const q = Math.max(1, Math.min(best >= 10 ? 1 : 6, Math.floor((ag.startCapital * 0.08 * (1 + bestM)) / (a + ENHANCE_COST[best]))));
          order(best, 'buy', 'market', q);
          st.enh = best;
          st.tries = 0;
        }
        return out;
      }
      case 'pair': {
        for (let k = 0; k < 3; k++) {
          const n = r.int(0, 13);
          const a = this.mv(n);
          const b = this.mv(n + 1);
          const theoNext = (a.price + ENHANCE_COST[n]) / ENHANCE_P[n];
          const ratio = b.price / theoNext;
          const th = 0.15 * ag.p.thr;
          if (ratio > 1 + th) {
            if (acc.cards[n + 1] > 0) order(n + 1, 'sell', 'limit', 1, b.price * 0.995, '10m');
            order(n, 'buy', 'limit', this.qty(ag, n, 0.4), a.price, '10m');
            break;
          } else if (ratio < 1 - th) {
            order(n + 1, 'buy', 'limit', this.qty(ag, n + 1, 0.4), b.price, '10m');
            if (acc.cards[n] > 0) order(n, 'sell', 'limit', Math.min(acc.cards[n], this.qty(ag, n, 0.4)), a.price, '10m');
            break;
          }
        }
        return out;
      }
      case 'value': {
        for (let k = 0; k < 2; k++) {
          const l = this.pickLevel(ag, def);
          const v = this.mv(l);
          const th = 0.2 * ag.p.thr;
          if (v.price < THEO[l] * (1 - th)) order(l, 'buy', 'limit', this.qty(ag, l, 0.6), v.price, 'end');
          else if (v.price > THEO[l] * (1 + th) && acc.cards[l] > 0)
            order(l, 'sell', 'limit', Math.max(1, Math.round(acc.cards[l] * 0.3)), v.price, 'end');
        }
        return out;
      }
      case 'assembler': {
        const dump = rumors.some((x) => x.kind === 'dump0');
        if (r.chance(this.assembleRate) && powerSafe(acc, now)) out.push({ kind: 'assemble' });
        const v = this.mv(0);
        const have = acc.cards[0];
        if (have > 0) {
          if ((v.price < 55 || (dump && r.chance(0.5))) && acc.dealerSold < 300) out.push({ kind: 'dealer', qty: Math.min(have, 300 - acc.dealerSold) });
          else if (have >= 2 || r.chance(0.5)) {
            const ask = v.ask || v.price;
            order(0, 'sell', 'limit', Math.min(have, r.int(1, 4)), Math.max(ask - (r.chance(0.5) ? 1 : 0), 1), '1h');
          }
        }
        return out;
      }
      case 'mom': {
        const l = this.pickLevel(ag, def);
        const s = this.mv(l).s;
        const ret = ag.p.look < 1 ? s.ret1m : s.ret5m;
        const th = 0.003 * ag.p.thr;
        if (ret > th || r.chance(herd(l))) order(l, 'buy', 'market', this.qty(ag, l, 0.3, 0.04));
        else if (ret < -th && acc.cards[l] > 0 && r.chance(Math.min(1, 0.7 * this.sellPressure(ag, l))))
          order(l, 'sell', 'market', Math.min(acc.cards[l], this.qty(ag, l, 0.3, 0.04)));
        return out;
      }
      case 'trend': {
        const l = this.pickLevel(ag, def);
        const v = this.mv(l);
        const s = v.s;
        const prev = ag.st['x' + l];
        const now_ = s.ma5 > s.ma30 * (1 + 0.002 * ag.p.thr) ? 1 : s.ma5 < s.ma30 * (1 - 0.002 * ag.p.thr) ? -1 : 0;
        ag.st['x' + l] = now_;
        if (prev !== undefined && now_ !== prev) {
          if (now_ > 0) order(l, 'buy', r.chance(0.6) ? 'market' : 'limit', this.qty(ag, l, 0.6), v.price);
          else if (now_ < 0 && acc.cards[l] > 0) order(l, 'sell', r.chance(0.6) ? 'market' : 'limit', acc.cards[l], v.price);
        }
        return out;
      }
      case 'breakout': {
        // 손절 −4%
        for (let l = 0; l <= 12; l++) {
          if (acc.cards[l] > 0 && ag.st['b' + l] && this.mv(l).price < ag.st['b' + l] * 0.96) {
            order(l, 'sell', 'market', acc.cards[l]);
            ag.st['b' + l] = 0;
            return out;
          }
        }
        const l = this.pickLevel(ag, def);
        const v = this.mv(l);
        if (v.lm.last && v.lm.last > v.s.high15 && v.s.high15 > 0 && v.s.vol10m > 0) {
          order(l, 'buy', 'market', this.qty(ag, l, 0.5));
          ag.st['b' + l] = v.price;
        } else if (v.lm.last && v.lm.last < v.s.low15 && acc.cards[l] > 0) {
          order(l, 'sell', 'market', acc.cards[l]);
          ag.st['b' + l] = 0;
        }
        return out;
      }
      case 'imbalance': {
        const l = this.pickLevel(ag, def);
        const v = this.mv(l);
        const bids = v.lm.book.depth('buy', 5).reduce((s, x) => s + x[1], 0);
        const asks = v.lm.book.depth('sell', 5).reduce((s, x) => s + x[1], 0);
        if (bids + asks === 0) return out;
        const imb = (bids - asks) / (bids + asks);
        const th = 0.6 * Math.min(1.2, ag.p.thr);
        if (imb > th && v.bid) order(l, 'buy', 'limit', this.qty(ag, l, 0.3, 0.04), stepTick(v.bid, 1), '10m');
        else if (imb < -th && v.ask && acc.cards[l] > 0)
          order(l, 'sell', 'limit', Math.min(acc.cards[l], this.qty(ag, l, 0.3, 0.04)), stepTick(v.ask, -1), '10m');
        return out;
      }
      case 'meanrev': {
        const l = this.pickLevel(ag, def);
        const v = this.mv(l);
        if (!v.s.vwap30 || !v.s.bbStd) return out;
        const sd = Math.max(v.s.bbStd, v.s.vwap30 * 0.005);
        const z = (v.price - v.s.vwap30) / sd;
        const th = 2 * ag.p.thr;
        if (z > th && acc.cards[l] > 0) order(l, 'sell', 'limit', Math.min(acc.cards[l], this.qty(ag, l, 0.5)), v.price, '1h');
        else if (z < -th) order(l, 'buy', 'limit', this.qty(ag, l, 0.5), v.price, '1h');
        return out;
      }
      case 'band': {
        const l = this.pickLevel(ag, def);
        const v = this.mv(l);
        if (!v.s.bbStd) return out;
        const up = v.s.bbMid + 2 * v.s.bbStd;
        const dn = v.s.bbMid - 2 * v.s.bbStd;
        if (v.price > up && acc.cards[l] > 0) order(l, 'sell', 'limit', Math.min(acc.cards[l], this.qty(ag, l, 0.5)), v.price, '1h');
        else if (v.price < dn) order(l, 'buy', 'limit', this.qty(ag, l, 0.5), v.price, '1h');
        return out;
      }
      case 'contrarian': {
        if (Math.abs(S) < 0.6 * Math.min(1.3, ag.p.thr)) return out;
        const l = this.pickLevel(ag, def);
        const v = this.mv(l);
        if (S > 0 && acc.cards[l] > 0) order(l, 'sell', 'limit', acc.cards[l], v.price * 1.002, '1h');
        else if (S < 0) order(l, 'buy', 'limit', this.qty(ag, l, 1), v.price * 0.998, '1h');
        return out;
      }
      case 'rumor':
      case 'noise': {
        if (arch === 'rumor' && rumors.length) {
          const rm = rumors[rumors.length - 1];
          const lv =
            rm.kind === 'whale'
              ? rm.level!
              : rm.kind === 'collectors'
                ? r.int(10, 14)
                : rm.kind === 'dump0'
                  ? r.int(0, 3)
                  : r.int(0, 12);
          const buy = rm.kind === 'whale' || rm.kind === 'collectors' || rm.kind === 'mining';
          if (buy) order(lv, 'buy', 'market', this.qty(ag, lv, 0.6));
          else if (acc.cards[lv] > 0) order(lv, 'sell', 'market', acc.cards[lv]);
          return out;
        }
        // 방향을 먼저 정하고, 팔 때는 가진 카드 중에서 고른다 (가진 게 없으면 못 팔아 생기는 매수 쏠림 방지)
        const held: number[] = [];
        for (let x = 0; x <= 20; x++) if (acc.cards[x] > 0) held.push(x);
        let pBuy = 0.5 + 0.15 * S;
        if (!held.length) pBuy = 1;
        const side: Side = r.chance(pBuy) ? 'buy' : 'sell';
        const l =
          side === 'buy'
            ? this.pickLevel(ag, def)
            : r.weighted(held, (x) => this.sellPressure(ag, x) * (1 + Math.sqrt(g.ex.levels[x].stats.vol10m)));
        if (side === 'buy' && herd(l) === 0 && r.chance(0.1)) return out;
        const v = this.mv(l);
        const q = side === 'sell' ? Math.min(acc.cards[l], this.qty(ag, l, 0.4, 0.05)) : this.qty(ag, l, 0.4, 0.05);
        if (r.chance(0.7)) order(l, side, 'limit', q, this.px(l, side, v.price, 0.01), r.chance(0.5) ? '10m' : '1h');
        else order(l, side, 'market', q);
        return out;
      }
      case 'fomo': {
        const th = 0.08 * ag.p.thr * (1 - 0.5 * S);
        const hot: number[] = [];
        for (let l = 0; l <= 20; l++) if (this.mv(l).s.ret10m > th) hot.push(l);
        const whale = rumors.find((x) => x.kind === 'whale');
        if (whale) hot.push(whale.level!);
        if (hot.length) {
          const l = r.pick(hot);
          order(l, 'buy', 'market', this.qty(ag, l, 0.6));
        }
        // 이익 실현
        for (let l = 0; l <= 20 && out.length < 2; l++) {
          if (acc.cards[l] > 0 && acc.avgCost[l] && this.mv(l).price > acc.avgCost[l] * 1.06 && r.chance(0.5))
            order(l, 'sell', 'market', acc.cards[l]);
        }
        return out;
      }
      case 'panic': {
        const cut = 0.06 * ag.p.thr * (1 + 0.5 * S);
        for (let l = 0; l <= 20 && out.length < 3; l++) {
          if (acc.cards[l] > 0 && acc.avgCost[l] && this.mv(l).price < acc.avgCost[l] * (1 - cut)) order(l, 'sell', 'market', acc.cards[l]);
        }
        if (!out.length && r.chance(0.15)) {
          const l = this.pickLevel(ag, def);
          order(l, 'buy', 'limit', this.qty(ag, l, 0.3, 0.05), this.mv(l).price, '1h');
        }
        return out;
      }
      case 'gambler': {
        const st = ag.st;
        if (st.target === undefined) {
          st.target = r.int(10, 16);
          st.level = undefined;
        }
        if (st.level !== undefined && acc.cards[st.level] > 0) {
          if (st.level >= st.target) {
            const v = this.mv(st.level);
            order(st.level, 'sell', v.bid ? 'market' : 'limit', 1, v.price);
            st.target = undefined;
            st.level = undefined;
            return out;
          }
          if (acc.gold >= ENHANCE_COST[st.level]) return [{ kind: 'enhance', level: st.level }];
          const v = this.mv(st.level);
          order(st.level, 'sell', v.bid ? 'market' : 'limit', 1, v.price);
          st.target = undefined;
          st.level = undefined;
          return out;
        }
        // 낮은 단계 카드로 새 도전 시작
        let start = -1;
        for (let l = 0; l <= 5; l++) if (acc.cards[l] > 0) start = l;
        if (start >= 0) {
          st.level = start;
          return [{ kind: 'enhance', level: start }];
        }
        const l = r.int(0, 4);
        order(l, 'buy', 'market', 1);
        return out;
      }
      case 'scalper': {
        const l = this.pickLevel(ag, def);
        const v = this.mv(l);
        if (!v.bid || !v.ask) return out;
        if (acc.cards[l] > 0 && acc.avgCost[l]) {
          const stop = acc.avgCost[l] - 3 * v.tick;
          if (v.bid <= stop) order(l, 'sell', 'market', acc.cards[l]);
          else order(l, 'sell', 'limit', acc.cards[l], Math.max(stepTick(v.ask, -1), stepTick(acc.avgCost[l], 1)), '10m');
        } else if (stepTick(v.bid, 1) < v.ask) order(l, 'buy', 'limit', this.qty(ag, l, 0.3, 0.03), stepTick(v.bid, 1), '10m');
        return out;
      }
      case 'whale': {
        const st = ag.st;
        if (!st.plan || now > st.plan.until || st.plan.left <= 0) {
          if (st.plan && now < st.plan.until + 10 * 60_000) return out;
          const l = r.int(5, 16);
          const side: Side = acc.cards[l] > (l >= 13 ? 0 : 3) && r.chance(0.5) ? 'sell' : 'buy';
          const v = this.mv(l);
          const value = ag.startCapital * r.range(0.05, 0.2);
          const left = side === 'sell' ? Math.min(acc.cards[l], Math.max(1, Math.round(value / v.price))) : Math.max(1, Math.round(value / v.price));
          st.plan = { l, side, left, until: now + r.range(30, 90) * 60_000, start: now };
          return out;
        }
        const pl = st.plan;
        const v = this.mv(pl.l);
        const depth = pl.side === 'buy' ? v.lm.book.depth('sell', 1) : v.lm.book.depth('buy', 1);
        const avail = depth[0]?.[1] ?? 0;
        const slice = Math.max(1, Math.min(pl.left, Math.floor(avail * 0.2) || 1, Math.ceil(pl.left / Math.max(1, (pl.until - now) / 5000))));
        if (pl.side === 'sell' && acc.cards[pl.l] < 1) {
          pl.left = 0;
          return out;
        }
        order(pl.l, pl.side, 'limit', slice, pl.side === 'buy' ? v.ask || v.price : v.bid || v.price, '10m');
        pl.left -= slice;
        return out;
      }
      case 'longhold': {
        const l = r.int(10, 14);
        const v = this.mv(l);
        if (v.price < (ag.st.cap ?? THEO[l] * 1.3)) order(l, 'buy', 'limit', 1, v.bid ? stepTick(v.bid, 1) : v.price * 0.99, 'end');
        if (now > g.endsAt - g.cfg.hourMs * 0.3 && r.chance(0.05) && acc.cards[l] > 0) order(l, 'sell', 'limit', 1, v.price * 1.02, 'end');
        // 평소에도 가끔 한 장을 웃돈 붙여 내놓는다 (상위 단계 매물)
        else if (acc.cards[l] > 1 && r.chance(0.15) && !this.hasSell(ag, l)) order(l, 'sell', 'limit', 1, Math.max(v.price, this.parity(l)) * r.range(1.03, 1.1), '1h');
        return out;
      }
      case 'collector': {
        const st = ag.st;
        if (st.level === undefined) {
          st.level = ag.p.prefs[0];
          st.goal = Math.max(1, Math.round((ag.startCapital * 0.4) / THEO[st.level]));
        }
        const boost = rumors.some((x) => x.kind === 'collectors') && st.level >= 10;
        const have = acc.cards[st.level] + acc.cardsRes[st.level];
        if (have < st.goal || boost) {
          const v = this.mv(st.level);
          order(st.level, 'buy', 'limit', Math.max(1, Math.min(st.goal - have, this.qty(ag, st.level, 0.5))), v.ask || v.price * 1.01, '1h');
        } else if (st.level >= 8 && acc.cards[st.level] > 0 && r.chance(0.3) && !this.hasSell(ag, st.level)) {
          // 다 모았으면 한 장씩 비싸게 내놓아 본다
          const v = this.mv(st.level);
          order(st.level, 'sell', 'limit', 1, v.price * r.range(1.05, 1.15), '1h');
        }
        return out;
      }
      case 'adaptive':
        return out;
    }
    return out;
  }

  /** 마감 경매: 시장조성자·가치투자만 30분 VWAP ±3% 안에서 경매 주문 */
  private closingIntents(ag: Agent, def: ArchDef): Intent[] {
    if (!(def.family === 'liquidity' || ag.arch === 'value')) return [];
    if (ag.st.closingDone) return [];
    ag.st.closingDone = true;
    const out: Intent[] = [];
    const l = this.pickLevel(ag, def);
    if (l < 0) return out;
    const v = this.mv(l);
    const ref = v.s.vwap30 || v.price;
    const q = l >= 10 ? 1 : Math.max(1, Math.round((ag.startCapital * 0.005) / ref));
    if (ag.acc.gold > ref * q * 1.03 + q) out.push({ kind: 'order', level: l, side: 'buy', type: 'limit', qty: q, price: ref * this.rng.range(0.97, 1.0) });
    if (ag.acc.cards[l] > 0) out.push({ kind: 'order', level: l, side: 'sell', type: 'limit', qty: Math.min(q, ag.acc.cards[l]), price: ref * this.rng.range(1.0, 1.03) });
    return out;
  }

  /**
   * 아이템도 사람과 같은 규칙: 강화 차익거래자·강화 도박사·적응형 학습자만 같은 한도 안에서 그리스를 사고,
   * 쿨러를 갖고 있으면 +10 이상에서 쓴다. 그리스는 +5부터, 강화비의 3배 넘게 여유가 있을 때만 산다.
   */
  private itemPlan(ag: Agent, level: number): { thermal?: boolean; cooler?: boolean } {
    if (ag.arch !== 'arb' && ag.arch !== 'gambler' && ag.arch !== 'adaptive') return {};
    const g = this.game;
    const acc = ag.acc;
    const need = thermalUse(level);
    const def = g.itemDefs.thermal;
    if (level >= 5 && acc.items.thermal < need && def.price > 0 && !g.itemsPaused.shop) {
      const want = need - acc.items.thermal;
      if (acc.itemBought.thermal + want <= def.buyLimit && acc.gold > ENHANCE_COST[level] * 3 + def.price * want) {
        try {
          g.buyItem(acc, 'thermal', want);
        } catch (e) {
          if (!(e instanceof GameError)) throw e;
        }
      }
    }
    return {
      thermal: level >= 5 && acc.items.thermal >= need,
      cooler: level >= 10 && acc.items.cooler > 0,
    };
  }

  private afterEnhance(ag: Agent, level: number, ok: boolean | null) {
    const st = ag.st;
    if (ag.arch === 'arb' || (ag.arch === 'adaptive' && st.enh !== undefined)) {
      if (ok) {
        st.sells ??= [];
        if (!st.sells.includes(level + 1)) st.sells.push(level + 1);
      }
      if (ag.acc.cards[level] < 1) st.enh = undefined;
    }
    if (ag.arch === 'gambler' || (ag.arch === 'adaptive' && st.target !== undefined)) {
      if (ok === null) return;
      if (ok) st.level = level + 1;
      else {
        st.target = undefined;
        st.level = undefined;
      }
    }
  }

  /** 적응형 학습자: 4개 성향 중 최근 성과가 좋은 쪽 (탐색률 10%) */
  private adaptivePick(ag: Agent, total: number): ArchId {
    const st = ag.st;
    if (!st.arms) {
      const pool: ArchId[] = ['mom', 'meanrev', 'arb', 'trend', 'value', 'band', 'scalper', 'dip'];
      const arms: ArchId[] = [];
      while (arms.length < 4) {
        const a = this.rng.pick(pool);
        if (!arms.includes(a)) arms.push(a);
      }
      st.arms = arms;
      st.score = Object.fromEntries(arms.map((a) => [a, 0]));
    }
    if (st.cur && st.lastTotal) st.score[st.cur] = st.score[st.cur] * 0.9 + (total - st.lastTotal) / st.lastTotal;
    st.lastTotal = total;
    const arms: ArchId[] = st.arms;
    st.cur = this.rng.chance(0.1) ? this.rng.pick(arms) : arms.reduce((a, b) => (st.score[a] >= st.score[b] ? a : b));
    return st.cur;
  }

  stats() {
    const byArch: Record<string, { count: number; total: number; start: number; retired: number }> = {};
    for (const ag of this.agents) {
      const k = ag.arch;
      byArch[k] ??= { count: 0, total: 0, start: 0, retired: 0 };
      if (ag.retired) byArch[k].retired++;
      else {
        byArch[k].count++;
        byArch[k].total += this.game.totalOf(ag.acc);
        byArch[k].start += ag.startCapital;
      }
    }
    return {
      agents: this.agents.filter((a) => !a.retired).length,
      sentiment: this.sentiment,
      replacements: this.replacements,
      pool: this.game.aiPool,
      dropped: this.dropped,
      submitted: this.submitted,
      queue: this.queue.size,
      knobs: { activity: this.activityKnob, assembleRate: this.assembleRate, spread: this.spreadKnob },
      stopped: { all: this.stoppedAll, arch: [...this.stoppedArch], levels: [...this.stoppedLevels] },
      byArch: Object.entries(byArch).map(([k, v]) => ({ arch: k, name: ARCH_BY_ID[k as ArchId].name, ...v, pnl: v.start ? v.total / v.start - 1 : 0 })),
    };
  }
}
