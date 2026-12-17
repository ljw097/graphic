<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '$lib/api';
  import { app, powerNow } from '$lib/state.svelte';
  import { gold, dir, clock, chg } from '$lib/format';
  import Counter from '$lib/components/Counter.svelte';
  import LineChart from '$lib/components/LineChart.svelte';
  import LevelBadge from '$lib/components/LevelBadge.svelte';
  import Price from '$lib/components/Price.svelte';
  import Spark from '$lib/components/Spark.svelte';
  import Icon from '$lib/components/Icon.svelte';
  import { on } from '$lib/live';
  import ItemIcon from '$lib/components/ItemIcon.svelte';
  import { items } from '$lib/state.svelte';

  let history = $state<{ t: number; v: number }[]>([]);
  let activity = $state<{ at: number; text: string; type: string }[]>([]);
  let expand = $state(false);
  let rankGlow = $state(false);
  let prevRank = 0;

  async function load() {
    const [h, a] = await Promise.all([api('/me/assets/history'), api('/me/activity')]);
    history = h.points.map((p: any) => ({ t: p.at, v: p.total }));
    activity = a.items.slice(0, 5);
  }
  onMount(() => {
    load().catch(() => {});
    const offB = on('user.balance', () => setTimeout(() => api('/me/activity').then((a) => (activity = a.items.slice(0, 5))).catch(() => {}), 200));
    const t = setInterval(() => load().catch(() => {}), 60_000);
    return () => {
      offB();
      clearInterval(t);
    };
  });

  const s = $derived(app.summary);
  const total = $derived(app.bal?.total ?? s?.total ?? 0);
  const startTotal = $derived(s?.startTotal ?? 11_000);
  const change = $derived(total / startTotal - 1);
  // 내역은 서버가 계산한 값을 그대로 쓴다 (R9). 실시간 시세로 다시 계산하면 총자산과 합이 어긋난다.
  const bd = $derived(s?.breakdown as { gold: number; cards: number; reserved: number } | undefined);
  const cardValue = $derived(bd ? bd.cards : app.bal && app.tickers.length ? app.bal.cards.reduce((sum, q, l) => sum + q * (app.tickers[l]?.valuation ?? 0), 0) : 0);
  const resValue = $derived(bd ? bd.reserved : app.bal && app.tickers.length ? app.bal.goldRes + app.bal.cardsRes.reduce((sum, q, l) => sum + q * (app.tickers[l]?.valuation ?? 0), 0) : 0);
  const it = $derived(items());
  const itemN = $derived(it.thermal + it.cooler + it.scrap);
  const goldAvail = $derived(bd ? bd.gold : (app.bal?.gold ?? 0));
  const comp = $derived.by(() => {
    const sum = goldAvail + cardValue + resValue || 1;
    return [goldAvail / sum, cardValue / sum, resValue / sum];
  });
  const rank = $derived(app.rank);
  $effect(() => {
    const r = rank?.rank ?? 0;
    if (prevRank && r && r < prevRank) {
      rankGlow = true;
      setTimeout(() => (rankGlow = false), 600);
    }
    prevRank = r;
  });
  const power = $derived(powerNow());
  const cards = $derived(app.bal ? app.bal.cards.reduce((a, b) => a + b, 0) + app.bal.cardsRes.reduce((a, b) => a + b, 0) : 0);
  const movers = $derived.by(() => {
    const ts = app.tickers.filter((t) => !t.noTrade);
    const sorted = [...ts].sort((a, b) => b.changePct - a.changePct);
    return { up: sorted.slice(0, 2), down: sorted.slice(-2).reverse() };
  });
  const situation = $derived.by(() => {
    const ev = app.event;
    if (ev && (ev.phase === 'closing' || (ev.phase === 'open' && ev.closingAt - (app.now + app.offset) < 10 * 60_000))) return { text: '곧 마감 경매예요. 마지막 가격을 정할 시간이에요', href: '/market/orders', go: '주문 보기' };
    if (power.power >= 10 && ev?.phase === 'open') return { text: '전력이 가득 찼어요. 카드를 조립하러 가볼까요?', href: '/workshop', go: '조립하기' };
    const href: string = s?.situationLink ?? '/workshop';
    const go = href.startsWith('/workshop') ? '강화하기' : href === '/market/orders' ? '주문 보기' : href.startsWith('/market/') ? '시세 보기' : '가기';
    return { text: s?.situation ?? '', href, go };
  });
</script>

<div class="page home">
  <section class="hello">
    <h1 class="t-title">{app.me?.nickname} 님</h1>
  </section>
  {#if situation.text}
    <a class="card sit between" href={situation.href}>
      <span class="t-body">{situation.text}</span>
      <span class="t-caption row go">{situation.go} <Icon name="chev" size={14} /></span>
    </a>
  {/if}

  <div class="cols">
    <div class="col">
      <button class="card total" onclick={() => (expand = !expand)} aria-expanded={expand}>
        <div class="between">
          <span class="t-caption sub">총자산</span>
          <span class="row"><span class="num t-caption {dir(change)}">{chg(change)}</span><span class="chev sub" class:open={expand} aria-hidden="true">⌄</span></span>
        </div>
        <div class="t-display"><Counter value={total} /> G</div>
        <LineChart points={history} height={48} showAxis={false} />
        <div class="bar" aria-hidden="true">
          <span style:transform="scaleX({comp[0]})" class="b0"></span>
          <span style:transform="translateX({comp[0] * 100}%) scaleX({comp[1]})" class="b1"></span>
          <span style:transform="translateX({(comp[0] + comp[1]) * 100}%) scaleX({comp[2]})" class="b2"></span>
        </div>
        <div class="legend t-micro sub row"><i class="b0"></i>골드 <i class="b1"></i>카드 <i class="b2"></i>주문에 묶임</div>
        {#if expand}
          <div class="breakdown t-caption">
            <div class="between"><span>골드</span><b class="num em">{gold(goldAvail)}</b></div>
            <div class="between"><span>카드 평가액</span><span class="num">{gold(cardValue)}</span></div>
            <div class="between"><span>주문에 묶임</span><span class="num">{gold(resValue)}</span></div>
            <div class="between sub"><span>시작 자산</span><span class="num">{gold(startTotal)}</span></div>
          </div>
        {/if}
      </button>

      <a class="card rank" class:glow={rankGlow} href="/rank">
        <div class="between">
          <span class="t-caption sub">순위 <span class="t-micro">(사람만)</span></span>
          <span class="t-caption row">보기 <Icon name="chev" size={14} /></span>
        </div>
        {#if rank}
          <div class="row" style="gap:10px">
            <span class="t-title num">{#key rank.rank}<span class="odo">{rank.rank}위</span>{/key}</span>
            <span class="t-caption sub num">/ {rank.of}명</span>
            {#if rank.change}<span class="num t-caption {rank.change > 0 ? 'up' : 'down'}">{rank.change > 0 ? '▲' : '▼'}{Math.abs(rank.change)}</span>{/if}
          </div>
          <div class="t-caption sub num">{rank.rank > 1 ? `${rank.rank - 1}위까지 ${gold(rank.gapToNext)}` : '1위예요! 자리를 지키세요'}</div>
        {:else}
          <div class="t-caption sub">순위를 계산하고 있어요 (30초마다)</div>
        {/if}
      </a>

      <div class="chips">
        <a class="chip num" class:full={power.power >= 10} href="/workshop"><Icon name="bolt" size={16} /> {power.power}/10</a>
        <a class="chip num" href="/market/orders">주문 {app.pendingOrders}</a>
        <a class="chip num" href="/vault">카드 {cards}장</a>
        <a class="chip num" href="/vault?tab=items"><ItemIcon id="thermal" size={16} /> 아이템 {itemN}</a>
      </div>
    </div>

    <div class="col">
      <section class="card">
        <a class="between" href="/market">
          <span class="t-headline">GPU 지수 <span class="num">{app.index.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}</span></span>
          <span class="num t-caption {dir(app.indexChange)}">{chg(app.indexChange)}</span>
        </a>
        <div class="movers">
          <div class="t-micro sub">많이 오른 카드</div>
          {#each movers.up as t (t.level)}
            <a class="mv" href="/market/{t.level}"><LevelBadge level={t.level} /><Price price={t.price} change={t.changePct} flash={t.flash} flashKey={t.flashAt} /><Spark data={t.spark} /></a>
          {/each}
          <div class="t-micro sub" style="margin-top:8px">많이 내린 카드</div>
          {#each movers.down as t (t.level)}
            <a class="mv" href="/market/{t.level}"><LevelBadge level={t.level} /><Price price={t.price} change={t.changePct} flash={t.flash} flashKey={t.flashAt} /><Spark data={t.spark} /></a>
          {/each}
        </div>
      </section>

      <section class="card">
        <div class="t-headline">최근 활동</div>
        {#if activity.length}
          <ul class="acts">
            {#each activity as a (a.at + a.text)}
              <li class="between t-caption"><span class="row">{#if a.type === 'item'}<ItemIcon id={a.text.includes('쿨러') ? 'cooler' : a.text.includes('조각') ? 'scrap' : 'thermal'} size={14} />{/if}{a.text}</span><span class="sub num">{clock(a.at).slice(0, 5)}</span></li>
            {/each}
          </ul>
        {:else}
          <div class="t-caption sub">아직 활동이 없어요</div>
        {/if}
      </section>
    </div>
  </div>
</div>

<style>
  .home {
    display: flex;
    flex-direction: column;
    gap: var(--gap);
  }
  .hello h1 {
    margin: 0;
  }
  .hello {
    padding: 8px 0 0;
  }
  .sit {
    gap: 10px;
    align-items: center;
  }
  .sit .go {
    flex: none;
    color: var(--accent);
    font-weight: 600;
  }
  .chev {
    display: inline-block;
    margin-left: 6px;
    transition: transform 0.2s;
  }
  .chev.open {
    transform: rotate(180deg);
  }
  .cols {
    display: flex;
    flex-direction: column;
    gap: var(--gap);
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: var(--gap);
  }
  .total {
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
  }
  .bar {
    position: relative;
    height: 8px;
    border-radius: 4px;
    overflow: hidden;
    background: var(--surface);
  }
  /* 세 칸을 겹쳐 놓고 위치·배율만 바꿔 다시 배치 없이 움직인다 */
  .bar span {
    position: absolute;
    inset: 0;
    transform-origin: left;
    transition: transform var(--standard);
  }
  .b0 {
    background: var(--text);
  }
  .b1 {
    background: var(--text-sub);
  }
  .b2 {
    background: var(--line);
  }
  .legend i {
    width: 8px;
    height: 8px;
    border-radius: 2px;
    display: inline-block;
    margin-left: 6px;
  }
  .breakdown {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-top: 8px;
    border-top: 1px solid var(--line);
    animation: fadein 0.18s;
  }
  @keyframes fadein {
    from {
      opacity: 0;
    }
  }
  .rank {
    display: flex;
    flex-direction: column;
    gap: 4px;
    transition: border-color 0.6s;
  }
  .rank.glow {
    border-color: var(--success);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--success) 25%, transparent);
  }
  .odo {
    display: inline-block;
    animation: odo 0.45s cubic-bezier(0.22, 1, 0.36, 1);
  }
  @keyframes odo {
    from {
      transform: translateY(60%);
      opacity: 0;
    }
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .chips .chip {
    flex: 1 1 auto;
    justify-content: center;
    white-space: nowrap;
  }
  /* 좁은 폰에서는 2칸씩 두 줄 */
  @media (max-width: 400px) {
    .chips .chip {
      flex-basis: calc(50% - 4px);
    }
  }
  .chip.full {
    border-color: var(--warn);
    color: var(--warn-ink);
  }
  .movers {
    margin-top: 10px;
  }
  .mv {
    display: grid;
    grid-template-columns: 52px minmax(0, 1fr) 56px;
    align-items: center;
    gap: 8px;
    min-height: 40px;
  }
  .acts {
    list-style: none;
    margin: 8px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .acts li {
    animation: push 0.18s ease-out;
  }
  @keyframes push {
    from {
      transform: translateY(-8px);
      opacity: 0;
    }
  }
  /* 노트북 이상, 그리고 휴대전화 가로(폭은 넓고 높이가 낮음)에서는 두 칸 */
  @media (min-width: 1024px), (orientation: landscape) and (max-height: 499px) and (min-width: 640px) {
    .cols {
      flex-direction: row;
      align-items: flex-start;
    }
    .col {
      flex: 1;
    }
  }
</style>
