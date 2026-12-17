<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '$lib/api';
  import { app, holding } from '$lib/state.svelte';
  import { dir, won, chg } from '$lib/format';
  import { prefs, savePrefs } from '$lib/settings.svelte';
  import MarketRow from '$lib/components/MarketRow.svelte';
  import Icon from '$lib/components/Icon.svelte';
  import LineChart from '$lib/components/LineChart.svelte';
  import CandleChart from '$lib/components/CandleChart.svelte';

  type Filter = 'all' | 'mine' | 'fav' | 'common' | 'rare_g' | 'rare' | 'high';
  let filter = $state<Filter>('all');
  let sort = $state<'level' | 'change' | 'drop' | 'volume'>('level');
  let orderLevels = $state<Set<number>>(new Set());
  let indexHist = $state<{ t: number; v: number }[]>([]);
  let indexCandles = $state<any[]>([]);
  let showIndex = $state(false);
  let rumors = $state<any[]>([]);

  const FILTERS: [Filter, string][] = [
    ['all', '전체'],
    ['mine', '내 카드'],
    ['fav', '관심'],
    ['common', '+0~+4'],
    ['rare_g', '+5~+9'],
    ['rare', '+10~+14'],
    ['high', '+15 이상'],
  ];
  const closing = $derived(app.event?.phase === 'closing');

  const list = $derived.by(() => {
    let ts = app.tickers;
    if (filter === 'mine') ts = ts.filter((t) => holding(t.level) > 0 || orderLevels.has(t.level));
    else if (filter === 'fav') ts = ts.filter((t) => prefs.favorites.includes(t.level));
    else if (filter === 'common') ts = ts.filter((t) => t.level <= 4);
    else if (filter === 'rare_g') ts = ts.filter((t) => t.level >= 5 && t.level <= 9);
    else if (filter === 'rare') ts = ts.filter((t) => t.level >= 10 && t.level <= 14);
    else if (filter === 'high') ts = ts.filter((t) => t.level >= 15);
    if (sort === 'change') ts = [...ts].sort((a, b) => b.changePct - a.changePct);
    else if (sort === 'drop') ts = [...ts].sort((a, b) => a.changePct - b.changePct);
    else if (sort === 'volume') ts = [...ts].sort((a, b) => b.volume * b.price - a.volume * a.price);
    return ts;
  });

  onMount(() => {
    const load = () => {
      api('/market/index?interval=60')
        .then((r) => {
          indexHist = r.history.map((h: any) => ({ t: h.at ?? h.t, v: h.v ?? h.index }));
          indexCandles = r.candles ?? [];
        })
        .catch(() => {});
      api('/orders?status=open').then((r) => (orderLevels = new Set(r.items.map((o: any) => o.level)))).catch(() => {});
      api('/market/rumors').then((r) => (rumors = r.active)).catch(() => {});
    };
    load();
    const iv = setInterval(load, 30_000);
    return () => clearInterval(iv);
  });
</script>

<div class="page stack">
  <h1 class="t-title">거래</h1>

  <button class="card index between" onclick={() => (showIndex = !showIndex)} aria-expanded={showIndex}>
    <span class="t-caption sub">GPU 지수</span>
    <span class="num t-headline">{app.index.toFixed(2)} <span class="t-caption {dir(app.indexChange)}">{chg(app.indexChange)}</span></span>
  </button>
  {#if showIndex}
    <div class="card">{#if prefs.chartV2 === 'line'}<LineChart points={indexHist} height={120} showAxis />{:else}<CandleChart candles={indexCandles} height={140} intervalMs={60_000} />{/if}</div>
  {/if}

  {#each rumors as r (r.id)}
    <div class="card rumor t-caption"><span class="tag">소문</span> {r.text}</div>
  {/each}

  {#if prefs.marketHint}
    <div class="card hint t-caption">
      <div class="between">
        <b>처음이라면</b>
        <button class="t-caption sub" onclick={() => ((prefs.marketHint = false), savePrefs())} aria-label="안내 닫기"><Icon name="x" size={16} /></button>
      </div>
      카드를 누르면 가격 그래프와 호가를 볼 수 있어요. 매수한 가격보다 비싸게 매도하면 이익이에요. 거래할 때마다 0.25% 수수료가 붙어요.
    </div>
  {/if}

  {#if closing}
    <div class="card closing t-caption">마감 경매 중이에요. 지금 내는 주문은 마감 시각에 한 번에 체결돼요. 화면 가격은 <b>예상 마감가</b>예요. 마감 1분 전부터는 주문을 취소할 수 없고, 실제 마감은 6시간 시점에서 0~30초 사이 무작위로 정해져요.</div>
  {/if}

  <div class="hscroll filters">
    {#each FILTERS as [k, name]}
      <button class="chip" class:on={filter === k} onclick={() => (filter = k)}>{name}</button>
    {/each}
  </div>
  <div class="between t-caption sub head">
    <span>카드</span>
    <span class="sorts">
      <button class:on={sort === 'level'} onclick={() => (sort = 'level')}>단계순</button>
      <button class:on={sort === 'change'} onclick={() => (sort = 'change')}>많이 오른 순</button>
      <button class:on={sort === 'drop'} onclick={() => (sort = 'drop')}>많이 내린 순</button>
      <button class:on={sort === 'volume'} onclick={() => (sort = 'volume')}>거래 많은 순</button>
    </span>
  </div>

  <div class="rows">
    {#if list.length}<div class="mrow-head t-micro sub" aria-hidden="true"><span>단계</span><span class="r">가격 · 기준가 대비</span><span class="r">흐름</span><span class="r">보유</span></div>{/if}
    {#each list as t (t.level)}
      <MarketRow {t} held={holding(t.level)} {closing} />
    {:else}
      <div class="t-caption sub empty">
        {#if filter === 'mine'}가진 카드나 미체결 주문이 없어요{:else if filter === 'fav'}관심 카드가 없어요. 카드 화면에서 별을 눌러 추가해요{:else}불러오는 중…{/if}
      </div>
    {/each}
  </div>
  <a class="t-caption sub orders" href="/market/orders">내 주문 · 체결 내역 {app.pendingOrders ? `(미체결 ${won(app.pendingOrders)}건)` : ''} ›</a>
</div>

<style>
  .index {
    width: 100%;
    text-align: left;
  }
  .rumor .tag {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 6px;
    background: var(--warn);
    color: var(--on-warn);
    font-weight: 700;
    margin-right: 4px;
  }
  .hint {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .closing {
    border-color: var(--warn);
  }
  .filters .chip {
    height: 32px;
    padding: 0 12px;
  }
  .sorts {
    display: flex;
    gap: 0;
    margin: -11px -5px;
    white-space: nowrap;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .sorts::-webkit-scrollbar {
    display: none;
  }
  .head > span:first-child {
    flex: none;
    white-space: nowrap;
  }
  /* 글자만 보이는 정렬 버튼도 누르는 높이는 44px */
  .sorts button {
    min-height: 44px;
    padding: 0 5px;
  }
  .sorts button.on {
    color: var(--text);
    font-weight: 700;
  }
  .head {
    padding: 0 4px;
  }
  .rows {
    display: flex;
    flex-direction: column;
  }
  .empty {
    padding: 40px 0;
    text-align: center;
  }
  .orders {
    text-align: center;
    padding: 8px;
  }
</style>
