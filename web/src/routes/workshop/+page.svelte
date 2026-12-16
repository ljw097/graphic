<script lang="ts">
  // 작업실: 만들기 → 고르기 → 판단하기 → 강화하기 → 사고팔러 가기
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { api, ApiError, newKey } from '$lib/api';
  import { app, powerNow, available, toast, loadSummary } from '$lib/state.svelte';
  import { gold, won, mss, fee, gradeOf, gradeColor, gradeInk, oddsTone } from '$lib/format';
  import { fx } from '$lib/settings.svelte';
  import { haptic } from '$lib/haptics';
  import * as sfx from '$lib/sound';
  import { sparks, confetti, smoke, charge, burst, embers } from '$lib/fx';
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
  }

  // ── 판단 도우미 ──
  const t = $derived(app.tickers[selected]);
  const tn = $derived(app.tickers[selected + 1]);
  const sellNow = $derived(t?.bid ? t.bid - fee(t.bid) : 0);
  const ifSuccess = $derived(tn?.bid ? tn.bid - fee(tn.bid) : 0);
  const ev = $derived(ifSuccess ? P(selected) * ifSuccess - COST(selected) : 0);
  const best = $derived(Math.max(sellNow, ev));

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
    if (power.power < 1) {
      nudge();
      return;
    }
    if (!gate('assemble', e)) return;
    holding = true;
    holdStart = performance.now();
    const step = (now: number) => {
      if (!holding) return;
      if (macro.locked) {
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
    if (macro.locked) return;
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
  type Stage = 'idle' | 'prep' | 'oc' | 'tension' | 'wait' | 'success' | 'burned';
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
  let result = $state<null | { ok: boolean; from: number; lost: number }>(null);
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
    result = null;
    gradeUp = null;
    app.holdFeed = true;
    const key = newKey();
    const total = fx.enhanceMsFor(level);
    const k = total / 1800;
    clearTimeout(cineT);
    cine = total >= 1000;
    spot = stageCenter();
    energy = level + 1 < 5 ? '#8fb4ff' : gradeColor(level + 1);
    const req = api('/workshop/enhance', { method: 'POST', body: { level }, key }).then(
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
      const t0 = performance.now();
      while (!done && performance.now() - t0 < 3000) {
        pump();
        await wait(100);
      }
    }
    if (!done) {
      stage = 'wait';
      // 같은 요청 번호(멱등 키)로 결과를 다시 조회
      for (let i = 0; i < 10 && !done; i++) {
        await wait(1000);
        try {
          res = await api('/workshop/enhance', { method: 'POST', body: { level }, key });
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
    if (err || !res) {
      cine = false;
      stage = 'idle';
      busy = false;
      app.holdFeed = false;
      thermo = 0;
      toast(err instanceof ApiError ? `${err.message} · 골드와 카드는 그대로예요` : '결과를 받지 못했어요. 보관함의 강화 기록을 확인해 주세요', 'error');
      return;
    }
    if (res.balance) {
      app.bal = { ...app.bal!, ...res.balance };
      app.power = { ...res.balance.power, at: Date.now() };
    }
    if (app.summary) app.summary.lastEnhanced = res.newLevel ?? level;
    const ok = res.result === 'success';
    result = { ok, from: level, lost: res.lostValue || app.tickers[level]?.valuation || 0 };
    announce = ok ? `강화 성공. +${level + 1} 카드가 됐어요` : `+${level} 카드가 타버렸어요`;
    const c = stageCenter();
    if (ok) {
      stage = 'success';
      thermo = 0;
      if (fx.flash) flashKey++;
      waveKey++;
      if (cine) burst(c.x, c.y, level + 1 >= 10 ? 32 : 22, [energy, '#ffffff', energy]);
      haptic([20, 40, 20]);
      sfx.ding(level + 1 >= 10);
      const to = level + 1;
      if ([5, 10, 15, 18, 20].includes(to)) gradeUp = `${gradeOf(to).name} 등급 달성`;
      if (to >= 10) confetti(40, [gradeColor(to), '#ffffff', gradeColor(to)]);
      if (to >= 15) edgeKey++;
      if (to === 20) {
        raysKey++;
        flashGold = true;
        setTimeout(() => (flashGold = false), 2500);
      }
      selected = to;
    } else {
      stage = 'burned';
      thermo = 1;
      if (fx.flash) flashKey++;
      smoke(c.x, c.y, 15);
      if (cine) embers(c.x, c.y, 18);
      haptic(80);
      sfx.burn();
      if (fx.shake) {
        glitchKey++;
        shake(6, 200);
      }
    }
    // 결과가 나오면 어둠이 서서히 걷힌다
    if (cine) cineT = setTimeout(() => (cine = false), 900);
    await wait(total ? 450 : 0);
    busy = false;
    app.holdFeed = false;
    loadSummary().catch(() => {});
  }

  // ── 결과 후 버튼 ──
  const nextActions = $derived.by(() => {
    const l = selected;
    if (result?.ok) return { primary: l < 20 ? `한 번 더 강화 · ${Math.round(P(l) * 100)}% · ${won(COST(l))} G` : null, a: { text: `+${l} 매도하러 가기`, href: `/market/${l}?sheet=sell` }, b: l < 20 ? { text: `+${l + 1} 시세 보기`, href: `/market/${l + 1}` } : null };
    if (result && !result.ok) {
      const left = available(result.from);
      return {
        primary: left > 0 ? '같은 단계 카드 고르기' : '+0 카드 조립하기',
        a: { text: `+${result.from} 다시 매수하러 가기`, href: `/market/${result.from}?sheet=buy` },
        b: null,
      };
    }
    return { primary: null, a: { text: `+${l} 매도하러 가기`, href: `/market/${l}?sheet=sell` }, b: l < 20 ? { text: `+${l + 1} 매수하러 가기`, href: `/market/${l + 1}?sheet=buy` } : null };
  });
  function primaryAction() {
    if (result && !result.ok) {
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
  let chartA = $state<{ t: number; v: number }[]>([]);
  let chartB = $state<{ t: number; v: number }[]>([]);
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
    chartA = a.candles.map((c: any) => ({ t: c.t, v: c.c }));
    chartB = b.candles.map((c: any) => ({ t: c.t, v: c.c }));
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
      clearTimeout(cineT);
    };
  });

  const open = $derived(app.event?.phase === 'open');
  const lowGold = $derived((app.bal?.gold ?? 0) < COST(selected));
  const spin = $derived(stage === 'burned' ? 'stop' : stage === 'tension' ? 'max' : stage === 'oc' ? (ocStep >= 2 ? 'fast' : 'normal') : 'slow');
  const dim = $derived(stage === 'prep' || stage === 'oc' || stage === 'tension' || stage === 'wait');
  const showLevel = $derived(selected);
</script>

{#if cine}
  <div
    class="focus"
    class:s-prep={stage === 'prep'}
    class:s-tension={stage === 'tension' || stage === 'wait'}
    class:s-ok={stage === 'success'}
    class:s-bad={stage === 'burned'}
    style:--x="{spot.x}px"
    style:--y="{spot.y}px"
    style:--c={energy}
    style:--d={stage === 'prep' ? 0.85 : stage === 'oc' ? 0.92 + ocStep * 0.025 : stage === 'tension' || stage === 'wait' ? 1 : 0.4}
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
    <!-- ① 전력 -->
    <section class="power">
      <span class="row bolt"><Icon name="bolt" size={18} /></span>
      <div class="cells" role="meter" aria-valuemin="0" aria-valuemax="10" aria-valuenow={power.power} aria-label="전력">
        {#each Array(10) as _, i}
          {#key i < power.power}<span class="cell" class:on={i < power.power}></span>{/key}
        {/each}
      </div>
      <span class="t-caption num sub">{power.power >= 10 ? '가득 참' : `다음 ${mss(power.nextMs)}`}</span>
    </section>

    <!-- ② 조립 -->
    <button
      class="assemble"
      bind:this={assembleBtn}
      class:holding
      class:nopower={open && power.power < 1}
      class:shaking
      disabled={!open}
      aria-disabled={open && power.power < 1}
      style:--p={holdProgress}
      onpointerdown={holdDown}
      onpointerup={holdUp}
      onpointerleave={holdUp}
      onpointercancel={holdUp}
      oncontextmenu={(e) => e.preventDefault()}
      ondblclick={(e) => gate('assemble', e) && doAssemble(1000)}
      aria-label={!open
        ? '개장 후에 조립할 수 있어요'
        : power.power < 1
          ? `전력이 모자라요 · ${mss(power.nextMs)} 뒤 1칸 충전`
          : '꾹 눌러 +0 카드 조립 (화면 낭독기는 두 번 누르기)'}
    >
      <span class="ring" aria-hidden="true"></span>
      <span class="row">
        {#key snap}<span class="parts" class:go={snap > 0}><i></i><i></i><i></i></span>{/key}
        <Icon name="driver" size={20} />
        {#if !open}<Icon name="lock" size={16} /> 개장 후에 조립할 수 있어요
        {:else if power.power < 1}전력이 모자라요 · {mss(power.nextMs)}
        {:else}꾹 눌러 +0 카드 조립{/if}
      </span>
      {#key flyKey}{#if flyKey}<span class="fly"><CardGlyph level={0} width={40} spin="stop" glow={false} /></span>{/if}{/key}
    </button>

    <!-- ③ 내 카드 고르기 + 보유 골드 -->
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
    <div class="goldbox num" aria-label="보유 골드">
      <span class="t-micro sub">보유 골드</span>
      {#key app.bal?.gold}<b class="bump" class:danger={lowGold}>{gold(app.bal?.gold ?? 0)}</b>{/key}
    </div>
    </div>

    <!-- ④ 강화 무대 -->
    <div class="stage" bind:this={stageEl} class:burned={stage === 'burned'}>
      {#key shakeKey}<div class="shaker" style:--amp="{shakeAmp}px" class:go={shakeAmp > 0}>
        {#key glitchKey}<div class="glitcher" class:go={glitchKey > 0}>
          <div class="cardwrap" bind:this={cardEl} class:prep={dim} style:--dir={slideDir}>
            {#if cine && dim}<span class="aura" class:hot={stage === 'tension' || stage === 'wait'} style:--c={energy} style:--s={0.7 + ocStep * 0.1} transition:fade={{ duration: 250 }}></span>{/if}
            {#key selected + (result?.ok === false ? 'x' : '')}
              <div class="slide">
                <CardGlyph level={result && !result.ok ? result.from : showLevel} width={160} {spin} burned={stage === 'burned'} heat={stage === 'tension' || stage === 'wait' ? 1 : 0} shake={stage === 'tension' || stage === 'wait'} />
              </div>
            {/key}
            {#key waveKey}{#if waveKey && stage === 'success'}<span class="wave" style:--c={gradeColor(selected)}></span>{/if}{/key}
            {#if stage === 'burned'}<span class="soot"></span>{/if}
            {#if gradeUp && stage === 'success'}<span class="fill" style:--c={gradeColor(selected)}></span>{/if}
          </div>
        </div>{/key}
      </div>{/key}

      {#if dim}
        <div class="oc num" aria-hidden="true">
          <span class="mhz">{won(mhz)} MHz</span>
          <span class="thermo"><i style:transform="scaleY({thermo})" class:hot={thermo > 0.7}></i></span>
        </div>
      {/if}

      {#if stage === 'success'}
        <div class="res ok">
          <span class="big">성공!</span>
          {#if gradeUp}<span class="t-caption" style:color={gradeInk(selected)}>{gradeUp}</span>{/if}
          {#if selected < 20}<span class="t-caption sub num">다음 +{selected} → +{selected + 1} · 성공 <b class="em {oddsTone(P(selected))}">{Math.round(P(selected) * 100)}%</b> · 비용 <b class="em">{won(COST(selected))} G</b></span>{/if}
        </div>
      {:else if stage === 'burned' && result}
        <div class="res bad">
          <span class="big">타버렸어요</span>
          <span class="t-caption sub">약 {gold(result.lost)} 가치의 카드를 잃었어요</span>
        </div>
      {:else if stage === 'wait'}
        <div class="res"><span class="t-caption sub">결과를 확인하는 중이에요</span></div>
      {:else if selected >= 0}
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
              <span><span class="t-micro sub">성공 확률</span><b class="pct {oddsTone(P(selected))}">{Math.round(P(selected) * 100)}%</b></span>
              <span><span class="t-micro sub">강화 비용</span><b class="cost">{won(COST(selected))} G</b></span>
            </div>
            <div class="t-caption danger">실패하면 카드가 타버려요</div>
          {:else}
            <div class="t-headline" style="color:color-mix(in srgb, var(--g-myth) 60%, var(--text))">최대 단계 · 거래만 할 수 있어요</div>
          {/if}
        </div>
      {/if}
      <div class="sr-only" aria-live="polite">{announce}</div>
    </div>

    <!-- ⑤ 판단 도우미 + 강화 미리보기 (누르기 전에도 확인 창과 같은 내용을 보여 준다) -->
    {#if selected >= 0 && selected < 20 && !(result && !result.ok) && !dim}
      <section class="card surface judge t-body" aria-label="강화 미리보기">
        <div class="between"><span>지금 매도하면 <span class="t-micro sub">(강화 전 가치)</span></span><span class="num" class:bold={sellNow && sellNow === best}>{sellNow ? `약 ${gold(sellNow)}` : '매수 호가가 없어요'}</span></div>
        <div class="between"><span>성공 후 매도하면 <span class="t-micro sub">(강화 후 가치)</span></span><span class="num">{ifSuccess ? `약 ${gold(ifSuccess)}` : '매수 호가가 없어요'}</span></div>
        <div class="between">
          <span>강화의 기대 가치 <Hint text="성공 확률 × 성공했을 때 받을 금액 − 강화 비용. 지금 매도하면 받는 금액과 비교해 보세요. 어느 쪽이 유리한지는 정해 주지 않아요." /></span>
          <span class="num" class:bold={ev && ev === best}>{ifSuccess ? `약 ${gold(ev)}` : '–'}</span>
        </div>
        <div class="between"><span>실패하면</span><span class="danger">카드가 타버려요 (약 {gold(app.tickers[selected]?.valuation ?? 0)})</span></div>
        <div class="divider"></div>
        <div class="between">
          <span class="sub">보유 골드 → 강화 후</span>
          <span class="num"><b class="em" class:danger={lowGold}>{gold(app.bal?.gold ?? 0)}</b> → <b class="em" class:danger={lowGold}>{lowGold ? '부족' : gold((app.bal?.gold ?? 0) - COST(selected))}</b></span>
        </div>
      </section>
    {/if}

    <!-- ⑥ 주 버튼 -->
    {#if result && nextActions.primary}
      <Button onclick={(e) => gate('enhance', e) && primaryAction()} busy={busy} disabled={result.ok && (lowGold || available(selected) < 1)}>{nextActions.primary}</Button>
    {:else if selected < 20}
      <Button onclick={(e) => gate('enhance', e) && enhance()} {busy} disabled={!open || selected < 0 || available(selected) < 1 || lowGold}>
        {#if !open}개장 후에 강화할 수 있어요{:else if lowGold}골드가 부족해요(필요 {won(COST(selected))} G){:else}강화하기 · {won(COST(selected))} G{/if}
      </Button>
    {/if}

    <!-- ⑦ 매매 이동 -->
    <div class="row moves">
      <Button ghost onclick={() => goto(nextActions.a.href)}>{nextActions.a.text}</Button>
      {#if nextActions.b}<Button ghost onclick={() => goto(nextActions.b!.href)}>{nextActions.b.text}</Button>{/if}
    </div>
  </div>

  {#if wide}
    <aside class="right stack">
      <div class="card">
        <div class="t-caption sub">+{selected} 카드 · 1시간</div>
        <LineChart points={chartA} height={120} />
      </div>
      {#if selected < 20}
        <div class="card">
          <div class="t-caption sub">+{selected + 1} 카드 · 1시간</div>
          <LineChart points={chartB} height={120} />
        </div>
      {/if}
      {#if book}
        <div class="card t-caption">
          <div class="sub">호가 (+{selected})</div>
          {#each book.asks.slice(0, 3).reverse() as [p, q]}<div class="between num"><span class="down">매도 {won(p)}</span><span>{q}</span></div>{/each}
          {#each book.bids.slice(0, 3) as [p, q]}<div class="between num"><span class="up">매수 {won(p)}</span><span>{q}</span></div>{/each}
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

<Sheet open={captchaQ !== null} title="사람인지 확인할게요" onclose={() => (captchaQ = null)}>
  <div class="stack">
    <div class="t-caption sub">같은 간격으로 계속 조립하고 있어서 확인이 필요해요.</div>
    <div class="t-title num">{captchaQ}</div>
    <input class="cap" inputmode="numeric" bind:value={captchaA} aria-label="답" />
    <Button onclick={solveCaptcha}>확인</Button>
  </div>
</Sheet>

<Modal
  bind:open={askOpen}
  title="+{askLevel} → +{askLevel + 1} 강화할까요?"
  tone={askLevel >= 15 ? 'danger' : 'warn'}
  confirmText="강화할게요 · {won(COST(askLevel))} G"
  confirmKind={askLevel >= 15 ? 'danger' : 'accent'}
  onconfirm={() => enhance(true)}
>
  <div class="ask-odds">
    <div><span class="sub t-caption">성공 확률</span><b class="t-title num {oddsTone(P(askLevel))}">{Math.round(P(askLevel) * 100)}%</b></div>
    <div><span class="sub t-caption">강화 비용</span><b class="t-title num">{won(COST(askLevel))} G</b></div>
  </div>
  <div class="card surface ask-sum">
    <div class="between"><span class="sub">실패하면</span><span class="danger">카드가 타버려요 (약 {gold(app.tickers[askLevel]?.valuation ?? 0)} 가치)</span></div>
    <div class="between"><span class="sub">지금 매도하면</span><span class="num">{sellNow ? `약 ${gold(sellNow)}` : '매수 호가가 없어요'}</span></div>
    <div class="between"><span class="sub">성공 후 매도하면</span><span class="num">{ifSuccess ? `약 ${gold(ifSuccess)}` : '매수 호가가 없어요'}</span></div>
    <div class="between"><span class="sub">강화의 기대 가치</span><span class="num">{ifSuccess ? `약 ${gold(ev)}` : '–'}</span></div>
    <div class="between"><span class="sub">강화 뒤 남는 골드</span><b class="num em" class:danger={(app.bal?.gold ?? 0) - COST(askLevel) < COST(Math.min(askLevel + 1, 19))}>{gold((app.bal?.gold ?? 0) - COST(askLevel))}</b></div>
  </div>
  <p class="t-caption danger">+{HIGH} 이상은 비싼 카드라 매번 확인해요.</p>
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
  .ws.dim > .left > :not(.stage) {
    opacity: 0.4;
    pointer-events: none;
  }
  .power {
    display: flex;
    align-items: center;
    gap: 10px;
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
    height: 64px;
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
  .goldbox {
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    line-height: 1.2;
    white-space: nowrap;
  }
  .goldbox b {
    font-size: 16px;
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
</style>
