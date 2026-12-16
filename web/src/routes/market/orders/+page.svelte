<script lang="ts">
  import { api, ApiError } from '$lib/api';
  import { toast, app, cancelFrozen } from '$lib/state.svelte';
  import { gold, won, clock } from '$lib/format';
  import { on } from '$lib/live';
  import Icon from '$lib/components/Icon.svelte';
  import Button from '$lib/components/Button.svelte';

  let tab = $state<'open' | 'done' | 'fills'>('open');
  let items = $state<any[]>([]);
  let next = $state<number | null>(null);
  let loading = $state(false);
  const frozen = $derived((app.now, cancelFrozen()));

  const STATUS: Record<string, string> = {
    open: '기다리는 중',
    pending: '개장 경매 예약',
    filled: '모두 체결',
    cancelled: '취소됨',
    expired: '기간 지남',
    rejected: '거절됨',
  };

  async function load(reset = true) {
    loading = true;
    try {
      const cursor = reset ? 0 : (next ?? 0);
      const r = tab === 'fills' ? await api(`/fills?cursor=${cursor}`) : await api(`/orders?status=${tab}&cursor=${cursor}`);
      items = reset ? r.items : [...items, ...r.items];
      next = r.next;
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    void tab;
    load().catch(() => {});
    const off = on('user.orders', () => load().catch(() => {}));
    return off;
  });

  async function cancel(id: number) {
    try {
      await api(`/orders/${id}`, { method: 'DELETE', key: true });
      toast('주문을 취소했어요');
      load();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '취소하지 못했어요', 'error');
    }
  }
  async function cancelAll() {
    try {
      const r = await api('/orders', { method: 'DELETE', key: true });
      toast(`${r.cancelled}건을 취소했어요`);
      load();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '취소하지 못했어요', 'error');
    }
  }
</script>

<div class="page stack">
  <header class="row">
    <button onclick={() => history.back()} aria-label="뒤로"><Icon name="back" /></button>
    <h1 class="t-title">내 주문</h1>
  </header>
  <div class="seg">
    <button class:on={tab === 'open'} onclick={() => (tab = 'open')}>기다리는 주문</button>
    <button class:on={tab === 'done'} onclick={() => (tab = 'done')}>끝난 주문</button>
    <button class:on={tab === 'fills'} onclick={() => (tab = 'fills')}>체결 내역</button>
  </div>

  {#if tab === 'open' && items.length}
    <div class="between t-caption sub">
      <span>{items.length}건 · 묶인 골드 {gold(app.bal?.goldRes)}</span>
      {#if !frozen}<Button ghost small kind="danger" onclick={cancelAll}>모두 취소</Button>{/if}
    </div>
    {#if frozen}<div class="t-caption sub">마감 1분 전부터는 주문을 취소할 수 없어요.</div>{/if}
  {/if}

  <div class="list">
    {#each items as o (tab === 'fills' ? `${o.orderId}-${o.at}-${o.price}` : o.id)}
      <a class="item" href="/market/{o.level}">
        <span class="lv num">+{o.level}</span>
        <span class="mid">
          <span class="t-body">
            <b class={o.side === 'buy' ? 'up' : 'down'}>{o.side === 'buy' ? '매수' : '매도'}</b>
            {#if tab === 'fills'}
              <span class="num">{won(o.price)} G × {o.qty}</span>
            {:else}
              <span class="num">{o.type === 'market' ? '지금 바로' : `${won(o.price)} G`} × {o.qty}</span>
            {/if}
          </span>
          <span class="t-micro sub num">
            {clock(tab === 'fills' ? o.at : o.createdAt)}
            {#if tab === 'fills'} · 수수료 {gold(o.fee)}
            {:else} · {STATUS[o.status] ?? o.status}{o.filled ? ` · 체결 ${o.filled}장 (평균 ${won(o.avgPrice)})` : ''}{o.tif === '1h' ? ' · 1시간' : o.tif === '10m' ? ' · 10분' : ''}{/if}
          </span>
        </span>
        {#if tab === 'open' && !frozen}
          <button
            class="t-caption sub cancel"
            onclick={(e) => {
              e.preventDefault();
              cancel(o.id);
            }}>취소</button
          >
        {/if}
      </a>
    {:else}
      <div class="t-caption sub empty">{loading ? '불러오는 중…' : tab === 'open' ? '기다리는 주문이 없어요' : '아직 내역이 없어요'}</div>
    {/each}
  </div>
  {#if next !== null}<Button ghost onclick={() => load(false)}>더 보기</Button>{/if}
</div>

<style>
  .list {
    display: flex;
    flex-direction: column;
  }
  .item {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 4px;
    border-bottom: 1px solid var(--line);
  }
  .lv {
    width: 40px;
    font-weight: 700;
  }
  .mid {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .cancel {
    padding: 8px;
  }
  .empty {
    padding: 48px 0;
    text-align: center;
  }
</style>
