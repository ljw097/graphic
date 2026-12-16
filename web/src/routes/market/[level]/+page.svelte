<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { api, ApiError, newKey } from '$lib/api';
  import { app, available, holding, serverNow, toast, cancelFrozen } from '$lib/state.svelte';
  import { gold, won, pct, dir, clock, mss, gradeOf, gradeColor, stepTick, roundTick, tickSize, oddsTone } from '$lib/format';
  import { prefs, savePrefs } from '$lib/settings.svelte';
  import { haptic } from '$lib/haptics';
  import { on } from '$lib/live';
  import CardGlyph from '$lib/components/CardGlyph.svelte';
  import LevelBadge from '$lib/components/LevelBadge.svelte';
  import Price from '$lib/components/Price.svelte';
  import Button from '$lib/components/Button.svelte';
  import Sheet from '$lib/components/Sheet.svelte';
  import Hint from '$lib/components/Hint.svelte';
  import Icon from '$lib/components/Icon.svelte';
  import LineChart from '$lib/components/LineChart.svelte';
  import CandleChart from '$lib/components/CandleChart.svelte';
  import Modal from '$lib/components/Modal.svelte';
  import { macro, gate } from '$lib/macro.svelte';

  const level = $derived(Math.max(0, Math.min(20, Number(page.params.level) || 0)));
  const t = $derived(app.tickers[level]);
  const now = $derived((app.now, serverNow()));
  const vi = $derived(t && t.viUntil > now ? t.viUntil - now : 0);
  const ph = $derived(app.event?.phase ?? 'lobby');
  const canMarket = $derived(ph === 'open' && !vi && !t?.halted);

  // ── 차트 ──
  type Range = '10m' | '1h' | '6h';
  let range = $state<Range>('1h');
  let candles = $state<any[]>([]);
  let fillMarks = $state<{ t: number; side: 'buy' | 'sell' }[]>([]);
  const IV: Record<Range, { iv: string; ms: number; step: number }> = {
    '10m': { iv: '10s', ms: 600_000, step: 10_000 },
    '1h': { iv: '1m', ms: 3_600_000, step: 60_000 },
    '6h': { iv: '5m', ms: 21_600_000, step: 300_000 },
  };
  async function loadChart() {
    const { iv, ms } = IV[range];
    const r = await api(`/market/${level}/candles?interval=${iv}&from=${serverNow() - ms}`);
    candles = r.candles;
    chartNow = serverNow();
  }
  let chartNow = $state(0);
  function setChart(c: 'candle' | 'line') {
    prefs.chart = c;
    savePrefs();
  }
  const points = $derived(candles.map((c) => ({ t: c.t, v: c.c })));

  // ── 호가·체결 ──
  let book = $state<{ bids: [number, number][]; asks: [number, number][]; mine: number[] }>({ bids: [], asks: [], mine: [] });
  let trades = $state<{ id: number; price: number; qty: number; at: number; side: string }[]>([]);
  let myOrders = $state<any[]>([]);
  const maxQ = $derived(Math.max(1, ...book.bids.map((b) => b[1]), ...book.asks.map((a) => a[1])));

  async function loadMine() {
    const [o, f] = await Promise.all([api(`/orders?status=open&level=${level}`), api('/fills')]);
    myOrders = o.items;
    fillMarks = f.items.filter((x: any) => x.level === level).map((x: any) => ({ t: x.at, side: x.side }));
  }

  $effect(() => {
    void level;
    candles = [];
    book = { bids: [], asks: [], mine: [] };
    trades = [];
    loadChart().catch(() => {});
    loadMine().catch(() => {});
    api(`/market/${level}/orderbook`).then((b) => (book = b)).catch(() => {});
    const offB = on(`book.${level}`, (d) => (book = { bids: d.bids, asks: d.asks, mine: d.mine ?? book.mine }));
    const offT = on(`trades.${level}`, (d) => {
      trades = d.snapshot ? d.trades : [...d.trades, ...trades].slice(0, 30);
    });
    const offO = on('user.orders', () => loadMine().catch(() => {}));
    const iv = setInterval(() => loadChart().catch(() => {}), 10_000);
    return () => {
      offB();
      offT();
      offO();
      clearInterval(iv);
    };
  });
  $effect(() => {
    void range;
    loadChart().catch(() => {});
  });

  // ── 내 보유 ──
  const held = $derived(holding(level));
  const avgCost = $derived(app.summary?.avgCost?.[level] ?? 0);
  const fav = $derived(prefs.favorites.includes(level));
  function toggleFav() {
    prefs.favorites = fav ? prefs.favorites.filter((x) => x !== level) : [...prefs.favorites, level];
    savePrefs();
  }

  const depth = $derived(prefs.expert ? 10 : 5);
  /** 가진 카드를 지금 모두 매도하면 받는 대략의 금액 (최고 매수 호가 기준, 수수료 뺌) */
  const sellAll = $derived(held > 0 && t?.bid ? held * t.bid - Math.max(1, Math.round(held * t.bid * 0.0025)) : 0);

  // ── 주문 시트 ──
  let moreOpen = $state(false);
  let sheet = $state(false);
  let side = $state<'buy' | 'sell'>('buy');
  let type = $state<'market' | 'limit'>('market');
  let qty = $state(1);
  let price = $state(0);
  let tif = $state<'end' | '1h' | '10m'>('end');
  let quote = $state<any>(null);
  let submitting = $state(false);
  let bigOpen = $state(false);
  let qTimer: ReturnType<typeof setTimeout> | null = null;

  function openSheet(s: 'buy' | 'sell', p?: number) {
    side = s;
    type = p || !canMarket ? 'limit' : 'market';
    price = p ?? roundTick((s === 'buy' ? t?.ask || t?.price : t?.bid || t?.price) || 1);
    qty = 1;
    tif = 'end';
    bigOpen = false;
    sheet = true;
  }
  onMount(() => {
    const s = page.url.searchParams.get('sheet');
    if (s === 'buy' || s === 'sell') setTimeout(() => openSheet(s), 50);
  });

  $effect(() => {
    if (!sheet || type !== 'market') return;
    void qty, side, level;
    if (qTimer) clearTimeout(qTimer);
    qTimer = setTimeout(() => {
      api('/orders/quote', { method: 'POST', body: { level, side, qty } })
        .then((q) => (quote = q))
        .catch(() => (quote = null));
    }, 300);
  });
  // 가격 정해서 예약할 때 계산 (화면에서 바로)
  const limitCalc = $derived.by(() => {
    const amount = price * qty;
    const f = Math.max(1, Math.round(amount * 0.0025));
    return { amount, fee: f, total: side === 'buy' ? amount + f : amount - f };
  });
  const maxQty = $derived.by(() => {
    if (side === 'sell') return available(level);
    if (type === 'market') return quote?.maxQty ?? 0;
    return price > 0 ? Math.floor((app.bal?.gold ?? 0) / (price * 1.0025 + 1)) : 0;
  });
  const offTick = $derived(price > 0 && price % tickSize(price) !== 0);
  const outBand = $derived(t && price > 0 && (price < t.bandLo || price > t.bandHi));
  const totalNow = $derived(type === 'market' ? (quote?.total ?? 0) : limitCalc.total);
  /** 기획서 확인 단계: 매수 총액이 쓸 수 있는 골드의 50% 초과, 또는 지정가가 지금 가격보다 10% 넘게 불리할 때 */
  const goldRatio = $derived(side === 'buy' && (app.bal?.gold ?? 0) > 0 ? totalNow / (app.bal?.gold ?? 1) : 0);
  const refPrice = $derived(t?.price ?? 0);
  const worse = $derived(
    type === 'limit' && refPrice > 0 && price > 0 ? (side === 'buy' ? price / refPrice - 1 : 1 - price / refPrice) : 0,
  );
  const bigGold = $derived(goldRatio > 0.5);
  const badPrice = $derived(worse > 0.1);
  const big = $derived(bigGold || badPrice);
  const shortGold = $derived(side === 'buy' && totalNow > (app.bal?.gold ?? 0));
  const shortCards = $derived(side === 'sell' && qty > available(level));
  const invalid = $derived(qty < 1 || shortGold || shortCards || (type === 'limit' && (price < 1 || offTick || outBand)) || (type === 'market' && (!quote || quote.fillable < 1)));

  async function submit(confirmed = false) {
    if (invalid || submitting || macro.locked) return;
    if (big && !confirmed) {
      bigOpen = true;
      return;
    }
    submitting = true;
    try {
      const body: any = { level, side, type, qty };
      if (type === 'limit') {
        body.price = price;
        body.tif = tif;
      }
      const r = await api('/orders', { method: 'POST', body, key: newKey() });
      app.bal = { ...app.bal!, ...r.balance };
      haptic(15);
      const o = r.order;
      if (o.status === 'filled') toast(`+${level} 카드 ${o.filled}장을 ${side === 'buy' ? '샀어요' : '팔았어요'} · 평균 ${gold(o.avgPrice)}`, 'success');
      else if (o.filled > 0) toast(`${o.filled}장 체결, 나머지 ${o.qty - o.filled}장은 ${o.status === 'open' ? '미체결로 남아 있어요' : '취소됐어요'}`, 'success');
      else if (o.status === 'pending') toast('개장 경매에 주문을 넣었어요', 'success');
      else if (o.status === 'open') toast(`${gold(o.price)}에 지정가 주문을 냈어요`, 'success');
      else toast('맞는 상대가 없어서 체결되지 않았어요');
      sheet = false;
      loadMine().catch(() => {});
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '주문하지 못했어요', 'error');
    } finally {
      submitting = false;
      bigOpen = false;
    }
  }
  async function cancel(id: number) {
    try {
      await api(`/orders/${id}`, { method: 'DELETE', key: true });
      toast('주문을 취소했어요');
      loadMine().catch(() => {});
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '취소하지 못했어요', 'error');
    }
  }

  const P = $derived(app.rules?.enhance?.[level]);
  const g = $derived(gradeOf(level));
  const frozen = $derived((app.now, cancelFrozen()));
</script>

<div class="page stack detail">
  <h1 class="sr-only">+{level} 카드 시세</h1>
  <header class="between top">
    <button class="row back" onclick={() => (history.length > 1 ? history.back() : goto('/market'))} aria-label="뒤로"><Icon name="back" /></button>
    <span class="row"><LevelBadge {level} /> <span class="t-caption sub">GP{String(level).padStart(2, '0')} · {g.name}</span></span>
    <button class="fav" class:on={fav} onclick={toggleFav} aria-label={fav ? '관심 해제' : '관심 추가'} aria-pressed={fav}><Icon name="star" size={22} /></button>
  </header>

  {#if t}
    <section class="head">
      <div class="glyph"><CardGlyph {level} width={96} /></div>
      <div>
        {#if ph === 'closing' && t.expected}
          <div class="t-caption sub">예상 마감가</div>
          <Price price={t.expected} />
        {:else}
          <div class="t-display num"><Price price={t.price} flash={t.flash} flashKey={t.flashAt} muted={t.noTrade} /></div>
        {/if}
        <div class="t-caption num {dir(t.changePct)}">
          {t.changePct > 0 ? '▲' : t.changePct < 0 ? '▼' : '–'} {pct(t.changePct)}
          <span class="sub">{t.price === t.ref ? `기준가 ${won(t.ref)} G와 같아요` : `기준가 ${won(t.ref)} G보다 ${won(Math.abs(t.price - t.ref))} G ${t.price > t.ref ? '올랐어요' : '내렸어요'}`}</span>
        </div>
        {#if prefs.expert}<div class="t-micro sub num">이번 시간 고가 {won(t.high)} · 저가 {won(t.low)} · 누적 거래량 {won(t.volume)}장</div>{/if}
        <div class="t-micro sub num">가격 제한 범위 {won(t.bandLo)} ~ {won(t.bandHi)} G <Hint text="기준가의 ±30% 안에서만 거래할 수 있어요. 기준가는 매시 정각에 새로 정해져요." /></div>
      </div>
    </section>
    {#if vi}<div class="card warn t-caption">VI 발동: 가격이 너무 빨리 움직여 {mss(vi)} 동안 거래를 멈춰요. 그동안 낸 지정가 주문은 VI가 풀릴 때 한 가격에 체결돼요.</div>{/if}
    {#if t.halted}<div class="card warn t-caption">운영자가 이 카드 거래를 잠시 멈췄어요.</div>{/if}
  {/if}

  <section class="card">
    <div class="between">
      <div class="seg small">
        {#each ['10m', '1h', '6h'] as r}
          <button class:on={range === r} onclick={() => (range = r as Range)}>{r === '10m' ? '10분' : r === '1h' ? '1시간' : '전체'}</button>
        {/each}
      </div>
      <div class="seg small" role="group" aria-label="그래프 모양">
        <button class:on={prefs.chart !== 'line'} onclick={() => setChart('candle')}>봉</button>
        <button class:on={prefs.chart === 'line'} onclick={() => setChart('line')}>선</button>
      </div>
    </div>
    {#if prefs.chart !== 'line'}
      <CandleChart {candles} height={220} intervalMs={IV[range].step} now={chartNow} markers={fillMarks} />
    {:else}
      <LineChart {points} height={200} markers={fillMarks} showAxis />
    {/if}
  </section>

  {#if held > 0}
    <section class="card mine t-body">
      <div class="between"><span class="sub">내가 가진 카드</span><span class="num"><b class="em">{held}장</b>{app.bal?.cardsRes[level] ? ` (주문에 묶임 ${app.bal.cardsRes[level]})` : ''}</span></div>
      <div class="between"><span class="sub">평가액</span><span class="num">{gold(held * (t?.valuation ?? 0))}</span></div>
      {#if avgCost}<div class="between"><span class="sub">평균 단가</span><span class="num">{gold(avgCost)}</span></div>{/if}
      {#if sellAll}
        <div class="between"><span class="sub">지금 매도하면</span><span class="num">약 {gold(sellAll)}{#if avgCost}<span class="t-caption {dir(sellAll - avgCost * held)}"> ({sellAll - avgCost * held >= 0 ? '+' : '−'}{won(Math.abs(sellAll - avgCost * held))} G)</span>{/if}</span></div>
      {/if}
      {#if level < 20}<a class="t-caption link" href="/workshop?level={level}">이 카드 강화하기 ›</a>{/if}
    </section>
  {/if}

  {#if myOrders.length}
    <section class="card">
      <div class="t-caption sub">내 미체결 주문{frozen ? ' · 마감 1분 전이라 취소할 수 없어요' : ''}</div>
      {#each myOrders as o (o.id)}
        <div class="between t-caption order">
          <span class={o.side === 'buy' ? 'up' : 'down'}>{o.side === 'buy' ? '매수' : '매도'}</span>
          <span class="num">{won(o.price)} G × {o.qty - o.filled}{o.filled ? ` (체결 ${o.filled})` : ''}</span>
          {#if !frozen}<button class="sub" onclick={() => cancel(o.id)}>취소</button>{/if}
        </div>
      {/each}
    </section>
  {/if}

  <div class="two">
    <section class="card book">
      <div class="between t-caption sub"><span>호가</span><Hint text="위쪽은 매도 호가, 아래쪽은 매수 호가예요. 가격을 누르면 그 가격으로 지정가 주문을 시작해요." /></div>
      {#each [...book.asks.slice(0, depth)].reverse() as [p, q] (p)}
        <button class="lvl ask" onclick={() => openSheet('buy', p)}>
          <span class="bar" style:width="{(q / maxQ) * 100}%"></span>
          <span class="num down">{won(p)}</span><span class="num">{q}</span>{#if book.mine.includes(p)}<span class="me">내 주문</span>{/if}
        </button>
      {/each}
      <div class="mid t-micro sub num">
        {#if prefs.expert}
          {t?.ask && t?.bid ? `스프레드 ${won(t.ask - t.bid)} G` : '—'} · 매도 잔량 {won(book.asks.reduce((a, x) => a + x[1], 0))} · 매수 잔량 {won(book.bids.reduce((a, x) => a + x[1], 0))}
        {:else}{t?.ask && t?.bid ? `호가 차이 ${won(t.ask - t.bid)} G` : '—'}{/if}
      </div>
      {#each book.bids.slice(0, depth) as [p, q] (p)}
        <button class="lvl bid" onclick={() => openSheet('sell', p)}>
          <span class="bar" style:width="{(q / maxQ) * 100}%"></span>
          <span class="num up">{won(p)}</span><span class="num">{q}</span>{#if book.mine.includes(p)}<span class="me">내 주문</span>{/if}
        </button>
      {/each}
      {#if !book.asks.length && !book.bids.length}<div class="t-caption sub">호가가 없어요</div>{/if}
    </section>

    <section class="card trades">
      <div class="t-caption sub">최근 거래</div>
      {#each trades.slice(0, prefs.expert ? 30 : 10) as x (x.id)}
        <div class="between t-caption num tr">
          <span class="sub">{clock(x.at)}</span>
          <span class={x.side === 'buy' ? 'up' : 'down'}>{won(x.price)}</span>
          <span>{x.qty}</span>
        </div>
      {:else}
        <div class="t-caption sub">아직 거래가 없어요</div>
      {/each}
    </section>
  </div>

  {#if P}
    <section class="card t-caption sub">
      +{level} → +{level + 1} 강화: 성공 <b class="em {oddsTone(P.p)}">{Math.round(P.p * 100)}%</b> · 비용 <b class="em">{won(P.cost)} G</b>
    </section>
  {/if}
  <div class="spacer"></div>
</div>

<div class="actions">
  <Button kind="up" onclick={() => openSheet('buy')} disabled={ph === 'closed'}>매수</Button>
  <Button kind="down" onclick={() => openSheet('sell')} disabled={ph === 'closed' || available(level) < 1}>{available(level) < 1 && ph !== 'closed' ? '가진 카드가 없어요' : '매도'}</Button>
</div>

<Sheet bind:open={sheet} title="+{level} 카드 {side === 'buy' ? '매수' : '매도'}">
  <div class="stack os">
    <div class="seg">
      <button class:on={side === 'buy'} onclick={() => (side = 'buy')}>매수</button>
      <button class:on={side === 'sell'} onclick={() => (side = 'sell')}>매도</button>
    </div>
    <div class="seg">
      <button class:on={type === 'market'} disabled={!canMarket} onclick={() => (type = 'market')}>시장가</button>
      <button class:on={type === 'limit'} onclick={() => (type = 'limit')}>지정가</button>
    </div>
    {#if !canMarket && ph !== 'closed'}<div class="t-micro sub">{ph === 'lobby' ? '개장 전에는 지정가 주문만 낼 수 있어요. 개장 순간 한 가격에 체결돼요.' : ph === 'closing' ? '마감 경매 중에는 지정가 주문만 낼 수 있어요.' : '지금은 지정가 주문만 낼 수 있어요.'}</div>{/if}

    {#if type === 'limit'}
      <label class="field">
        <span class="t-caption sub">가격 (G)</span>
        <span class="stepper">
          <button onclick={() => (price = stepTick(price, -1))} aria-label="한 단위 내리기">−</button>
          <input class="num" inputmode="numeric" bind:value={price} aria-label="가격" />
          <button onclick={() => (price = stepTick(price, 1))} aria-label="한 단위 올리기">+</button>
        </span>
        {#if offTick}<span class="t-micro danger">{won(tickSize(price))} G 단위로 정해 주세요 <button class="link" onclick={() => (price = roundTick(price))}>맞추기</button></span>{/if}
        {#if outBand && t}<span class="t-micro danger">가격 제한 범위({won(t.bandLo)}~{won(t.bandHi)} G)를 벗어났어요</span>{/if}
      </label>
    {/if}

    <label class="field">
      <span class="between"><span class="t-caption sub">수량 (장)</span><span class="t-micro sub">최대 {won(maxQty)}장</span></span>
      <span class="stepper">
        <button onclick={() => (qty = Math.max(1, qty - 1))} aria-label="한 장 빼기">−</button>
        <input class="num" inputmode="numeric" bind:value={qty} aria-label="수량" />
        <button onclick={() => (qty += 1)} aria-label="한 장 더하기">+</button>
      </span>
      <span class="row quick">
        {#each [1, 5, 10] as n}
          <button class="chip" onclick={() => (qty = n)}>{n}</button>
        {/each}
        <button class="chip" onclick={() => (qty = Math.max(1, maxQty))}>최대</button>
      </span>
    </label>

    {#if type === 'limit'}
      <details class="more" bind:open={moreOpen}>
        <summary class="t-caption sub">더 보기 · 유효기간 {tif === 'end' ? '마감까지' : tif === '1h' ? '1시간' : '10분'}</summary>
        <div class="seg small">
          <button class:on={tif === 'end'} onclick={() => (tif = 'end')}>마감까지</button>
          <button class:on={tif === '1h'} onclick={() => (tif = '1h')}>1시간</button>
          <button class:on={tif === '10m'} onclick={() => (tif = '10m')}>10분</button>
        </div>
      </details>
    {/if}

    <div class="between t-body have">
      {#if side === 'buy'}<span class="sub">쓸 수 있는 골드</span><b class="num em" class:danger={shortGold}>{gold(app.bal?.gold ?? 0)}</b>
      {:else}<span class="sub">팔 수 있는 카드</span><b class="num em" class:danger={shortCards}>{available(level)}장</b>{/if}
    </div>
    <div class="card calc t-body">
      {#if type === 'market'}
        {#if !quote}<div class="sub t-caption">계산 중…</div>
        {:else if quote.fillable < 1}<div class="danger t-caption">{side === 'buy' ? '지금은 매도 호가가 없어요' : '지금은 매수 호가가 없어요'}. 지정가 주문을 내 보세요.</div>
        {:else}
          <div class="between"><span class="sub">예상 평균 가격</span><span class="num">{gold(quote.avgPrice)}</span></div>
          {#if quote.fillable < qty}<div class="t-micro warnc">지금은 {quote.fillable}장만 {side === 'buy' ? '매수' : '매도'}할 수 있어요. 나머지는 취소돼요.</div>{/if}
          <div class="between"><span class="sub">수수료</span><span class="num">{gold(quote.fee)}</span></div>
          <div class="between"><b>{side === 'buy' ? '내는 금액' : '받는 금액'}</b><b class="num">{gold(quote.total)}</b></div>
        {/if}
      {:else}
        <div class="between"><span class="sub">금액</span><span class="num">{gold(limitCalc.amount)}</span></div>
        <div class="between"><span class="sub">수수료</span><span class="num">{gold(limitCalc.fee)}</span></div>
        <div class="between"><b>{side === 'buy' ? '묶이는 금액' : '받을 금액'}</b><b class="num">{gold(limitCalc.total)}</b></div>
      {/if}
      {#if totalNow > 0}<div class="between"><span class="sub">거래 후 남는 골드</span><span class="num">{gold((app.bal?.gold ?? 0) + (side === 'buy' ? -totalNow : totalNow))}</span></div>{/if}
      {#if shortGold}<div class="t-micro danger">골드가 부족해요</div>{/if}
      {#if shortCards}<div class="t-micro danger">팔 수 있는 카드는 {available(level)}장이에요</div>{/if}
    </div>

    {#if big && !invalid}<div class="t-caption warnc">{bigGold ? `쓸 수 있는 골드의 ${Math.round(goldRatio * 100)}%를 쓰는 주문이에요.` : `지금 가격보다 ${Math.round(worse * 100)}% ${side === 'buy' ? '비싸게 매수' : '싸게 매도'}하는 주문이에요.`} 주문 전에 한 번 더 확인할게요.</div>{/if}
    <Button kind={side === 'buy' ? 'up' : 'down'} busy={submitting} disabled={invalid} onclick={(e) => gate('order', e) && submit()}>
      {ph === 'closing' ? '마감가로 지정가 주문' : `${qty}장 ${type === 'market' ? '시장가' : '지정가'} ${side === 'buy' ? '매수' : '매도'}`}{totalNow > 0 ? ` · ${gold(totalNow)}` : ''}
    </Button>
  </div>
</Sheet>

<Modal
  bind:open={bigOpen}
  title={bigGold ? '큰 주문이에요' : '불리한 가격이에요'}
  tone={goldRatio >= 0.8 || worse >= 0.2 ? 'danger' : 'warn'}
  confirmText={side === 'buy' ? '그래도 매수할게요' : '그래도 매도할게요'}
  cancelText="다시 볼게요"
  confirmKind={side === 'buy' ? 'up' : 'down'}
  busy={submitting}
  onconfirm={() => submit(true)}
>
  {#if bigGold}<p class="big-lead">이 주문은 쓸 수 있는 골드의 <b class="num">{Math.round(goldRatio * 100)}%</b>를 써요.</p>{/if}
  {#if badPrice}<p class="big-lead">주문 가격이 지금 가격({gold(refPrice)})보다 <b class="num danger">{Math.round(worse * 100)}%</b> {side === 'buy' ? '비싸요' : '싸요'}.</p>{/if}
  <div class="card surface big-sum">
    <div class="between"><span class="sub">주문</span><b>+{level} 카드 {qty}장 {side === 'buy' ? '매수' : '매도'}</b></div>
    <div class="between"><span class="sub">방식</span><span>{type === 'market' ? '시장가' : `지정가 ${gold(price)}`}</span></div>
    {#if type === 'market' && quote}<div class="between"><span class="sub">예상 평균 가격</span><span class="num">{gold(quote.avgPrice)}</span></div>{/if}
    <div class="between"><span class="sub">{side === 'buy' ? '내는 금액' : '받는 금액'} (수수료 포함)</span><b class="num">{gold(totalNow)}</b></div>
    {#if side === 'buy'}<div class="between"><span class="sub">주문 후 쓸 수 있는 골드</span><span class="num">{gold((app.bal?.gold ?? 0) - totalNow)}</span></div>{/if}
  </div>
  {#if side === 'buy'}
    <p class="t-caption sub">한 종목에 자산이 몰리면 가격이 떨어질 때 손실이 커요. 가격과 수량을 다시 확인해 주세요.</p>
  {:else}
    <p class="t-caption sub">한 번에 많이 팔면 낮은 가격까지 내려가며 체결될 수 있어요. 가격과 수량을 다시 확인해 주세요.</p>
  {/if}
</Modal>

<style>
  .big-lead {
    margin: 0;
  }
  .big-sum {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px;
  }
  .detail {
    padding-bottom: 96px;
  }
  .top {
    position: sticky;
    top: 0;
  }
  .fav {
    color: var(--text-sub);
  }
  .fav.on {
    color: color-mix(in srgb, var(--g-myth) 75%, var(--text));
  }
  .fav.on :global(path) {
    fill: currentColor;
  }
  .head {
    display: flex;
    gap: 14px;
    align-items: center;
  }
  .glyph {
    flex: none;
  }
  .warn {
    border-color: var(--warn);
  }
  .seg.small button {
    height: 30px;
    font-size: 13px;
    padding: 0 10px;
  }
  .mine {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .link {
    color: var(--accent);
  }
  .order {
    padding: 6px 0;
    border-bottom: 1px solid var(--line);
  }
  .two {
    display: grid;
    grid-template-columns: 1fr;
    gap: 12px;
  }
  @media (min-width: 720px) {
    .two {
      grid-template-columns: 1.2fr 1fr;
    }
  }
  .lvl {
    position: relative;
    display: grid;
    grid-template-columns: 1fr auto auto;
    gap: 8px;
    width: 100%;
    padding: 5px 6px;
    font-size: 14px;
    text-align: left;
    border-radius: 6px;
  }
  .lvl .bar {
    position: absolute;
    right: 0;
    top: 2px;
    bottom: 2px;
    border-radius: 4px;
    opacity: 0.12;
    z-index: 0;
  }
  .lvl > :not(.bar) {
    position: relative;
  }
  .ask .bar {
    background: var(--down);
  }
  .bid .bar {
    background: var(--up);
  }
  .me {
    font-size: 11px;
    color: var(--accent);
  }
  .mid {
    text-align: center;
    padding: 4px 0;
  }
  .tr {
    padding: 3px 0;
  }
  .spacer {
    height: 20px;
  }
  .actions {
    position: fixed;
    left: 0;
    right: 0;
    bottom: calc(56px + var(--safe-b));
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    padding: 8px 16px;
    background: linear-gradient(transparent, var(--bg) 30%);
    z-index: 20;
  }
  @media (min-width: 1024px) {
    .actions {
      left: 220px;
      bottom: 0;
      max-width: 720px;
    }
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .stepper {
    display: grid;
    grid-template-columns: 48px 1fr 48px;
    border: 1px solid var(--line);
    border-radius: 12px;
    overflow: hidden;
  }
  .stepper button {
    font-size: 20px;
    background: var(--surface);
  }
  .stepper input {
    height: 48px;
    text-align: center;
    border: 0;
    font-size: 18px;
    background: var(--bg);
    color: var(--text);
    min-width: 0;
  }
  .quick .chip {
    height: 30px;
  }
  .more summary {
    cursor: pointer;
    min-height: 44px;
    display: flex;
    align-items: center;
  }
  .more .seg {
    margin-top: 6px;
  }
  .calc {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .warnc {
    color: var(--warn-ink);
  }
</style>
