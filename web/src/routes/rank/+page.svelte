<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { flip } from 'svelte/animate';
  import { api } from '$lib/api';
  import { app } from '$lib/state.svelte';
  import { gold, ago, pct, won } from '$lib/format';
  import { on } from '$lib/live';
  import LevelBadge from '$lib/components/LevelBadge.svelte';
  import Sheet from '$lib/components/Sheet.svelte';
  import LineChart from '$lib/components/LineChart.svelte';
  import Icon from '$lib/components/Icon.svelte';

  type Row = { id: number; rank: number; nickname: string; kind: string; total: number; topLevel: number; change: number; growth1h: number; label?: string; tone?: string };
  let metric = $state<'total' | '1h'>('total');
  let scope = $state<'human' | 'all'>('human');
  let rows = $state<Row[]>([]);
  let next = $state<number | null>(null);
  let count = $state(0);
  let at = $state(0);
  let loading = $state(true);
  let detail = $state<any>(null);
  let sheet = $state(false);
  let listEl: HTMLDivElement | undefined = $state();
  let myVisible = $state(false);
  // 가상 목록 (AI 포함 약 1,130줄)
  let scrollTop = $state(0);
  let viewH = $state(800);
  const ROW = 56;

  async function load(reset = true) {
    const limit = scope === 'all' ? 200 : 50;
    const cursor = reset ? 0 : (next ?? 0);
    const r = await api(`/rankings?scope=${scope}&metric=${metric}&cursor=${cursor}&limit=${limit}`);
    const prev = new Map(rows.map((x) => [x.id, x.rank]));
    const items: Row[] = r.items.map((x: Row) => {
      const p = prev.get(x.id);
      return { ...x, tone: reset && p && p !== x.rank ? (x.rank < p ? 'rise' : 'fall') : '' };
    });
    rows = reset ? items : [...rows, ...items];
    next = r.next;
    count = r.count;
    at = r.at;
    loading = false;
    if (scope === 'all' && reset) while (next !== null && rows.length < count) await load(false);
  }
  onMount(() => {
    load();
    return on('ranking.updated', () => load());
  });
  function setTab(m: typeof metric) {
    metric = m;
    loading = true;
    load();
  }
  function setScope(s: typeof scope) {
    scope = s;
    rows = [];
    loading = true;
    load();
  }
  async function open(r: Row) {
    detail = { ...r, loading: true };
    sheet = true;
    detail = { ...r, ...(await api(`/rankings/accounts/${r.id}`)) };
  }
  const me = $derived(rows.find((r) => r.id === app.me?.id) ?? (app.rank ? { ...app.rank, id: app.me?.id } : null));
  function scrollToMe() {
    const i = rows.findIndex((r) => r.id === app.me?.id);
    if (i < 0) return;
    if (scope === 'all') window.scrollTo({ top: (listEl?.offsetTop ?? 0) + i * ROW - 200, behavior: 'smooth' });
    else document.getElementById('r' + app.me?.id)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  function onScroll() {
    scrollTop = window.scrollY - (listEl?.offsetTop ?? 0);
    viewH = innerHeight;
    if (scope === 'human' && next !== null && innerHeight + scrollY > document.body.scrollHeight - 200) load(false);
    const el = document.getElementById('r' + app.me?.id);
    if (el) {
      const b = el.getBoundingClientRect();
      myVisible = b.top > 0 && b.bottom < innerHeight - 120;
    } else myVisible = false;
  }
  const virt = $derived.by(() => {
    if (scope !== 'all') return { start: 0, end: rows.length };
    const start = Math.max(0, Math.floor(scrollTop / ROW) - 10);
    return { start, end: Math.min(rows.length, start + Math.ceil(viewH / ROW) + 20) };
  });
  const now = $derived(app.now);
  void tick;
</script>

<svelte:window onscroll={onScroll} />

<div class="page">
  <div class="between head">
    <h1 class="t-title"><a href="/" class="row"><Icon name="back" /> 순위</a></h1>
    <span class="t-caption sub">{at ? `${ago(now - at)} 갱신` : ''}</span>
  </div>
  {#if app.event?.phase === 'closing'}
    <div class="notice t-caption">마감 경매 중 · 최종 순위는 마감 가격으로 다시 계산돼요</div>
  {/if}
  <div class="between controls">
    <div class="tabs" style:--x={metric === 'total' ? 0 : 1}>
      <button class:on={metric === 'total'} onclick={() => setTab('total')}>총자산</button>
      <button class:on={metric === '1h'} onclick={() => setTab('1h')}>1시간 상승</button>
      <span class="ul"></span>
    </div>
    <label class="switch t-caption">
      AI 포함
      <input type="checkbox" role="switch" checked={scope === 'all'} onchange={(e) => setScope((e.currentTarget as HTMLInputElement).checked ? 'all' : 'human')} />
      <span class="knob"></span>
    </label>
  </div>

  <div class="list" bind:this={listEl} style:height={scope === 'all' ? `${rows.length * ROW}px` : undefined}>
    {#if loading && !rows.length}
      {#each Array(8) as _}<div class="skeleton" style="height:44px;margin:6px 0"></div>{/each}
    {/if}
    {#if scope === 'all'}
      {#each rows.slice(virt.start, virt.end) as r, i (r.id)}
        {@render line(r, (virt.start + i) * ROW)}
      {/each}
    {:else}
      {#each rows as r (r.id)}
        <div animate:flip={{ duration: 450 }}>{@render line(r, -1)}</div>
      {/each}
    {/if}
  </div>
</div>

{#snippet line(r: Row, top: number)}
  <button
    id={'r' + r.id}
    class="rrow {r.tone}"
    class:me={r.id === app.me?.id}
    style:position={top >= 0 ? 'absolute' : undefined}
    style:top={top >= 0 ? `${top}px` : undefined}
    onclick={() => open(r)}
  >
    <span class="rk num" class:bold={r.rank <= 3}>{r.rank}</span>
    <span class="nm">
      {#if r.kind === 'agent'}<span class="ai t-micro">AI</span><span class="t-caption sub">{r.label}</span>{:else}{r.nickname}{/if}
      {#if r.id === app.me?.id}<span class="t-micro sub"> · 나</span>{/if}
    </span>
    <span class="ch num t-caption {r.change > 0 ? 'up' : r.change < 0 ? 'down' : 'sub'}">{r.change > 0 ? '▲' + r.change : r.change < 0 ? '▼' + -r.change : '–'}</span>
    <span class="tt num">
      {metric === '1h' ? pct(r.growth1h) : won(r.total) + ' G'}
      {#if r.topLevel >= 0}<LevelBadge level={r.topLevel} size="sm" />{/if}
    </span>
  </button>
{/snippet}

{#if app.bal?.test}
  <div class="mine testnote t-caption">테스트 계정은 순위에서 빠져요</div>
{:else if me && !myVisible}
  <button class="mine" onclick={scrollToMe}>
    <span class="rk num">{me.rank}</span>
    <span class="nm">나 · {app.me?.nickname}</span>
    <span class="ch num t-caption {me.change > 0 ? 'up' : me.change < 0 ? 'down' : 'sub'}">{me.change > 0 ? '▲' + me.change : me.change < 0 ? '▼' + -me.change : '–'}</span>
    <span class="tt num">{gold(me.total)}</span>
  </button>
{/if}

<Sheet bind:open={sheet} title={detail ? (detail.kind === 'agent' ? `AI · ${detail.label}` : detail.nickname) : ''}>
  {#if detail?.distribution}
    <div class="stack">
      <div class="t-display num">{gold(detail.total)}</div>
      <div class="between t-caption"><span>골드</span><span class="num">{gold(detail.gold)}</span></div>
      <div class="between t-caption"><span>카드</span><span class="num">{gold(detail.cardValue)}</span></div>
      <LineChart points={detail.history.map((h: any) => ({ t: h.at, v: h.total }))} height={100} />
      <div class="t-caption sub">보유 카드 단계</div>
      <div class="dist">
        {#each detail.distribution as d}<span class="row"><LevelBadge level={d.level} size="sm" /><span class="num t-caption">×{d.qty}</span></span>{/each}
      </div>
      <div class="t-micro sub">미체결 주문과 거래 내역은 공개하지 않아요</div>
    </div>
  {:else}
    <div class="skeleton" style="height:120px"></div>
  {/if}
</Sheet>

<style>
  /* PC: 순위 줄이 1200 폭으로 늘어나 이름과 금액이 너무 멀어지지 않게 */
  .page,
  .mine {
    max-width: 880px;
    margin-left: auto;
    margin-right: auto;
  }
  @media (hover: hover) {
    .rrow:not(.me):hover {
      background: color-mix(in srgb, var(--surface) 70%, transparent);
    }
  }
  .head h1 {
    margin: 0;
  }
  .head {
    padding: 4px 0 8px;
  }
  .notice {
    background: color-mix(in srgb, var(--warn) 12%, transparent);
    color: var(--warn-ink);
    padding: 8px 12px;
    border-radius: 10px;
    margin-bottom: 8px;
  }
  .controls {
    margin-bottom: 4px;
  }
  .tabs {
    position: relative;
    display: flex;
  }
  .tabs button {
    height: 40px;
    padding: 0 12px;
    font-weight: 600;
    color: var(--text-sub);
    width: 96px;
  }
  .tabs button.on {
    color: var(--text);
  }
  .ul {
    position: absolute;
    bottom: 0;
    left: 0;
    width: 96px;
    height: 2px;
    background: var(--text);
    transform: translateX(calc(var(--x) * 100%));
    transition: transform var(--quick);
  }
  .switch {
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
  }
  .switch input {
    position: absolute;
    opacity: 0;
  }
  .switch input:focus-visible + .knob {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .knob {
    width: 40px;
    height: 24px;
    border-radius: 12px;
    background: var(--line);
    position: relative;
    transition: background var(--quick);
  }
  .knob::after {
    content: '';
    position: absolute;
    left: 2px;
    top: 2px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--knob);
    transition: transform var(--quick);
    box-shadow: var(--shadow-knob);
  }
  .switch input:checked + .knob {
    background: var(--text);
  }
  .switch input:checked + .knob::after {
    transform: translateX(16px);
    background: var(--bg);
  }
  .list {
    position: relative;
  }
  .rrow,
  .mine {
    display: grid;
    grid-template-columns: 36px 1fr 44px auto;
    align-items: center;
    gap: 8px;
    height: 56px;
    width: 100%;
    text-align: left;
    border-bottom: 1px solid var(--line);
    left: 0;
    right: 0;
  }
  .rrow.rise {
    animation: rise 0.6s;
  }
  .rrow.fall {
    animation: fall 0.6s;
  }
  @keyframes rise {
    from {
      background: color-mix(in srgb, var(--success) 18%, transparent);
    }
  }
  @keyframes fall {
    from {
      background: color-mix(in srgb, var(--text-sub) 18%, transparent);
    }
  }
  .rrow.me {
    background: var(--surface);
  }
  .rk {
    text-align: center;
    color: var(--text-sub);
  }
  .rk.bold {
    font-weight: 800;
    color: var(--text);
  }
  .nm {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-weight: 600;
  }
  .ai {
    background: var(--line);
    color: var(--text-sub);
    border-radius: 4px;
    padding: 1px 4px;
    margin-right: 4px;
  }
  .tt {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    justify-content: flex-end;
  }
  /* 본문 열 안에 붙는 내 줄 (D5): 창 기준 fixed가 아니라 sticky라 오른쪽으로 넘치지 않는다 */
  .mine {
    position: sticky;
    bottom: calc(var(--nav-b) + var(--safe-b));
    background: var(--surface);
    padding: 0 var(--pad);
    border-top: 1px solid var(--line);
    z-index: 30;
  }
  .dist {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .switch {
    flex: none;
    white-space: nowrap;
  }
  .mine.testnote {
    display: block;
    text-align: center;
    color: var(--text-sub);
  }
</style>
