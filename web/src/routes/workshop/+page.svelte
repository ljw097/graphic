<script lang="ts">
  // 작업실: ① 전력+조립 → ② 카드 고르기 → ③ 무대 → ④ 아이템 슬롯 → ⑤ 판단 카드(자리 고정) → ⑥ 하단 고정 바(강화·매매 이동)
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { api, ApiError, newKey } from '$lib/api';
  import { app, powerNow, available, toast, loadSummary, items, setBalance } from '$lib/state.svelte';
  import { gold, won, mss, fee, gradeOf, gradeColor, gradeInk, oddsTone, thermalUse, scrapDrop, appliedP, ITEM_NAMES, ITEM_SHORT, T } from '$lib/format';
  import { fx, prefs } from '$lib/settings.svelte';
  import { haptic } from '$lib/haptics';
  import * as sfx from '$lib/sound';
  import { sparks, confetti, smoke, charge, burst, embers, clearCharge, wind } from '$lib/fx';
  import { fade } from 'svelte/transition';
  import { on } from '$lib/live';
  import { macro, gate } from '$lib/macro.svelte';
  import CardGlyph from '$lib/components/CardGlyph.svelte';
  import LevelBadge from '$lib/components/LevelBadge.svelte';
  import Button from '$lib/components/Button.svelte';
  import Hint from '$lib/components/Hint.svelte';
  import Icon from '$lib/components/Icon.svelte';
  import Sheet from '$lib/components/Sheet.svelte';
  import Modal from '$lib/components/Modal.svelte';
  import LineChart from '$lib/components/LineChart.svelte';
  import CandleChart from '$lib/components/CandleChart.svelte';
  import ItemIcon from '$lib/components/ItemIcon.svelte';
  import Counter from '$lib/components/Counter.svelte';

  const rules = $derived(app.rules);
  const P = (l: number) => rules?.enhance?.[l]?.p ?? 0;
  const COST = (l: number) => rules?.enhance?.[l]?.cost ?? 0;

  // ── 선택 단계 ──
  let selected = $state<number>(0);
  const owned = $derived(app.bal ? app.bal.cards.map((q, l) => ({ l, q })).filter((x) => x.q > 0) : []);
  $effect(() => {
    if (busy || result) return;
    if (selected >= 0 && available(selected) > 0) return;
    const fromUrl = Number(page.url.searchParams.get('level'));
    if (Number.isInteger(fromUrl) && page.url.searchParams.has('level') && available(fromUrl) > 0) selected = fromUrl;
    else {
      const last = app.summary?.lastEnhanced;
      selected = last !== undefined && available(last) > 0 ? last : (owned[0]?.l ?? 0);
    }
  });
  let slideDir = $state(0);
  function pick(l: number) {
    if (busy) return;
    slideDir = l > selected ? 1 : -1;
    selected = l;
    result = null;
    stage = 'idle';
    shownLevel = null;
    // 단계를 바꾸면 쓸 수 없게 된 아이템은 슬롯에서 뺀다
    if (useCooler && l < COOLER_MIN) useCooler = false;
  }

  // ── 아이템 슬롯 (확률 · 보호) ──
  const COOLER_MIN = 5;
  let useThermal = $state(false);
  let useCooler = $state(false);
  let lastUsed = $state<{ thermal: boolean; cooler: boolean } | null>(null);
  let itemSheet = $state<null | 'thermal' | 'cooler'>(null);
  const have = $derived(items());
  const needThermal = $derived(thermalUse(selected));
  const thermalOk = $derived(have.thermal >= needThermal);
  const coolerAllowed = $derived(selected >= COOLER_MIN && selected < 20);
  // 가진 수가 줄면 슬롯을 비운다
  $effect(() => {
    if (busy) return;
    if (useThermal && !thermalOk) useThermal = false;
    if (useCooler && (have.cooler < 1 || !coolerAllowed)) useCooler = false;
  });
  // 테스트 계정(확률 100%)은 서버도 1로 판정한다
  const pBase = $derived(app.bal?.test?.sure ? 1 : P(selected));
  const pNow = $derived(app.bal?.test?.sure ? 1 : appliedP(pBase, useThermal));
  function slotTap(kind: 'thermal' | 'cooler') {
    if (busy) return;
    if (kind === 'cooler' && !coolerAllowed) {
      toast(`쿨러는 +${COOLER_MIN}부터 쓸 수 있어요`);
      return;
    }
    itemSheet = kind;
  }
  function putIn(kind: 'thermal' | 'cooler') {
    if (kind === 'thermal') useThermal = true;
    else useCooler = true;
    itemSheet = null;
    haptic(10);
  }
  // 강화 화면에서 바로 조합: 조각으로 만들고 시트는 그대로 둬서 곧바로 넣을 수 있게
  const CRAFT_COST = { thermal: 3, cooler: 10 } as const;
  let crafting = $state(false);
  let crafted = $state(0);
  async function craftHere(kind: 'thermal' | 'cooler') {
    if (crafting) return;
    crafting = true;
    try {
      const r = await api('/items/craft', { method: 'POST', body: { item: kind, qty: 1 }, key: true });
      if (r.balance) setBalance(r.balance);
      crafted = Date.now();
      haptic(10);
      toast(`${ITEM_NAMES[kind]} 1개를 만들었어요`, 'success');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '만들지 못했어요', 'error');
    } finally {
      crafting = false;
    }
  }
  // 강화 화면에서 바로 사기 (그리스만 상점에서 판다)
  let shopInfo = $state<null | { price: number; buyLeft: number; holdLimit: number; paused: boolean; phase: string }>(null);
  let buying = $state(false);
  async function loadShop() {
    try {
      const r = await api('/items');
      const rule = r.rules?.items?.find((x: { id: string }) => x.id === 'thermal');
      shopInfo = rule ? { price: rule.price, buyLeft: r.buyLeft?.thermal ?? 0, holdLimit: rule.holdLimit ?? 0, paused: !!r.paused?.shop, phase: r.phase } : null;
    } catch {
      shopInfo = null;
    }
  }
  $effect(() => {
    if (itemSheet === 'thermal') loadShop();
  });
  // 모자란 만큼 (넉넉하면 1개), 구매 한도·보유 한도·골드 안에서
  const buyPlan = $derived.by(() => {
    if (!shopInfo || shopInfo.price <= 0) return null;
    const holdRoom = shopInfo.holdLimit > 0 ? Math.max(0, shopInfo.holdLimit - have.thermal) : Infinity;
    const want = Math.max(1, needThermal - have.thermal);
    const qty = Math.min(want, shopInfo.buyLeft, holdRoom);
    const g = app.bal?.gold ?? 0;
    const why = shopInfo.paused
      ? '상점이 잠시 쉬고 있어요'
      : shopInfo.phase !== 'open' && shopInfo.phase !== 'lobby'
        ? '지금은 상점이 닫혀 있어요'
        : shopInfo.buyLeft <= 0
          ? '이번 이벤트 구매 한도를 다 썼어요'
          : holdRoom <= 0
            ? `${shopInfo.holdLimit}개까지만 가질 수 있어요`
            : g < shopInfo.price * Math.max(qty, 1)
              ? '골드가 부족해요'
              : '';
    return { qty: Math.max(qty, 1), cost: shopInfo.price * Math.max(qty, 1), why };
  });
  async function buyHere() {
    if (buying || !buyPlan || buyPlan.why) return;
    buying = true;
    const qty = buyPlan.qty;
    try {
      const r = await api('/items/buy', { method: 'POST', body: { item: 'thermal', qty }, key: true });
      if (r.balance) setBalance(r.balance);
      crafted = Date.now();
      haptic(10);
      toast(`서멀 그리스 ${qty}개를 샀어요 · −${gold(r.gold)}`, 'success');
      await loadShop();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '사지 못했어요', 'error');
    } finally {
      buying = false;
    }
  }
  function takeOut(kind: 'thermal' | 'cooler', e?: Event) {
    e?.stopPropagation();
    if (busy) return;
    if (kind === 'thermal') useThermal = false;
    else useCooler = false;
  }
  function putLast() {
    if (!lastUsed) return;
    if (lastUsed.thermal && thermalOk) useThermal = true;
    if (lastUsed.cooler && have.cooler > 0 && coolerAllowed) useCooler = true;
    lastUsed = null;
  }

  // ── 판단 도우미 ──
  const t = $derived(app.tickers[selected]);
  const tn = $derived(app.tickers[selected + 1]);
  const sellNow = $derived(t?.bid ? t.bid - fee(t.bid) : 0);
  const ifSuccess = $derived(tn?.bid ? tn.bid - fee(tn.bid) : 0);
  const ev = $derived(ifSuccess ? pNow * ifSuccess - COST(selected) : 0);

  // ── 전력·조립 ──
  const power = $derived(powerNow());
  let holding = $state(false);
  let holdProgress = $state(0);
  let holdStart = 0;
  let holdRaf = 0;
  let assembling = $state(false);
  let flyKey = $state(0);
  let snap = $state(0);
  let captchaQ = $state<string | null>(null);
  let captchaA = $state('');
  let assembleBtn: HTMLButtonElement | undefined = $state();

  // 전력이 없으면 눌리지 않고 흔들리기만 해요
  let shaking = $state(false);
  let shakeT: ReturnType<typeof setTimeout> | undefined;
  function nudge() {
    shaking = false;
    clearTimeout(shakeT);
    requestAnimationFrame(() => {
      shaking = true;
      shakeT = setTimeout(() => (shaking = false), 420);
    });
    haptic([30, 40, 30]);
  }
  function holdDown(e?: Event) {
    e?.preventDefault();
    if (app.event?.phase !== 'open' || holding) return;
    // 강화 중에는 조립을 잠근다 (R5·A7)
    if (busy) {
      nudge();
      return;
    }
    if (power.power < 1) {
      nudge();
      return;
    }
    if (!gate('assemble', e)) return;
    holding = true;
    holdStart = performance.now();
    const step = (now: number) => {
      if (!holding) return;
      if (macro.locked || busy) {
        holdUp();
        return;
      }
      holdProgress = Math.min(1, (now - holdStart) / 1000);
      if (holdProgress >= 1) {
        doAssemble(now - holdStart);
        holdStart = now; // 계속 누르면 1초마다 연속 조립
        holdProgress = 0;
      }
      holdRaf = requestAnimationFrame(step);
    };
    holdRaf = requestAnimationFrame(step);
  }
  function holdUp() {
    if (!holding) return;
    holding = false;
    cancelAnimationFrame(holdRaf);
    const from = holdProgress;
    const st = performance.now();
    const back = (n: number) => {
      holdProgress = Math.max(0, from * (1 - (n - st) / 200));
      if (holdProgress > 0 && !holding) requestAnimationFrame(back);
    };
    requestAnimationFrame(back);
  }
  async function doAssemble(holdMs: number) {
    if (macro.locked || busy) return;
    if (powerNow().power < 1) {
      holdUp();
      nudge();
      return;
    }
    assembling = true;
    snap++;
    haptic(15);
    sfx.click();
    const r = assembleBtn?.getBoundingClientRect();
    if (r) sparks(r.left + r.width / 2, r.top + r.height / 2, 4, r.width * 0.6, 20);
    try {
      const res = await api('/workshop/assemble', { method: 'POST', body: { holdMs: Math.round(holdMs) }, key: true });
      app.power = { ...res.power, max: 10, at: Date.now() };
      if (app.bal) app.bal.cards[0] = res.cards;
      flyKey++;
      if (selected < 0 || (available(selected) === 0 && selected !== 0)) selected = 0;
    } catch (e) {
      holdUp();
      if (e instanceof ApiError && e.code === 'CAPTCHA_REQUIRED') captchaQ = e.details?.question ?? '?';
      else toast(e instanceof ApiError ? e.message : '조립하지 못했어요', 'error');
    } finally {
      assembling = false;
    }
  }
  async function solveCaptcha() {
    try {
      await api('/workshop/captcha', { method: 'POST', body: { answer: Number(captchaA) } });
      captchaQ = null;
      captchaA = '';
      toast('확인됐어요. 다시 조립할 수 있어요', 'success');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '다시 해 주세요', 'error');
    }
  }

  // ── 강화 ──
  type Stage = 'idle' | 'prep' | 'oc' | 'tension' | 'wait' | 'success' | 'cooled' | 'burned';
  let stage = $state<Stage>('idle');
  let busy = $state(false);
  let mhz = $state(1800);
  let ocStep = $state(0);
  let thermo = $state(0);
  let shakeKey = $state(0);
  let shakeAmp = $state(0);
  let flashKey = $state(0);
  let flashGold = $state(false);
  let glitchKey = $state(0);
  let edgeKey = $state(0);
  let waveKey = $state(0);
  let raysKey = $state(0);
  let gradeUp = $state<string | null>(null);
  let result = $state<null | { ok: boolean; cooled: boolean; from: number; to: number | null; lost: number; scrap: number; items: { thermal: number; cooler: number } }>(null);
  /** 결과 공개를 나눠 보여 주기 위한 단계 (A1·A5): 문구는 마지막에 나온다 */
  let reveal = $state(0);
  /** 결과 뒤 600ms 동안 Enter 무시 (R6), 버튼이 다시 살아날 때 한 번 반짝 (A3) */
  let readyAt = 0;
  let readyKey = $state(0);
  /** 응답이 1초 넘게 늦을 때 (A4) */
  let slow = $state(false);
  let slowStart = $state(0);
  /** 그리스 막·쿨러 장착 표시 */
  let greased = $state(false);
  /** 이번 강화에서 그리스로 오른 확률(%p). 연출 배지에 쓴다 */
  let greaseBonus = $state(0);
  let fanOn = $state(false);
  let coolKey = $state(0);
  let scrapFly = $state<{ id: number; n: number; x: number; y: number; tx: number; ty: number } | null>(null);
  /** 결과가 나온 뒤 카드 그림은 이 단계로 보인다 (성공 250ms에 교체) */
  let shownLevel = $state<number | null>(null);
  // 강화 전 확인 창: +10 이상은 매번 확률·비용·잃을 가치를 다시 보여 주고 확인받는다
  let askOpen = $state(false);
  let askLevel = $state(0);
  const HIGH = 10;
  let announce = $state('');
  let stageEl: HTMLDivElement | undefined = $state();
  let cardEl: HTMLDivElement | undefined = $state();
  // 표준 연출(1초 이상)일 때만: 화면을 어둡게 하고 카드에 시선을 모은다
  let cine = $state(false);
  let spot = $state({ x: 0, y: 0 });
  let energy = $state('#8fb4ff');
  let cineT: ReturnType<typeof setTimeout> | undefined;

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  function shake(px: number, ms: number) {
    if (!fx.shake) return;
    shakeAmp = px;
    shakeKey++;
    setTimeout(() => (shakeAmp = 0), ms);
  }
  function stageCenter() {
    const c = cardEl?.getBoundingClientRect();
    if (c) return { x: c.left + c.width / 2, y: c.top + c.height / 2 };
    const r = stageEl?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + 70 } : { x: innerWidth / 2, y: 260 };
  }

  async function enhance(confirmed = false) {
    const level = selected;
    if (busy || macro.locked || level < 0 || level >= 20 || available(level) < 1) return;
    if (!confirmed && level >= HIGH) {
      askLevel = level;
      askOpen = true;
      return;
    }
    askOpen = false;
    busy = true;
    app.fxBusy = true;
    result = null;
    reveal = 0;
    slow = false;
    gradeUp = null;
    shownLevel = level;
    app.holdFeed = true;
    const key = newKey();
    const useItems = { thermal: useThermal, cooler: useCooler };
    greased = false;
    fanOn = false;
    const total = fx.enhanceMsFor(level);
    const k = total / 1800;
    clearTimeout(cineT);
    cine = total >= 1000;
    spot = stageCenter();
    energy = level + 1 < 5 ? '#8fb4ff' : gradeColor(level + 1);
    const req = api('/workshop/enhance', { method: 'POST', body: { level, items: useItems }, key }).then(
      (r) => ({ ok: true as const, r }),
      (e) => ({ ok: false as const, e }),
    );
    let res: any = null;
    let err: any = null;
    let done = false;
    req.then((x) => {
      done = true;
      if (x.ok) res = x.r;
      else err = x.e;
    });
    if (total > 0) {
      // 준비 0~250ms
      stage = 'prep';
      mhz = 1800;
      ocStep = 0;
      thermo = 0.1;
      sfx.fanStart();
      // 아이템 연출은 준비 구간 안에 끼워 넣는다 (강화 타임라인을 늘리지 않음)
      greaseBonus = useItems.thermal ? Math.round((appliedP(P(level), true) - P(level)) * 100) : 0;
      greased = useItems.thermal;
      fanOn = useItems.cooler;
      if (greased) haptic(8);
      await wait(250 * k);
      // 오버클럭 3단계 250~1150ms
      stage = 'oc';
      for (let i = 1; i <= 3; i++) {
        ocStep = i;
        mhz = 1800 + i * 300;
        thermo = 0.1 + i * 0.15;
        const c = stageCenter();
        sparks(c.x, c.y, 6 + Math.floor(Math.random() * 5), 170, 100);
        if (cine) charge(c.x, c.y, 6 + i * 3, energy, 150 + i * 20);
        shake(2, 80);
        haptic(15);
        sfx.fanStep(i);
        await wait(300 * k);
      }
      // 긴장 1150~1650ms (응답이 늦으면 최대 3초 더)
      stage = 'tension';
      thermo = 0.85;
      // 긴장 구간: 에너지가 계속 빨려 들어가고 카드가 잘게 떨린다
      const pump = () => {
        if (!cine) return;
        const c = stageCenter();
        charge(c.x, c.y, 5, energy, 190);
        shake(1, 60);
      };
      const tEnd = performance.now() + 500 * k;
      while (performance.now() < tEnd) {
        pump();
        await wait(100);
      }
      // 응답이 늦으면: 1초 넘게 같은 떨림을 반복하지 않고, 떨림을 줄인 채 기다리는 중임을 알린다 (A4)
      const t0 = performance.now();
      while (!done && performance.now() - t0 < 3000) {
        if (performance.now() - t0 > 1000) {
          if (!slow) {
            slow = true;
            slowStart = Date.now();
          }
        } else pump();
        await wait(100);
      }
    }
    if (!done) {
      stage = 'wait';
      if (!slow) {
        slow = true;
        slowStart = Date.now();
      }
      // 같은 요청 번호(멱등 키)로 결과를 다시 조회
      for (let i = 0; i < 10 && !done; i++) {
        await wait(1000);
        try {
          res = await api('/workshop/enhance', { method: 'POST', body: { level, items: useItems }, key });
          done = true;
        } catch (e) {
          if (e instanceof ApiError && e.code !== 'NETWORK') {
            err = e;
            done = true;
          }
        }
      }
    }
    sfx.fanStop();
    slow = false;
    clearCharge();
    if (err || !res) {
      cine = false;
      stage = 'idle';
      busy = false;
      app.fxBusy = false;
      app.holdFeed = false;
      thermo = 0;
      greased = false;
      fanOn = false;
      shownLevel = null;
      toast(err instanceof ApiError ? `${err.message} · 골드와 카드는 그대로예요` : '결과를 받지 못했어요. 보관함의 강화 기록을 확인해 주세요', 'error');
      return;
    }
    if (res.balance) {
      app.bal = { ...app.bal!, ...res.balance };
      app.power = { ...res.balance.power, at: Date.now() };
    }
    if (app.summary) app.summary.lastEnhanced = res.newLevel ?? level;
    const ok = res.result === 'success';
    const cooled = res.result === 'cooled';
    // 성공·실패 모두 슬롯을 비운다. 다음 강화에서 '지난번처럼 넣기'로 제안만 한다
    lastUsed = useItems.thermal || useItems.cooler ? useItems : null;
    useThermal = false;
    useCooler = false;
    greased = false;
    result = {
      ok,
      cooled,
      from: level,
      to: res.newLevel ?? null,
      lost: res.lostValue || app.tickers[level]?.valuation || 0,
      scrap: res.scrap ?? 0,
      items: res.itemsUsed ?? { thermal: 0, cooler: 0 },
    };
    announce = ok
      ? `강화 성공. +${level + 1} 카드가 됐어요`
      : cooled
        ? `쿨러가 막았어요. +${level - 1}로 내려갔어요`
        : `+${level} 카드가 타버렸어요`;
    const c = stageCenter();
    const S = total ? Math.max(0.35, k) : 0; // 결과 연출 시간 비율 ('짧게'는 줄임, '끄기'는 0)
    if (ok) {
      // A5: 0 플래시 → 120 충격파 → 250 카드 교체(1.15→1.0) → 400 등급 색·배지 → 650 '성공!'
      stage = 'success';
      thermo = 0;
      fanOn = false;
      if (fx.flash) flashKey++;
      haptic([20, 40, 20]);
      sfx.ding(level + 1 >= 10);
      const to = level + 1;
      await wait(120 * S);
      waveKey++;
      if (cine) burst(c.x, c.y, to >= 10 ? 32 : 22, [energy, '#ffffff', energy]);
      await wait(130 * S);
      shownLevel = to;
      selected = to;
      reveal = 1;
      await wait(150 * S);
      if ([5, 10, 15, 18, 20].includes(to)) gradeUp = `${gradeOf(to).name} 등급 달성`;
      reveal = 2;
      if (to >= 15) edgeKey++;
      if (to === 20) {
        raysKey++;
        flashGold = true;
        setTimeout(() => (flashGold = false), 2500);
      }
      await wait(250 * S);
      if (to >= 10) confetti(40, [gradeColor(to), '#ffffff', gradeColor(to)]);
      reveal = 3;
    } else if (cooled) {
      // 쿨러가 막음: 흰 플래시·흔들림 없이. 온도계 멈춤 → 팬이 빠르게 돌며 바람 → 온도계 내려감 → 배지 숫자가 아래로 → 팬이 부서짐
      stage = 'cooled';
      thermo = 1;
      haptic(40);
      sfx.ding(false);
      await wait(150 * S);
      coolKey++;
      wind(c.x, c.y, 12);
      await wait(250 * S);
      thermo = 0.2;
      await wait(200 * S);
      shownLevel = level - 1;
      selected = level - 1;
      reveal = 1;
      await wait(200 * S);
      fanOn = false;
      reveal = 3;
    } else {
      // A1: 0 플래시(120) → 120 그을음(300, 이때 흔들림) → 420 글리치 1회 → 500 연기·불씨 → 팬 정지, 회색으로 식음
      stage = 'burned';
      thermo = 1;
      fanOn = false;
      if (fx.flash) flashKey++;
      haptic(80);
      sfx.burn();
      await wait(120 * S);
      reveal = 1; // 그을음
      shake(6, 200);
      await wait(300 * S);
      if (fx.shake) glitchKey++;
      await wait(80 * S);
      smoke(c.x, c.y, 15);
      if (cine) embers(c.x, c.y, 18);
      reveal = 3; // 문구는 연기가 오르기 시작할 때
      if (result.scrap) flyScrap(result.scrap);
    }
    // A3: 어둠이 걷히는 시간과 버튼이 다시 눌리는 시간을 600ms로 맞춘다
    if (cine) cineT = setTimeout(() => (cine = false), total ? 600 : 0);
    await wait(total ? 600 : 0);
    busy = false;
    app.fxBusy = false;
    app.holdFeed = false;
    readyAt = performance.now();
    readyKey++;
    loadSummary().catch(() => {});
  }

  /** 부품 조각이 카드 자리에서 하단 탭(또는 사이드바)의 보관함 아이콘으로 날아간다 */
  function flyScrap(n: number) {
    const c = stageCenter();
    const target = [...document.querySelectorAll('a[href="/vault"]')].map((e) => e.getBoundingClientRect()).find((r) => r.width > 0);
    const tx = target ? target.left + target.width / 2 : innerWidth / 2;
    const ty = target ? target.top + target.height / 2 : innerHeight;
    scrapFly = { id: Date.now(), n, x: c.x, y: c.y, tx, ty };
    setTimeout(() => {
      app.vaultBadge = { id: Date.now(), n };
      scrapFly = null;
    }, 600 + n * 80);
  }

  // ── 결과 후 버튼 ──
  const nextActions = $derived.by(() => {
    const l = selected;
    if (result?.ok || result?.cooled)
      return {
        primary: l < 20 ? `한 번 더 강화 · ${Math.round(pNow * 100)}% · ${won(COST(l))} G${itemTail}` : null,
        a: { text: T.goSell(l), href: `/market/${l}?sheet=sell` },
        b: l < 20 ? { text: T.goBuy(l + 1), href: `/market/${l + 1}?sheet=buy` } : null,
      };
    if (result && !result.ok) {
      const left = available(result.from);
      return {
        primary: left > 0 ? '같은 단계 카드 고르기' : '+0 카드 조립하기',
        a: { text: T.goBuy(result.from), href: `/market/${result.from}?sheet=buy` },
        b: null,
      };
    }
    return { primary: null, a: { text: T.goSell(l), href: `/market/${l}?sheet=sell` }, b: l < 20 ? { text: T.goBuy(l + 1), href: `/market/${l + 1}?sheet=buy` } : null };
  });
  /** 강화 버튼 끝에 붙는 쓸 아이템 ('· 그리스 1 · 쿨러') */
  const itemTail = $derived(`${useThermal ? ` · 그리스 ${needThermal}` : ''}${useCooler ? ' · 쿨러' : ''}`);
  function primaryAction() {
    if (result && !result.ok && !result.cooled) {
      const lv = result.from;
      result = null;
      stage = 'idle';
      if (available(lv) > 0) selected = lv;
      else {
        selected = 0;
        assembleBtn?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        assembleBtn?.focus();
      }
      return;
    }
    enhance();
  }

  // ── 노트북 오른쪽 열 ──
  let wide = $state(false);
  let chartA = $state<any[]>([]);
  let chartB = $state<any[]>([]);
  let book = $state<any>(null);
  let stats = $state<any[]>([]);
  async function loadSide() {
    if (!wide || selected < 0) return;
    const from = Date.now() + app.offset - 3_600_000;
    const [a, b, s] = await Promise.all([
      api(`/market/${selected}/candles?interval=1m&from=${from}`),
      selected < 20 ? api(`/market/${selected + 1}/candles?interval=1m&from=${from}`) : Promise.resolve({ candles: [] }),
      api('/workshop/stats'),
    ]);
    chartA = a.candles;
    chartB = b.candles;
    stats = s.rows;
  }
  $effect(() => {
    void selected;
    void wide;
    loadSide().catch(() => {});
    if (!wide || selected < 0) return;
    const off = on(`book.${selected}`, (d) => (book = d));
    const iv = setInterval(() => loadSide().catch(() => {}), 30_000);
    return () => {
      off();
      clearInterval(iv);
    };
  });

  onMount(() => {
    if (app.summary?.captcha) captchaQ = app.summary.captcha;
    const mq = matchMedia('(min-width: 1024px)');
    wide = mq.matches;
    const onMq = () => (wide = mq.matches);
    mq.addEventListener('change', onMq);
    const kd = (e: KeyboardEvent) => {
      // 다른 버튼·링크·입력에 초점이 있으면 그 컨트롤의 Enter/Space를 가로채지 않는다
      // (예: '+0 팔러 가기'에서 Enter를 눌렀는데 강화가 되는 일)
      const t = e.target as HTMLElement | null;
      const onControl = !!t?.closest?.('a, button, input, select, textarea, [role="switch"], [role="button"], [tabindex]:not([tabindex="-1"])');
      if (askOpen || (onControl && t !== assembleBtn)) return;
      // 조립 버튼에서 Enter는 강화가 아니라 조립 한 번
      if (e.key === 'Enter' && t === assembleBtn) {
        e.preventDefault();
        if (!e.repeat && gate('assemble', e)) doAssemble(1000);
        return;
      }
      if (e.code === 'Space') {
        if (!e.repeat) holdDown(e);
        e.preventDefault();
      } else if (e.key === 'Enter' && !busy) {
        e.preventDefault();
        // 결과 뒤 600ms 동안, 그리고 키를 누른 채 반복되는 입력은 무시 (연타로 확인 없이 연속 강화되는 것 방지)
        if (e.repeat || performance.now() - readyAt < 600) return;
        if (!gate('enhance', e)) return;
        result ? primaryAction() : enhance();
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const i = owned.findIndex((o) => o.l === selected);
        const n = owned[i + (e.key === 'ArrowRight' ? 1 : -1)];
        if (n) pick(n.l);
      }
    };
    const ku = (e: KeyboardEvent) => e.code === 'Space' && holdUp();
    addEventListener('keydown', kd);
    addEventListener('keyup', ku);
    return () => {
      mq.removeEventListener('change', onMq);
      removeEventListener('keydown', kd);
      removeEventListener('keyup', ku);
      sfx.fanStop();
      app.holdFeed = false;
      app.fxBusy = false;
      clearTimeout(cineT);
    };
  });

  const open = $derived(app.event?.phase === 'open');
  const lowGold = $derived((app.bal?.gold ?? 0) < COST(selected));
  const spin = $derived(stage === 'burned' ? 'stop' : stage === 'tension' ? 'max' : stage === 'oc' ? (ocStep >= 2 ? 'fast' : 'normal') : 'slow');
  const dim = $derived(stage === 'prep' || stage === 'oc' || stage === 'tension' || stage === 'wait');
  const showLevel = $derived(shownLevel ?? selected);
  const goldAfter = $derived((app.bal?.gold ?? 0) - COST(selected));
</script>

{#if cine}
  <div
    class="focus"
    class:s-prep={stage === 'prep'}
    class:s-tension={stage === 'tension' || stage === 'wait'}
    class:s-ok={stage === 'success'}
    class:s-bad={stage === 'burned'}
    class:noflash={!fx.flash}
    style:--x="{spot.x}px"
    style:--y="{spot.y}px"
    style:--c={energy}
    style:--d={stage === 'prep' ? 0.85 : stage === 'oc' ? 0.92 + ocStep * 0.025 : stage === 'tension' || stage === 'wait' ? 1 : 0.12}
    aria-hidden="true"
    in:fade={{ duration: 200 }}
    out:fade={{ duration: 500 }}
  >
    <i class="dark"></i><i class="glow"></i>
  </div>
{/if}

<div class="ws page" class:dim class:cine>
  <h1 class="sr-only">강화</h1>
  <div class="left">
    <!-- ① 전력 + 조립 한 줄 (48px). 강화 중에는 조립을 잠근다 -->
    <section class="powerrow">
      <span class="row bolt"><Icon name="bolt" size={18} /></span>
      <div class="cells" role="meter" aria-valuemin="0" aria-valuemax="10" aria-valuenow={power.power} aria-label="전력">
        {#each Array(10) as _, i}
          {#key i < power.power}<span class="cell" class:on={i < power.power}></span>{/key}
        {/each}
      </div>
      <span class="t-micro num sub ptime">{power.power >= 10 ? '가득' : mss(power.nextMs)}</span>
      <button
        class="assemble"
        bind:this={assembleBtn}
        class:holding
        class:nopower={open && power.power < 1}
        class:locked={busy}
        class:shaking
        disabled={!open}
        aria-disabled={(open && power.power < 1) || busy}
        style:--p={holdProgress}
        onpointerdown={holdDown}
        onpointerup={holdUp}
        onpointerleave={holdUp}
        onpointercancel={holdUp}
        oncontextmenu={(e) => e.preventDefault()}
        ondblclick={(e) => !busy && gate('assemble', e) && doAssemble(1000)}
        aria-label={!open
          ? '개장 후에 조립할 수 있어요'
          : busy
            ? '강화 중에는 조립할 수 없어요'
            : power.power < 1
              ? `전력이 모자라요 · ${mss(power.nextMs)} 뒤 1칸 충전`
              : '꾹 눌러 +0 카드 조립 (화면 낭독기는 두 번 누르기)'}
      >
        <span class="ring" aria-hidden="true"></span>
        <span class="row">
          {#key snap}<span class="parts" class:go={snap > 0}><i></i><i></i><i></i></span>{/key}
          {#if !open || busy}<Icon name="lock" size={16} />{:else}<Icon name="driver" size={18} />{/if}
          <span class="alabel">{!open ? '개장 후' : power.power < 1 ? '전력 부족' : '꾹 눌러 조립'}</span>
        </span>
        {#key flyKey}{#if flyKey && !busy}<span class="fly"><CardGlyph level={0} width={40} spin="stop" glow={false} /></span>{/if}{/key}
      </button>
    </section>

    <!-- ② 카드 고르기 -->
    <div class="pickrow">
      <div class="hscroll picks" role="listbox" aria-label="강화할 카드">
        {#each owned as o (o.l)}
          <button class="chip" class:on={o.l === selected} role="option" aria-selected={o.l === selected} onclick={() => pick(o.l)}>
            <LevelBadge level={o.l} size="sm" />
            {#key o.q}<span class="num bump">×{o.q}</span>{/key}
          </button>
        {:else}
          <span class="t-caption sub">카드가 없어요. 위에서 조립하거나 거래 화면에서 매수하세요</span>
        {/each}
      </div>
      {#if available(0) > 0}<a class="t-micro sub sell0" href="/vault?sell0=1">+0 팔기</a>{/if}
    </div>

    <!-- ③ 강화 무대: 단계 · 확률 · 실패 결과 -->
    <div class="stage" bind:this={stageEl} class:burned={stage === 'burned' && reveal >= 1} class:cooledst={stage === 'cooled'}>
      {#key shakeKey}<div class="shaker" style:--amp="{shakeAmp}px" class:go={shakeAmp > 0} class:soft={slow}>
        {#key glitchKey}<div class="glitcher" class:go={glitchKey > 0}>
          <div class="cardwrap" bind:this={cardEl} class:prep={dim} style:--dir={slideDir}>
            {#if cine && dim}<span class="aura" class:hot={(stage === 'tension' || stage === 'wait') && !slow} style:--c={energy} style:--s={0.7 + ocStep * 0.1} transition:fade={{ duration: 250 }}></span>{/if}
            {#key showLevel + (result && !result.ok && !result.cooled ? 'x' : '')}
              <div class="slide" class:swap={stage === 'success' && reveal >= 1}>
                <CardGlyph level={result && !result.ok && !result.cooled ? result.from : showLevel} width={160} {spin} burned={stage === 'burned' && reveal >= 1} heat={(stage === 'tension' || stage === 'wait') && !slow ? 1 : 0} shake={(stage === 'tension' || stage === 'wait') && !slow} />
              </div>
            {/key}
            {#if greased}<span class="grease" out:fade={{ duration: 200 }}><i class="film"></i><i class="shine"></i></span>{/if}
            {#if fanOn}<span class="fanbadge" class:fast={stage === 'cooled'} transition:fade={{ duration: 200 }}><ItemIcon id="cooler" size={22} spin={stage !== 'cooled' || reveal < 3} /></span>{/if}
            {#key coolKey}{#if coolKey && stage === 'cooled' && reveal >= 3}<span class="fanbreak"><ItemIcon id="cooler" size={22} /></span>{/if}{/key}
            {#key waveKey}{#if waveKey && stage === 'success'}<span class="wave" style:--c={gradeColor(selected)}></span>{/if}{/key}
            {#if stage === 'burned' && reveal >= 1}<span class="soot"></span>{/if}
            {#if gradeUp && stage === 'success' && reveal >= 2}<span class="fill" style:--c={gradeColor(selected)}></span>{/if}
          </div>
        </div>{/key}
      </div>{/key}

      {#if dim}
        <div class="oc num" aria-hidden="true">
          <span class="mhz">{won(mhz)} MHz</span>
          {#if greased && greaseBonus > 0}<span class="gbadge"><ItemIcon id="thermal" size={14} />+{greaseBonus}%</span>{/if}
          <span class="thermo"><i style:transform="scaleY({thermo})" class:hot={thermo > 0.7}></i></span>
        </div>
      {:else if stage === 'cooled'}
        <div class="oc num" aria-hidden="true"><span class="thermo cool"><i style:transform="scaleY({thermo})"></i></span></div>
      {/if}

      {#if stage === 'success'}
        <div class="res ok">
          {#if reveal >= 3}<span class="big">성공! +{selected}</span>{/if}
          {#if gradeUp && reveal >= 2}<span class="t-caption" style:color={gradeInk(selected)}>{gradeUp}</span>{/if}
        </div>
      {:else if stage === 'cooled' && result}
        <div class="res cool">
          {#if reveal >= 3}
            <span class="big">쿨러가 막았어요</span>
            <span class="t-caption">+{result.from - 1}로 내려갔어요</span>
          {/if}
        </div>
      {:else if stage === 'burned' && result}
        <div class="res bad">{#if reveal >= 3}<span class="big">타버렸어요</span>{/if}</div>
      {:else if dim && slow}
        <div class="res wait" role="status">
          <span class="t-caption">서버 결과를 기다리는 중</span>
          <span class="waitbar"><i></i></span>
          <span class="t-micro sub">결과는 이미 정해졌고 골드·카드는 안전해요</span>
        </div>
      {:else if selected >= 0 && !dim}
        <div class="info">
          <div class="cur num">
            <span class="lvbox"><span class="t-micro sub">현재 강화</span><b class="lv" style:color={selected < 5 ? null : gradeInk(selected)}>+{selected}</b></span>
            {#if selected < 20}
              <span class="arrow sub" aria-hidden="true">→</span>
              <span class="lvbox"><span class="t-micro sub">성공하면</span><b class="lv next" style:color={selected + 1 < 5 ? null : gradeInk(selected + 1)}>+{selected + 1}</b></span>
            {/if}
          </div>
          {#if selected < 20}
            <div class="odds num">
              <span class="pct {oddsTone(pNow)}">
                성공 {#if useThermal && pNow !== pBase}<s class="sub t-caption">{Math.round(pBase * 100)}%</s> → {/if}<b><Counter value={Math.round(pNow * 100)} />%</b>
                {#if useThermal}<span class="plus">{pNow > pBase ? `+${Math.round((pNow - pBase) * 100)}%` : '최대'}</span>{/if}
              </span>
            </div>
            {#if app.bal?.test?.sure}
              <div class="t-caption failnote testsure">테스트 계정 · 항상 성공해요</div>
            {:else if useCooler}
              <div class="t-caption failnote cool">실패하면 +{selected - 1}로 내려가요</div>
            {:else}
              <div class="t-caption failnote danger">실패하면 카드가 타버려요{scrapDrop(selected) ? ` · 조각 ${scrapDrop(selected)}개` : ''}</div>
            {/if}
          {:else}
            <div class="t-headline" style="color:color-mix(in srgb, var(--g-myth) 60%, var(--text))">최대 단계 · 거래만 할 수 있어요</div>
          {/if}
        </div>
      {/if}
      <div class="sr-only" aria-live="polite">{announce}</div>
    </div>

    <!-- ④ 아이템 슬롯 (확률 · 보호) -->
    {#if selected < 20}
      <div class="slots" class:faded={dim}>
        <div class="slotwrap">
        <button class="slot" class:filled={useThermal} class:off={!thermalOk && !useThermal} onclick={() => (useThermal ? null : slotTap('thermal'))} aria-label={useThermal ? `확률 아이템: 그리스 ${needThermal}개 사용` : '확률 아이템 넣기'}>
          <span class="t-micro sub slab">확률</span>
          {#if useThermal}
            <span class="row sin"><ItemIcon id="thermal" size={20} /><span class="t-caption">그리스 {needThermal}개{busy ? '' : ` · 남음 ${Math.max(0, have.thermal - needThermal)}`}</span></span>
          {:else}
            <span class="row sin ghosticon"><ItemIcon id="thermal" size={20} /><span class="t-caption">+ 서멀 그리스</span></span>
          {/if}
        </button>
        <!-- 빼기 버튼은 슬롯 버튼 밖에 둔다 (버튼 안 버튼은 낭독기·키보드에서 섞였다) -->
        {#if useThermal}<button class="x" aria-label="그리스 빼기" disabled={busy} onclick={(e) => takeOut('thermal', e)}>✕</button>{/if}
        </div>
        <div class="slotwrap">
        <button class="slot" class:filled={useCooler} class:off={!coolerAllowed} onclick={() => (useCooler ? null : slotTap('cooler'))} aria-label={!coolerAllowed ? `쿨러는 +${COOLER_MIN}부터 쓸 수 있어요` : useCooler ? '보호 아이템: 쿨러 사용' : '보호 아이템 넣기'}>
          <span class="t-micro sub slab">보호</span>
          {#if !coolerAllowed}
            <span class="row sin ghosticon off2"><ItemIcon id="cooler" size={20} /><span class="t-caption sub">+{COOLER_MIN}부터</span></span>
          {:else if useCooler}
            <span class="row sin"><ItemIcon id="cooler" size={20} /><span class="t-caption">쿨러{busy ? '' : ` · 남음 ${Math.max(0, have.cooler - 1)}`}</span></span>
          {:else}
            <span class="row sin ghosticon"><ItemIcon id="cooler" size={20} /><span class="t-caption">+ 쿨러</span></span>
          {/if}
        </button>
        {#if useCooler}<button class="x" aria-label="쿨러 빼기" disabled={busy} onclick={(e) => takeOut('cooler', e)}>✕</button>{/if}
        </div>
      </div>
      {#if lastUsed && !busy && !useThermal && !useCooler && ((lastUsed.thermal && thermalOk) || (lastUsed.cooler && have.cooler > 0 && coolerAllowed))}
        <button class="lastbtn t-caption" onclick={putLast}>지난번처럼 넣기 · {lastUsed.thermal ? '그리스' : ''}{lastUsed.thermal && lastUsed.cooler ? ' + ' : ''}{lastUsed.cooler ? '쿨러' : ''}</button>
      {/if}
    {/if}

    <!-- ⑤ 판단 카드: 자리를 항상 지킨다 (연출 중에는 내용만 흐리게, 타버린 뒤에는 같은 자리에 요약) -->
    {#if selected >= 0 && (selected < 20 || result)}
      <section class="card surface judge t-body" class:faded={dim} aria-label="강화 판단">
        {#if result && !result.ok && !result.cooled && !busy}
          <div class="between"><span class="sub">잃은 가치</span><b class="num danger">약 {gold(result.lost)}</b></div>
          <div class="between"><span class="sub">떨어진 조각</span><span class="num">{#if result.scrap}<span class="row sin"><ItemIcon id="scrap" size={18} /> {result.scrap}개</span>{:else}없음{/if}</span></div>
          <div class="between"><span class="sub">남은 골드</span><b class="num em">{gold(app.bal?.gold ?? 0)}</b></div>
        {:else}
          <div class="between"><span>지금 매도하면</span><span class="num">{sellNow ? `약 ${gold(sellNow)}` : '매수 호가가 없어요'}</span></div>
          <div class="between"><span>성공 후 매도하면 <Hint text={`기대 가치(성공 확률 × 성공 후 받을 금액 − 강화 비용)는 약 ${gold(ev)}예요. 어느 쪽이 유리한지는 정해 주지 않아요.`} /></span><span class="num">{ifSuccess ? `약 ${gold(ifSuccess)}` : '매수 호가가 없어요'}</span></div>
          <div class="between"><span>강화 후 골드</span><b class="num em" class:danger={lowGold}>{lowGold ? `부족 (필요 ${gold(COST(selected))})` : gold(goldAfter)}</b></div>
        {/if}
      </section>
    {/if}

    <!-- ⑥ 하단 고정 바: 강화 버튼(비용만) + 매매 이동 -->
    <div class="actbar" class:ready={readyKey > 0}>
      {#key readyKey}
        <div class="mainbtn" class:blink={readyKey > 0}>
          {#if result && nextActions.primary && !busy}
            <Button onclick={(e) => gate('enhance', e) && primaryAction()} busy={busy} disabled={(result.ok || result.cooled) && (lowGold || available(selected) < 1)}>{nextActions.primary}</Button>
          {:else if selected < 20}
            <Button onclick={(e) => gate('enhance', e) && enhance()} {busy} disabled={!open || selected < 0 || available(selected) < 1 || lowGold}>
              {#if !open}개장 후에 강화할 수 있어요{:else if lowGold}골드가 부족해요{:else}강화하기 · {won(COST(selected))} G{itemTail}{/if}
            </Button>
          {:else}
            <Button disabled>최대 단계예요</Button>
          {/if}
        </div>
      {/key}
      <div class="row moves">
        <Button ghost onclick={() => goto(nextActions.a.href)}>{nextActions.a.text}</Button>
        {#if nextActions.b}<Button ghost onclick={() => goto(nextActions.b!.href)}>{nextActions.b.text}</Button>{/if}
      </div>
    </div>
  </div>

  {#if wide}
    <aside class="right stack">
      <div class="card">
        <div class="t-caption sub">+{selected} 카드 · 1시간 (1분 봉)</div>
        {#if prefs.chartV2 === 'line'}<LineChart points={chartA.map((c) => ({ t: c.t, v: c.c }))} height={120} />{:else}<CandleChart candles={chartA} height={120} intervalMs={60_000} />{/if}
      </div>
      {#if selected < 20}
        <div class="card">
          <div class="t-caption sub">+{selected + 1} 카드 · 1시간 (1분 봉)</div>
          {#if prefs.chartV2 === 'line'}<LineChart points={chartB.map((c) => ({ t: c.t, v: c.c }))} height={120} />{:else}<CandleChart candles={chartB} height={120} intervalMs={60_000} />{/if}
        </div>
      {/if}
      {#if book}
        <div class="card t-caption">
          <div class="sub">호가 (+{selected})</div>
          {#each book.asks.slice(0, 3).reverse() as [p, q]}<div class="between num"><span class="down">{T.sell} {won(p)}</span><span>{q}</span></div>{/each}
          {#each book.bids.slice(0, 3) as [p, q]}<div class="between num"><span class="up">{T.buy} {won(p)}</span><span>{q}</span></div>{/each}
        </div>
      {/if}
      <div class="card t-caption">
        <div class="sub">최근 10분 서버 전체 강화 결과</div>
        <table class="stats num">
          <thead><tr><th>강화</th><th>시도</th><th>실제 성공률</th><th>표시 확률</th></tr></thead>
          <tbody>
            {#each stats.filter((r) => r.tries > 0) as r}
              <tr><td>+{r.from}→+{r.from + 1}</td><td>{r.tries}</td><td>{Math.round((r.ok / r.tries) * 100)}%</td><td class="sub">{Math.round(r.p * 100)}%</td></tr>
            {/each}
          </tbody>
        </table>
        <div class="t-micro sub">단축키: 스페이스 길게 = 조립 · Enter = 강화 · ←→ = 단계 바꾸기</div>
      </div>
    </aside>
  {/if}
</div>

{#key flashKey}{#if flashKey}<div class="flash" class:gold={flashGold}></div>{/if}{/key}
{#key edgeKey}{#if edgeKey}<div class="edge" style:--c={gradeColor(selected)}></div>{/if}{/key}
{#key raysKey}{#if raysKey}<div class="rays"></div>{/if}{/key}
{#if scrapFly}
  {#key scrapFly.id}
    {#each Array(scrapFly.n) as _, i}
      <span class="scrapfly" style:--x0="{scrapFly.x}px" style:--y0="{scrapFly.y}px" style:--x1="{scrapFly.tx}px" style:--y1="{scrapFly.ty}px" style:animation-delay="{i * 80}ms"><ItemIcon id="scrap" size={20} /></span>
    {/each}
  {/key}
{/if}

<!-- 그리스 바르기 · 쿨러 달기: 가운데 창 -->
{#if itemSheet}
  {@const id = itemSheet}
  {@const n = have[id]}
  {@const need = id === 'thermal' ? needThermal : 1}
  {@const maxed = id === 'thermal' && appliedP(pBase, true) <= pBase}
  <Modal open={true} tone="info" title={id === 'thermal' ? '서멀 그리스 바르기' : '쿨러 달기'} oncancel={() => (itemSheet = null)}>
    {#snippet icon()}<span class="micon" class:cool={id === 'cooler'}><ItemIcon {id} size={26} /></span>{/snippet}
    <div class="iteminfo">
      <div class="between"><span class="sub">가진 수</span>{#key n}<b class="num bump">{n}개</b>{/key}</div>
      <div class="between"><span class="sub">이번에 쓰는 수</span><b class="num">{need}개</b></div>
      {#if id === 'thermal'}
        <div class="between"><span class="sub">+{selected} 성공 확률</span><b class="num">{#if maxed}{Math.round(pBase * 100)}%{:else}{Math.round(pBase * 100)}% → <span style:color="var(--i-thermal)">{Math.round(appliedP(pBase, true) * 100)}%</span>{/if}</b></div>
      {:else}
        <div class="between"><span class="sub">실패하면</span><b>타지 않고 +{selected - 1}로</b></div>
      {/if}
    </div>
    {#if maxed}
      <div class="t-caption sub">{app.bal?.test?.sure ? '테스트 계정은 항상 성공해서 바를 필요가 없어요' : `이미 최대 확률(${Math.round(pBase * 100)}%)이라 발라도 효과가 없어요`}</div>
    {:else if n < need}
      <div class="t-caption danger">{n ? `${need - n}개가 모자라요` : '가진 게 없어요'}</div>
    {/if}
    {#if id === 'thermal' && buyPlan}
      <div class="card surface craftbox">
        <div class="between craftline">
          <span class="row sin"><ItemIcon id="thermal" size={20} /><span class="buyinfo"><span class="num t-caption">개당 {gold(shopInfo?.price ?? 0)}</span><span class="num t-micro sub">남은 구매 한도 {shopInfo?.buyLeft ?? 0}개</span></span></span>
          <Button small ghost={maxed || n >= need} busy={buying} disabled={!!buyPlan.why} onclick={buyHere}>{buyPlan.qty}개 사기 · {gold(buyPlan.cost)}</Button>
        </div>
        {#if buyPlan.why}<div class="t-micro sub">{buyPlan.why}</div>{/if}
      </div>
    {/if}
    <div class="card surface craftbox">
      <div class="between craftline">
        <span class="row sin"><ItemIcon id="scrap" size={20} />{#key crafted}<span class="num t-caption" class:bump={crafted > 0}>가진 조각 {have.scrap}개 · {CRAFT_COST[id]}개 필요</span>{/key}</span>
        <Button small ghost busy={crafting} disabled={!open || have.scrap < CRAFT_COST[id]} onclick={() => craftHere(id)}>
          {have.scrap < CRAFT_COST[id] ? `${CRAFT_COST[id] - have.scrap}개 부족` : '만들기'}
        </Button>
      </div>
      <div class="t-micro sub">{open ? '부품 조각은 희귀(+10) 이상 카드가 탈 때와 정각 상자에서 나와요' : '개장 중에만 만들 수 있어요'}</div>
    </div>
    {#snippet actions()}
      {#if !maxed && n >= need}
        <Button onclick={() => putIn(id)}>{id === 'thermal' ? `바르기 · 그리스 ${need}개` : '달기 · 쿨러 1개'}</Button>
      {:else if n < need && id === 'cooler'}
        <Button ghost onclick={() => goto('/vault?tab=items')}>보관함에서 보기</Button>
      {/if}
      <Button ghost onclick={() => (itemSheet = null)}>닫기</Button>
    {/snippet}
  </Modal>
{/if}

<Sheet open={captchaQ !== null} title="사람인지 확인할게요" onclose={() => (captchaQ = null)}>
  <div class="stack">
    <div class="t-caption sub">같은 간격으로 계속 조립하고 있어서 확인이 필요해요.</div>
    <div class="t-title num">{captchaQ}</div>
    <input class="cap" inputmode="numeric" bind:value={captchaA} aria-label="답" />
    <Button onclick={solveCaptcha}>확인</Button>
  </div>
</Sheet>

<!-- +10 이상 확인 창: 잃을 수 있는 가치와 아이템 상태만 -->
<Modal
  bind:open={askOpen}
  title="+{askLevel} → +{askLevel + 1} 강화할까요?"
  tone={askLevel >= 15 && !useCooler ? 'danger' : 'warn'}
  confirmText="강화할게요 · {won(COST(askLevel))} G"
  confirmKind={askLevel >= 15 && !useCooler ? 'danger' : 'accent'}
  onconfirm={() => enhance(true)}
>
  <div class="ask-odds">
    <div><span class="sub t-caption">성공 확률</span><b class="t-title num {oddsTone(pNow)}">{Math.round(pNow * 100)}%</b>{#if useThermal}<span class="t-micro sub">그리스 {needThermal}개로 +{Math.round((pNow - pBase) * 100)}%p</span>{/if}</div>
    <div><span class="sub t-caption">실패하면</span>{#if app.bal?.test?.sure}<b class="t-headline testsure">테스트 계정 · 항상 성공</b>{:else if useCooler}<b class="t-headline cool">+{askLevel - 1}로 내려가요</b>{:else}<b class="t-headline danger">카드가 타버려요</b>{/if}</div>
  </div>
  <div class="card surface ask-sum">
    <div class="between"><span class="sub">잃을 수 있는 가치</span><b class="num danger">약 {gold(useCooler ? Math.max(0, (app.tickers[askLevel]?.valuation ?? 0) - (app.tickers[askLevel - 1]?.valuation ?? 0)) : (app.tickers[askLevel]?.valuation ?? 0))}</b></div>
    <div class="between"><span class="sub">넣은 아이템</span><span>{useThermal || useCooler ? `${useThermal ? `그리스 ${needThermal}개` : ''}${useThermal && useCooler ? ' · ' : ''}${useCooler ? '쿨러 1개' : ''}` : '없음'}</span></div>
  </div>
  {#if !useCooler && askLevel >= COOLER_MIN}<p class="t-caption cool">쿨러가 있으면 타지 않아요 (보유 {have.cooler}개)</p>{/if}
  <p class="t-caption sub">+{HIGH} 이상은 비싼 카드라 매번 확인해요.</p>
</Modal>

<style>
  .ask-odds {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .ask-odds > div {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 10px 12px;
    border-radius: 12px;
    border: 1px solid var(--line);
  }
  .ask-sum {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px;
  }
  .ws {
    display: flex;
    gap: 24px;
  }
  .left {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-width: 0;
  }
  .right {
    width: 360px;
    flex: none;
  }
  .ws > .left > :not(.stage) {
    transition: opacity 0.25s;
  }
  .ws.dim > .left > :not(.stage):not(.actbar) {
    opacity: 0.3;
    pointer-events: none;
  }
  /* ① 전력 + 조립: 한 줄 48px */
  .powerrow {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 48px;
  }
  .powerrow .cells {
    max-width: 200px;
  }
  .ptime {
    min-width: 34px;
  }
  .bolt {
    color: var(--power);
  }
  .cells {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(10, 1fr);
    gap: 4px;
  }
  .cell {
    height: 10px;
    border-radius: 3px;
    background: var(--line);
  }
  .cell.on {
    background: var(--power);
    animation: blinkOn 0.4s;
  }
  @keyframes blinkOn {
    50% {
      filter: brightness(1.5);
      transform: scaleY(1.3);
    }
  }
  .assemble {
    position: relative;
    flex: 1;
    min-width: 140px;
    height: 48px;
    padding: 0 12px;
    gap: 6px;
    border-radius: var(--r-btn);
    background: var(--surface);
    font-weight: 600;
    display: flex;
    align-items: center;
    justify-content: center;
    user-select: none;
    -webkit-user-select: none;
    touch-action: none;
    -webkit-touch-callout: none;
  }
  .assemble.locked {
    color: var(--text-sub);
    pointer-events: none;
  }
  .assemble.locked .ring {
    display: none;
  }
  .alabel {
    white-space: nowrap;
  }
  .assemble:disabled {
    color: var(--text-sub);
  }
  .assemble.nopower {
    cursor: not-allowed;
    /* 옅은 분홍 바탕에서도 4.5:1 이상 나오게 본문색 쪽으로 당긴다 */
    color: color-mix(in srgb, var(--danger) 80%, var(--text));
    background: color-mix(in srgb, var(--danger) 9%, var(--surface));
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--danger) 25%, transparent);
  }
  .assemble.nopower .parts i {
    background: currentColor;
    opacity: 0.35;
  }
  .assemble.nopower .ring {
    display: none;
  }
  .assemble.shaking {
    animation: shake 0.4s cubic-bezier(0.36, 0.07, 0.19, 0.97);
  }
  @keyframes shake {
    15%, 85% { transform: translateX(-2px); }
    30%, 70% { transform: translateX(4px); }
    45% { transform: translateX(-6px); }
    60% { transform: translateX(6px); }
  }
  .ring {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    padding: 3px;
    background: conic-gradient(from 0deg, var(--power) calc(var(--p) * 360deg), transparent 0);
    -webkit-mask:
      linear-gradient(#000 0 0) content-box,
      linear-gradient(#000 0 0);
    -webkit-mask-composite: xor;
    mask:
      linear-gradient(#000 0 0) content-box,
      linear-gradient(#000 0 0);
    mask-composite: exclude;
    pointer-events: none;
  }
  .parts {
    display: inline-flex;
    gap: 2px;
    margin-right: 4px;
  }
  .parts i {
    width: 6px;
    height: 6px;
    border-radius: 1px;
    background: var(--text-sub);
    opacity: 0.3;
  }
  .parts.go i {
    animation: click 0.36s forwards;
  }
  .parts.go i:nth-child(2) {
    animation-delay: 0.12s;
  }
  .parts.go i:nth-child(3) {
    animation-delay: 0.24s;
  }
  @keyframes click {
    from {
      transform: translateY(-8px);
      opacity: 0;
    }
    to {
      transform: none;
      opacity: 1;
      background: var(--power);
    }
  }
  .fly {
    position: absolute;
    left: 50%;
    top: 50%;
    pointer-events: none;
    animation: fly 0.4s cubic-bezier(0.3, 0, 0.6, 1) forwards;
  }
  @keyframes fly {
    0% {
      transform: translate(-50%, -50%) scale(0.6);
      opacity: 1;
    }
    60% {
      transform: translate(-80%, 0) scale(1);
    }
    100% {
      transform: translate(-140%, 60px) scale(0.5);
      opacity: 0;
    }
  }
  .pickrow {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .pickrow .picks {
    flex: 1;
    min-width: 0;
    margin-right: 0;
    padding-right: 0;
  }
  .sell0 {
    flex: none;
    text-decoration: underline;
    white-space: nowrap;
  }
  .picks .chip {
    height: 34px;
    padding: 0 10px;
  }
  .bump {
    display: inline-block;
    animation: bump 0.3s;
  }
  @keyframes bump {
    50% {
      transform: scale(1.3);
    }
  }
  /* ── 표준 연출: 화면을 거의 까맣게 덮고 가운데 카드만 띄운다 ── */
  .focus {
    position: fixed;
    inset: 0;
    z-index: 46;
    pointer-events: none;
  }
  .focus i {
    position: absolute;
    inset: 0;
    transition: opacity 0.3s ease-out;
  }
  .focus .dark {
    background: radial-gradient(circle at var(--x) var(--y), rgba(6, 6, 10, 0.9) 0, rgba(4, 4, 8, 0.97) 260px, #000 100%);
    opacity: var(--d);
  }
  /* 카드 뒤 후광 (카드보다 아래, 어둠보다 위) */
  .focus .glow {
    background: radial-gradient(circle at var(--x) var(--y), color-mix(in srgb, var(--c) 55%, transparent) 0, color-mix(in srgb, var(--c) 18%, transparent) 120px, transparent 210px);
    opacity: 0.5;
  }
  .focus.s-prep .glow {
    opacity: 0.2;
  }
  .focus.s-tension .glow {
    opacity: 1;
    animation: beat 0.5s ease-in-out infinite;
  }
  .focus.s-ok .glow {
    background: radial-gradient(circle at var(--x) var(--y), rgba(255, 255, 255, 0.9) 0, color-mix(in srgb, var(--c) 65%, transparent) 130px, transparent 380px);
    animation: release 0.9s ease-out forwards;
  }
  /* 번쩍임 끔: 흰 중심 없이 등급 색만 부드럽게 */
  .focus.s-ok.noflash .glow {
    background: radial-gradient(circle at var(--x) var(--y), color-mix(in srgb, var(--c) 45%, transparent) 0, transparent 300px);
  }
  .focus.s-bad .glow {
    background: radial-gradient(circle at var(--x) var(--y), rgba(255, 90, 40, 0.6) 0, rgba(140, 10, 0, 0.35) 200px, transparent 360px);
    animation: release 0.9s ease-out forwards;
  }
  @keyframes beat {
    50% {
      transform: scale(1.08);
      opacity: 0.7;
    }
  }
  @keyframes release {
    from {
      opacity: 1;
      transform: scale(0.85);
    }
    to {
      opacity: 0;
      transform: scale(1.2);
    }
  }
  /* 무대 전체가 아니라 카드만 어둠 위로 올린다 */
  .ws.cine .stage {
    z-index: auto;
  }
  .ws.cine .shaker {
    position: relative;
    z-index: 47;
  }
  /* 클럭·온도계·그리스 배지도 어둠 위로 */
  .ws.cine .oc {
    position: relative;
    z-index: 47;
    color: #fff;
  }
  .cardwrap {
    isolation: isolate;
  }
  .aura {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 230px;
    height: 230px;
    margin: -115px;
    z-index: -1;
    border-radius: 50%;
    pointer-events: none;
    background: conic-gradient(from 0deg, transparent, var(--c) 12%, transparent 28%, transparent 50%, var(--c) 62%, transparent 78%);
    -webkit-mask: radial-gradient(closest-side, transparent 64%, #000 70%, #000 76%, transparent 84%);
    mask: radial-gradient(closest-side, transparent 64%, #000 70%, #000 76%, transparent 84%);
    filter: blur(3px);
    transform: scale(var(--s));
    transition: transform 0.3s;
    animation: auraSpin 1.6s linear infinite;
  }
  .aura.hot {
    animation-duration: 0.5s;
    filter: blur(1.5px) brightness(1.5);
  }
  @keyframes auraSpin {
    to {
      rotate: 360deg;
    }
  }
  .stage {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 12px 0 4px;
    min-height: 230px;
    z-index: 5;
  }
  .shaker.go {
    animation: shake 0.08s 3;
  }
  @keyframes shake {
    25% {
      transform: translate(var(--amp), 0);
    }
    75% {
      transform: translate(calc(-1 * var(--amp)), 0);
    }
  }
  .glitcher.go {
    animation: glitch 0.16s steps(2) 2;
  }
  @keyframes glitch {
    0% {
      clip-path: inset(10% 0 60% 0);
      transform: translateX(-6px);
    }
    50% {
      clip-path: inset(50% 0 20% 0);
      transform: translateX(6px);
    }
    100% {
      clip-path: none;
      transform: none;
    }
  }
  .stage.burned {
    animation: desat 0.4s;
  }
  @keyframes desat {
    50% {
      filter: saturate(0.1);
    }
  }
  .cardwrap {
    position: relative;
    height: 112px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .cardwrap.prep {
    transform: scale(1.15);
  }
  .slide {
    animation: slideCard 0.18s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  @keyframes slideCard {
    from {
      transform: translateX(calc(var(--dir) * 40px));
      opacity: 0;
    }
  }
  .wave {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 120px;
    height: 120px;
    margin: -60px;
    border-radius: 50%;
    border: 3px solid var(--c);
    animation: wave 0.5s ease-out forwards;
    pointer-events: none;
  }
  @keyframes wave {
    from {
      transform: scale(0.6);
      opacity: 1;
    }
    to {
      transform: scale(2.2);
      opacity: 0;
    }
  }
  .fill {
    position: absolute;
    inset: 0;
    background: linear-gradient(to top, color-mix(in srgb, var(--c) 45%, transparent), transparent);
    mix-blend-mode: screen;
    animation: fillUp 0.4s ease-out forwards;
    pointer-events: none;
  }
  @keyframes fillUp {
    from {
      clip-path: inset(100% 0 0 0);
    }
    to {
      clip-path: inset(0 0 0 0);
      opacity: 0.6;
    }
  }
  .soot {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 160px;
    height: 100px;
    margin: -50px -80px;
    background: radial-gradient(closest-side, rgba(0, 0, 0, 0.7), transparent);
    animation: soot 0.3s ease-out forwards;
    pointer-events: none;
  }
  @keyframes soot {
    from {
      transform: scale(0.1);
      opacity: 0;
    }
  }
  .oc {
    display: flex;
    align-items: center;
    gap: 12px;
    font-weight: 700;
  }
  .mhz {
    min-width: 96px;
    text-align: right;
  }
  .thermo {
    width: 10px;
    height: 36px;
    border-radius: 5px;
    border: 1px solid var(--line);
    position: relative;
    overflow: hidden;
    background: var(--surface);
  }
  .thermo i {
    position: absolute;
    inset: 0;
    background: var(--warn);
    transform-origin: bottom;
    transition: transform 0.3s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .thermo i.hot {
    background: var(--danger);
  }
  .info,
  .res {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    text-align: center;
  }
  .cur {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .cur {
    align-items: flex-end;
    gap: 14px;
  }
  .lvbox {
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .cur .lv {
    font-size: 56px;
    line-height: 60px;
    font-weight: 800;
    letter-spacing: -0.03em;
  }
  .cur .lv.next {
    font-size: 40px;
    line-height: 60px;
    opacity: 0.85;
  }
  .cur .arrow {
    font-size: 28px;
    line-height: 60px;
  }
  .odds {
    display: flex;
    gap: 20px;
  }
  .odds > span {
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .odds .pct {
    font-size: 28px;
    line-height: 34px;
    font-weight: 800;
  }
  .odds .cost {
    font-size: 20px;
    line-height: 34px;
    font-weight: 700;
  }
  .res .big {
    font-size: 28px;
    font-weight: 800;
    animation: pop 0.45s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .res.ok .big {
    color: var(--success);
  }
  .res.bad .big {
    color: var(--danger);
  }
  @keyframes pop {
    from {
      transform: scale(0.3);
      opacity: 0;
    }
  }
  .judge {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .bold {
    font-weight: 800;
  }
  .moves {
    gap: 8px;
  }
  .flash {
    position: fixed;
    inset: 0;
    background: var(--knob);
    opacity: 0;
    z-index: 75;
    pointer-events: none;
    animation: flash 0.12s ease-out;
  }
  .flash.gold {
    background: var(--g-myth-2);
    animation: flash 0.5s ease-out;
  }
  @keyframes flash {
    from {
      opacity: 0.6;
    }
  }
  .edge {
    position: fixed;
    inset: 0;
    z-index: 74;
    pointer-events: none;
    box-shadow: inset 0 0 80px 10px var(--c);
    animation: edge 1s ease-out forwards;
  }
  @keyframes edge {
    to {
      opacity: 0;
    }
  }
  .rays {
    position: fixed;
    left: 50%;
    top: 260px;
    width: 600px;
    height: 600px;
    margin: -300px;
    z-index: 4;
    pointer-events: none;
    background: repeating-conic-gradient(from 0deg, color-mix(in srgb, var(--g-myth-2) 45%, transparent) 0deg 6deg, transparent 6deg 30deg);
    -webkit-mask: radial-gradient(closest-side, #000 20%, transparent);
    mask: radial-gradient(closest-side, #000 20%, transparent);
    animation: rays 2.5s linear forwards;
  }
  @keyframes rays {
    from {
      transform: rotate(0) scale(0.6);
      opacity: 0;
    }
    20% {
      opacity: 1;
    }
    to {
      transform: rotate(60deg) scale(1);
      opacity: 0;
    }
  }
  .stats {
    width: 100%;
    border-collapse: collapse;
    margin: 6px 0;
  }
  .stats th {
    text-align: left;
    font-weight: 500;
    color: var(--text-sub);
  }
  .stats td,
  .stats th {
    padding: 2px 0;
  }
  .cap {
    height: 48px;
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 0 14px;
    font-size: 17px;
    background: var(--bg);
  }
  /* ③ 무대 보조: 그리스 막 · 쿨러 팬 · 대기 안내 */
  /* 그리스 바르기: 카드 가운데 칩 위로 하늘색 반투명 막이 250ms 동안 퍼진 뒤, 긴장 내내 은은하게 빛이 흐른다 */
  .grease {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 150px;
    height: 84px;
    margin: -42px 0 0 -75px;
    pointer-events: none;
    z-index: 2;
  }
  .grease .film {
    position: absolute;
    inset: 0;
    border-radius: 42% / 50%;
    background: radial-gradient(ellipse at 50% 50%, color-mix(in srgb, var(--i-thermal) 60%, transparent) 0, color-mix(in srgb, var(--i-thermal) 38%, transparent) 55%, transparent 72%);
    box-shadow: 0 0 18px 2px color-mix(in srgb, var(--i-thermal) 35%, transparent);
    animation: spread 0.25s cubic-bezier(0.2, 0.8, 0.2, 1) both;
  }
  .grease .shine {
    position: absolute;
    inset: 0;
    border-radius: 42% / 50%;
    overflow: hidden;
    background: linear-gradient(110deg, transparent 35%, rgba(255, 255, 255, 0.55) 50%, transparent 65%);
    background-size: 260% 100%;
    animation: film 1.2s linear 0.25s infinite;
    opacity: 0.8;
  }
  @keyframes spread {
    from {
      transform: scale(0.15);
      opacity: 0;
    }
    60% {
      opacity: 1;
    }
    to {
      transform: scale(1);
      opacity: 1;
    }
  }
  @keyframes film {
    from { background-position: 130% 0; }
    to { background-position: -130% 0; }
  }
  .gbadge {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 1px 8px 1px 6px;
    border-radius: 999px;
    font-size: 13px;
    line-height: 20px;
    color: #fff;
    background: var(--i-thermal);
    box-shadow: 0 0 12px color-mix(in srgb, var(--i-thermal) 60%, transparent);
    animation: floatUp 0.25s cubic-bezier(0.2, 0.8, 0.2, 1) both;
  }
  .gbadge :global(svg g) {
    stroke: #fff;
  }
  @keyframes floatUp {
    from {
      transform: translateY(10px) scale(0.6);
      opacity: 0;
    }
  }
  .fanbadge,
  .fanbreak {
    position: absolute;
    right: -18px;
    top: -6px;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    color: var(--i-cooler);
    background: var(--surface);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--i-cooler) 40%, transparent);
  }
  .fanbadge.fast {
    box-shadow: 0 0 18px 2px color-mix(in srgb, var(--i-cooler) 60%, transparent);
  }
  .fanbreak {
    animation: fanbreak 0.6s ease-in forwards;
  }
  @keyframes fanbreak {
    to { transform: translateY(30px) rotate(40deg); opacity: 0; }
  }
  .stage.cooledst .cardwrap {
    filter: drop-shadow(0 0 14px color-mix(in srgb, var(--i-cooler) 55%, transparent));
  }
  .thermo.cool i {
    background: var(--i-cooler);
  }
  .res.cool .big {
    color: var(--i-cooler);
  }
  .cool {
    color: color-mix(in srgb, var(--i-cooler) 75%, var(--text));
  }
  .failnote.testsure,
  .testsure {
    color: #7048e8;
    font-weight: 600;
  }
  .failnote.danger {
    color: var(--danger);
  }
  .odds .plus {
    font-size: 13px;
    line-height: 18px;
    padding: 0 6px;
    border-radius: 999px;
    color: #fff;
    background: var(--i-thermal);
    animation: pop 0.35s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .odds .pct {
    flex-direction: row !important;
    gap: 6px;
    align-items: baseline !important;
  }
  .res.wait {
    gap: 6px;
  }
  .waitbar {
    width: 160px;
    height: 4px;
    border-radius: 2px;
    background: var(--line);
    overflow: hidden;
  }
  .waitbar i {
    display: block;
    height: 100%;
    width: 40%;
    background: var(--accent);
    animation: waitbar 1.2s ease-in-out infinite;
  }
  @keyframes waitbar {
    from { transform: translateX(-100%); }
    to { transform: translateX(250%); }
  }
  .shaker.soft {
    animation: none;
  }
  /* ④ 아이템 슬롯 */
  .slots {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .slot {
    position: relative;
    min-height: 56px;
    padding: 6px 12px;
    border-radius: 12px;
    border: 1.5px dashed var(--line);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 2px;
    text-align: left;
    color: var(--text-sub);
  }
  .slot.filled {
    border-style: solid;
    border-color: var(--accent);
    color: var(--text);
    background: color-mix(in srgb, var(--accent) 6%, var(--surface));
  }
  .slot.off {
    opacity: 0.55;
  }
  .slab {
    line-height: 1;
  }
  .sin {
    gap: 6px;
  }
  .slotwrap {
    position: relative;
    display: grid;
  }
  .slotwrap .x {
    position: absolute;
    right: 2px;
    top: 2px;
    width: 36px;
    height: 36px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    color: var(--text-sub);
    cursor: pointer;
  }
  /* 빈 슬롯: 색 바랜 아이콘으로 무엇을 넣는 칸인지 보여준다 */
  .ghosticon :global(svg) {
    flex: none;
    filter: grayscale(0.5);
    opacity: 0.7;
    transition: opacity 0.2s, filter 0.2s;
  }
  .slot:hover .ghosticon:not(.off2) :global(svg),
  .slot:focus-visible .ghosticon:not(.off2) :global(svg) {
    filter: none;
    opacity: 0.8;
  }
  .ghosticon.off2 :global(svg) {
    filter: grayscale(1);
    opacity: 0.5;
  }
  .lastbtn {
    align-self: flex-start;
    color: var(--accent);
    text-decoration: underline;
    margin-top: -6px;
  }
  .faded {
    transition: opacity 0.25s;
  }
  .pickitem {
    gap: 12px;
    align-items: flex-start;
  }
  .micon {
    width: 40px;
    height: 40px;
    border-radius: 12px;
    display: grid;
    place-items: center;
    background: color-mix(in srgb, var(--i-thermal) 14%, transparent);
  }
  .micon.cool {
    background: color-mix(in srgb, var(--i-cooler) 14%, transparent);
  }
  .iteminfo {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .buyinfo {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .craftbox {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px;
  }
  .craftline > :global(button) {
    flex: none;
    width: auto;
  }
  /* ⑤ 판단 카드 자리 고정 */
  .judge {
    min-height: 104px;
  }
  .danger {
    color: var(--danger);
  }
  /* ⑥ 하단 고정 바 (본문 칸 안, 탭바 위) */
  .actbar {
    position: sticky;
    bottom: calc(var(--nav-b) + var(--safe-b));
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 0 12px;
    min-height: 112px;
    background: linear-gradient(to bottom, transparent, var(--bg) 14px);
  }
  .moves {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .mainbtn.blink :global(button) {
    animation: ready 0.5s ease-out;
  }
  @keyframes ready {
    40% { box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 35%, transparent); }
  }
  .scrapfly {
    position: fixed;
    left: 0;
    top: 0;
    z-index: 80;
    pointer-events: none;
    color: var(--i-scrap);
    animation: scrapfly 0.7s cubic-bezier(0.5, 0, 0.7, 1) both;
  }
  @keyframes scrapfly {
    from { transform: translate(var(--x0), var(--y0)) scale(1); opacity: 1; }
    70% { opacity: 1; }
    to { transform: translate(var(--x1), var(--y1)) scale(0.5); opacity: 0; }
  }
  @media (prefers-reduced-motion: reduce) {
    .grease .film, .grease .shine, .gbadge, .waitbar i, .scrapfly, .fanbreak { animation: none; }
  }
  /* 휴대전화 가로: 높이가 360 안팎이라 세로로 쌓으면 하단 버튼 바가 카드 무대를 가렸다.
     무대는 왼쪽에 붙여 두고, 전력·카드 고르기·아이템·판단·버튼은 오른쪽 칸에 둔다 */
  @media (orientation: landscape) and (max-height: 499px) {
    .left {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
      column-gap: 16px;
      row-gap: 10px;
      align-items: start;
    }
    .left > * {
      grid-column: 2;
    }
    .left > .stage {
      grid-column: 1;
      grid-row: 1 / span 8;
      min-height: 0;
      padding-top: 4px;
      position: sticky;
      top: calc(var(--top-h) + var(--safe-t) + 4px);
    }
    .powerrow {
      height: 44px;
    }
    .judge {
      min-height: 0;
    }
    .actbar {
      position: static;
      min-height: 0;
      padding: 2px 0 8px;
      background: none;
    }
  }
</style>
