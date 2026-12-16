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

  let tab = $state<'cards' | 'logs'>('cards');
  let inv = $state<{ items: any[]; total: number; dealerLeft: number; dealerPrice: number } | null>(null);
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
      toast(`+0 카드 ${r.sold}장을 납품했어요 · +${gold(r.gold)}`, 'success');
      dealerOpen = false;
      loadInv();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '납품하지 못했어요', 'error');
    } finally {
      dealerBusy = false;
    }
  }
  const zero = $derived(app.bal?.cards[0] ?? 0);
</script>

<div class="page stack">
  <h1 class="t-title">보관함</h1>
  <div class="seg">
    <button class:on={tab === 'cards'} onclick={() => (tab = 'cards')}>내 카드</button>
    <button class:on={tab === 'logs'} onclick={() => (tab = 'logs')}>강화 기록</button>
  </div>

  {#if tab === 'cards'}
    {#if inv}
      <div class="card between">
        <span class="t-caption sub">카드 가치 합계 <Hint text="카드마다 최근 거래 가격 등으로 정한 가치(평가 가격) × 수량의 합이에요. 실제로 팔 때 받는 금액과는 다를 수 있어요." /></span>
        <span class="t-headline num">{gold(inv.total)}</span>
      </div>
      <div class="grid">
        {#each inv.items as it (it.level)}
          <button class="cell card" onclick={() => open(it)}>
            <CardGlyph level={it.level} width={88} spin="stop" glow={it.level >= 10} />
            <span class="row"><LevelBadge level={it.level} size="sm" /> <span class="num t-caption">×{it.qty}</span></span>
            <span class="num t-micro sub">{gold(it.value)}</span>
            {#if it.reserved}<span class="t-micro sub">주문에 묶임 {it.reserved}</span>{/if}
          </button>
        {:else}
          <div class="t-caption sub empty">카드가 없어요. 작업실에서 +0 카드를 조립해 보세요.</div>
        {/each}
      </div>

      <div class="card dealer">
        <div class="between">
          <span><b>중고 매입상</b> <Hint text="+0 카드를 한 장에 {inv.dealerPrice} G에 언제든 사 줘요. 이벤트 동안 {300}장까지 팔 수 있어요." /></span>
          <span class="t-caption sub num">남은 한도 {won(inv.dealerLeft)}장</span>
        </div>
        <div class="t-caption sub">+0 카드 1장 = {inv.dealerPrice} G</div>
        <Button ghost small disabled={!zero || !inv.dealerLeft || app.event?.phase !== 'open'} onclick={() => ((dealerQty = Math.min(zero, inv!.dealerLeft) || 1), (dealerOpen = true))}>+0 카드 납품하기</Button>
      </div>
    {:else}
      <div class="grid">{#each Array(6) as _}<div class="cell skeleton" style="height:150px"></div>{/each}</div>
    {/if}
  {:else}
    <div class="card t-caption sub">
      시도 {logs.length}{logsNext !== null ? '+' : ''}번 · 성공 {ok}번
      {#if !closed}<br />이벤트가 끝나면 비밀 씨앗이 공개되고, 각 기록의 결과를 직접 검증할 수 있어요.{/if}
    </div>
    <div class="logs">
      {#each logs as l (l.rollId)}
        <div class="log between">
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
        <div class="between"><span class="sub">한 장 가치</span><span class="num">{gold(picked.valuation)}</span></div>
        <div class="between"><span class="sub">지금 바로 팔면 (한 장)</span><span class="num">{picked.sellNow ? gold(picked.sellNow) : '사는 사람이 없어요'}</span></div>
        {#if picked.avgCost}
          <div class="between"><span class="sub">평균 들인 값</span><span class="num">{gold(picked.avgCost)} <span class="t-micro {dir(picked.valuation / picked.avgCost - 1)}">{pct(picked.valuation / picked.avgCost - 1)}</span></span></div>
        {/if}
      </div>
      <div class="row btns">
        {#if picked.level < 20}<Button onclick={() => goto(`/workshop?level=${picked.level}`)}>강화하기</Button>{/if}
        <Button kind="down" onclick={() => goto(`/market/${picked.level}?sheet=sell`)} disabled={!picked.available}>팔기</Button>
      </div>
      <a class="t-caption sub center" href="/market/{picked.level}">시세 보기 ›</a>
    </div>
  {/if}
</Sheet>

<Sheet bind:open={dealerOpen} title="중고 매입상에 납품">
  <div class="stack">
    <div class="t-caption sub">+0 카드를 한 장에 {inv?.dealerPrice ?? 50} G에 팔아요. 되돌릴 수 없어요.</div>
    <div class="stepper">
      <button onclick={() => (dealerQty = Math.max(1, dealerQty - 1))} aria-label="한 장 빼기">−</button>
      <input class="num" inputmode="numeric" bind:value={dealerQty} aria-label="수량" />
      <button onclick={() => (dealerQty = Math.min(zero, inv?.dealerLeft ?? 0, dealerQty + 1))} aria-label="한 장 더하기">+</button>
    </div>
    <div class="between t-body"><span class="sub">받는 골드</span><b class="num">{gold(dealerQty * (inv?.dealerPrice ?? 50))}</b></div>
    <Button busy={dealerBusy} disabled={dealerQty < 1 || dealerQty > zero || dealerQty > (inv?.dealerLeft ?? 0)} onclick={sellDealer}>{dealerQty}장 납품하기</Button>
  </div>
</Sheet>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: 10px;
  }
  .cell {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 14px 8px;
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
