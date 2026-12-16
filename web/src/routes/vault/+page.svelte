<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { api, ApiError } from '$lib/api';
  import { app, toast } from '$lib/state.svelte';
  import { gold, won, clock, pct, dir, gradeOf } from '$lib/format';
  import { on } from '$lib/live';
  import CardGlyph from '$lib/components/CardGlyph.svelte';
  import LevelBadge from '$lib/components/LevelBadge.svelte';
  import Button from '$lib/components/Button.svelte';
  import Sheet from '$lib/components/Sheet.svelte';
  import Hint from '$lib/components/Hint.svelte';

  let tab = $state<'cards' | 'logs' | 'dealer'>('cards');
  let inv = $state<{ items: any[]; total: number; dealerLeft: number; dealerPrice: number; dealerLimit?: number } | null>(null);
  let logs = $state<any[]>([]);
  let logsNext = $state<number | null>(null);
  let picked = $state<any>(null);
  let sheet = $state(false);
  let dealerOpen = $state(false);
  let dealerQty = $state(1);
  let dealerBusy = $state(false);

  async function loadInv() {
    inv = await api('/inventory');
  }
  async function loadLogs(reset = true) {
    const r = await api(`/inventory/enhance-logs?cursor=${reset ? 0 : (logsNext ?? 0)}`);
    logs = reset ? r.items : [...logs, ...r.items];
    logsNext = r.next;
  }
  onMount(() => {
    loadInv().catch(() => {});
    let t: ReturnType<typeof setTimeout> | null = null;
    const off = on('user.balance', () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => loadInv().catch(() => {}), 400);
    });
    return off;
  });
  $effect(() => {
    if (tab === 'logs') loadLogs().catch(() => {});
  });

  const closed = $derived(app.event?.phase === 'closed');
  const ok = $derived(logs.filter((l) => l.result === 'success').length);

  function open(it: any) {
    picked = it;
    sheet = true;
  }
  async function sellDealer() {
    dealerBusy = true;
    try {
      const r = await api('/workshop/dealer', { method: 'POST', body: { qty: dealerQty }, key: true });
      toast(`+0 카드 ${r.sold}장을 매입상에 팔았어요 · +${gold(r.gold)}`, 'success');
      dealerOpen = false;
      loadInv();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '팔지 못했어요', 'error');
    } finally {
      dealerBusy = false;
    }
  }
  const zero = $derived(app.bal?.cards[0] ?? 0);
  const sorted = $derived(inv ? [...inv.items].sort((a, b) => b.level - a.level) : []);
  const count = $derived(inv ? inv.items.reduce((s, x) => s + x.qty, 0) : 0);
  const limit = $derived(inv?.dealerLimit ?? 300);
  const canDealer = $derived(!!zero && !!inv?.dealerLeft && app.event?.phase === 'open');
  function openDealer() {
    dealerQty = Math.min(zero, inv?.dealerLeft ?? 0) || 1;
    sheet = false;
    dealerOpen = true;
  }
</script>

<div class="page stack">
  <h1 class="t-title">보관함</h1>
  <div class="seg">
    <button class:on={tab === 'cards'} onclick={() => (tab = 'cards')}>내 카드</button>
    <button class:on={tab === 'logs'} onclick={() => (tab = 'logs')}>강화 기록</button>
    <button class:on={tab === 'dealer'} onclick={() => (tab = 'dealer')}>매입상</button>
  </div>

  {#if tab === 'cards'}
    {#if inv}
      <div class="card between">
        <span class="t-caption sub">카드 평가액 <Hint text="카드마다 최근 거래 가격 등으로 정한 평가가 × 수량의 합이에요. 실제로 매도할 때 받는 금액과는 다를 수 있어요." /></span>
        <span class="t-headline num">{gold(inv.total)} <span class="t-caption sub">· {won(count)}장</span></span>
      </div>
      <div class="grid">
        {#each sorted as it (it.level)}
          <button class="cell card" onclick={() => open(it)}>
            <CardGlyph level={it.level} width={72} spin="stop" glow={it.level >= 10} />
            <span class="row"><LevelBadge level={it.level} size="sm" /> <span class="num t-caption">×{it.qty}</span></span>
            <span class="num t-micro sub">{gold(it.value)}</span>
            {#if it.reserved}<span class="t-micro sub">주문에 묶임 {it.reserved}</span>{/if}
          </button>
        {:else}
          <div class="t-caption sub empty">카드가 없어요. 강화 탭에서 +0 카드를 조립해 보세요.</div>
        {/each}
      </div>

    {:else}
      <div class="grid">{#each Array(6) as _}<div class="cell skeleton" style="height:150px"></div>{/each}</div>
    {/if}
  {:else if tab === 'dealer'}
    {#if inv}
      <div class="card dealer stack">
        <div class="between">
          <span><b>중고 매입상</b> <Hint text="+0 카드를 한 장에 {inv.dealerPrice} G에 언제든 사 줘요. 이벤트 동안 {limit}장까지 팔 수 있어요." /></span>
          <span class="t-caption sub num">{won(limit - inv.dealerLeft)}/{won(limit)}장</span>
        </div>
        <span class="prog"><i style="width:{((limit - inv.dealerLeft) / limit) * 100}%"></i></span>
        <div class="between t-body"><span class="sub">+0 카드 1장</span><b class="num">{gold(inv.dealerPrice)}</b></div>
        <div class="between t-body"><span class="sub">가진 +0 카드</span><span class="num">{won(zero)}장</span></div>
        <Button disabled={!canDealer} onclick={openDealer}>매입상에 팔기</Button>
        {#if app.event?.phase !== 'open'}<div class="t-caption sub">거래 시간에만 팔 수 있어요.</div>{/if}
      </div>
    {/if}
  {:else}
    <div class="card t-caption sub">
      시도 {logs.length}{logsNext !== null ? '+' : ''}번 · 성공 {ok}번
      {#if !closed}<br />이벤트가 끝나면 서버 시드가 공개되고, 각 기록의 결과를 직접 검증할 수 있어요.{/if}
    </div>
    <div class="logs">
      {#each logs as l (l.rollId)}
        <div class="log between" class:burned={l.result !== 'success'}>
          <span class="row"><LevelBadge level={l.from} size="sm" /><span class="sub">→</span><span class={l.result === 'success' ? 'success' : 'danger'}>{l.result === 'success' ? `+${l.from + 1} 성공` : '타버림'}</span></span>
          <span class="t-micro sub num">{clock(l.at)} · {gold(l.cost)}</span>
          {#if closed}<a class="t-micro link" href="/verify?roll={l.rollId}">검증</a>{/if}
        </div>
      {:else}
        <div class="t-caption sub empty">아직 강화 기록이 없어요</div>
      {/each}
    </div>
    {#if logsNext !== null}<Button ghost onclick={() => loadLogs(false)}>더 보기</Button>{/if}
  {/if}
</div>

<Sheet bind:open={sheet} title={picked ? `+${picked.level} 카드 · ${gradeOf(picked.level).name}` : ''}>
  {#if picked}
    <div class="stack">
      <div class="center"><CardGlyph level={picked.level} width={180} /></div>
      <div class="t-body info">
        <div class="between"><span class="sub">가진 수량</span><span class="num">{picked.qty}장 {picked.reserved ? `(주문에 묶임 ${picked.reserved})` : ''}</span></div>
        <div class="between"><span class="sub">평가가 (한 장)</span><span class="num">{gold(picked.valuation)}</span></div>
        <div class="between"><span class="sub">지금 매도하면 (한 장)</span><span class="num">{picked.sellNow ? gold(picked.sellNow) : '매수 호가가 없어요'}</span></div>
        {#if picked.avgCost}
          <div class="between"><span class="sub">평균 단가</span><span class="num">{gold(picked.avgCost)} <span class="t-micro {dir(picked.valuation / picked.avgCost - 1)}">{pct(picked.valuation / picked.avgCost - 1)}</span></span></div>
        {/if}
      </div>
      <div class="row btns">
        {#if picked.level < 20}<Button onclick={() => goto(`/workshop?level=${picked.level}`)}>강화하기</Button>{/if}
        <Button kind="down" onclick={() => goto(`/market/${picked.level}?sheet=sell`)} disabled={!picked.available}>매도</Button>
      </div>
      {#if picked.level === 0}
        <Button ghost small disabled={!canDealer} onclick={openDealer}>중고 매입상에 팔기 · {gold(inv?.dealerPrice ?? 50)}</Button>
      {/if}
      <a class="t-caption sub center" href="/market/{picked.level}">시세 보기 ›</a>
    </div>
  {/if}
</Sheet>

<Sheet bind:open={dealerOpen} title="중고 매입상에 팔기">
  <div class="stack">
    <div class="t-caption sub">+0 카드를 한 장에 {inv?.dealerPrice ?? 50} G에 팔아요. 되돌릴 수 없어요.</div>
    <div class="stepper">
      <button onclick={() => (dealerQty = Math.max(1, dealerQty - 1))} aria-label="한 장 빼기">−</button>
      <input class="num" inputmode="numeric" bind:value={dealerQty} aria-label="수량" />
      <button onclick={() => (dealerQty = Math.min(zero, inv?.dealerLeft ?? 0, dealerQty + 1))} aria-label="한 장 더하기">+</button>
    </div>
    <div class="between t-body"><span class="sub">받는 골드</span><b class="num">{gold(dealerQty * (inv?.dealerPrice ?? 50))}</b></div>
    <Button busy={dealerBusy} disabled={dealerQty < 1 || dealerQty > zero || dealerQty > (inv?.dealerLeft ?? 0)} onclick={sellDealer}>{dealerQty}장 팔기</Button>
  </div>
</Sheet>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
  }
  @media (min-width: 1024px) {
    .grid {
      grid-template-columns: repeat(6, 1fr);
    }
  }
  .burned {
    color: var(--text-sub);
    text-decoration: line-through;
    opacity: 0.6;
  }
  .burned .danger {
    color: inherit;
  }
  .prog {
    display: block;
    height: 6px;
    border-radius: 3px;
    background: var(--line);
    overflow: hidden;
  }
  .prog i {
    display: block;
    height: 100%;
    background: var(--accent);
  }
  .cell {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 12px 4px;
    min-width: 0;
    overflow: hidden;
  }
  .empty {
    grid-column: 1 / -1;
    text-align: center;
    padding: 40px 0;
  }
  .dealer {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .logs {
    display: flex;
    flex-direction: column;
  }
  .log {
    padding: 10px 2px;
    border-bottom: 1px solid var(--line);
    gap: 8px;
  }
  .link {
    color: var(--accent);
  }
  .center {
    display: flex;
    justify-content: center;
    text-align: center;
  }
  .info {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .btns > :global(*) {
    flex: 1;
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
</style>
