<script lang="ts">
  import { api, ApiError } from '$lib/api';
  import { toast, app, cancelFrozen } from '$lib/state.svelte';
  import { gold, won, clock } from '$lib/format';
  import { on } from '$lib/live';
  import Icon from '$lib/components/Icon.svelte';
  import Button from '$lib/components/Button.svelte';

  let tab = $state<'open' | 'done'>('open');
  let fillsView = $state(false);
  function left(at: number) {
    const ms = at - app.now;
    if (ms <= 0) return '곧 만료';
    const m = Math.floor(ms / 60_000);
    return m >= 1 ? `${m}분 남음` : `${Math.ceil(ms / 1000)}초 남음`;
  }
  let items = $state<any[]>([]);
  let next = $state<number | null>(null);
  let loading = $state(false);
  const fills = $derived(tab === 'done' && fillsView);
  const frozen = $derived((app.now, cancelFrozen()));

  const STATUS: Record<string, string> = {
    open: '미체결',
    pending: '개장 경매 대기',
    filled: '체결 완료',
    cancelled: '취소됨',
    expired: '기간 만료',
    rejected: '거절됨',
  };

  async function load(reset = true) {
    loading = true;
    try {
      const cursor = reset ? 0 : (next ?? 0);
      const r = tab === 'done' && fillsView ? await api(`/fills?cursor=${cursor}`) : await api(`/orders?status=${tab}&cursor=${cursor}`);
      items = reset ? r.items : [...items, ...r.items];
      next = r.next;
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    void tab;
    void fillsView;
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
    <button class:on={tab === 'open'} onclick={() => (tab = 'open')}>미체결</button>
    <button class:on={tab === 'done'} onclick={() => (tab = 'done')}>체결 완료</button>
  </div>
  {#if tab === 'done'}
    <div class="row t-caption">
      <button class="chip" class:on={!fillsView} onclick={() => (fillsView = false)}>주문별</button>
      <button class="chip" class:on={fillsView} onclick={() => (fillsView = true)}>체결 건별</button>
    </div>
  {/if}

  {#if tab === 'open' && items.length}
    <div class="between t-caption sub">
      <span>{items.length}건 · 묶인 골드 {gold(app.bal?.goldRes)}</span>
      {#if !frozen}<Button ghost small kind="danger" onclick={cancelAll}>모두 취소</Button>{/if}
    </div>
    {#if frozen}<div class="t-caption sub">마감 1분 전부터는 주문을 취소할 수 없어요.</div>{/if}
  {/if}

  <div class="list">
    {#each items as o (fills ? `${o.orderId}-${o.at}-${o.price}` : o.id)}
      <a class="item" href="/market/{o.level}">
        <span class="lv num">+{o.level}</span>
        <span class="mid">
          <span class="t-body">
            <b class={o.side === 'buy' ? 'up' : 'down'}>{o.side === 'buy' ? '매수' : '매도'}</b>
            {#if fills}
              <span class="num">{won(o.price)} G × {o.qty}</span>
            {:else}
              <span class="num">{o.type === 'market' ? '시장가' : `${won(o.price)} G`} × {o.qty}</span>
            {/if}
          </span>
          <span class="t-micro sub num">
            {clock(fills ? o.at : o.createdAt)}
            {#if fills} · 수수료 {gold(o.fee)}
            {:else} · {STATUS[o.status] ?? o.status}{o.filled && tab === 'done' ? ` · 체결 ${o.filled}장 (평균 ${won(o.avgPrice)})` : ''}{tab === 'open' && o.expiresAt ? ` · ${left(o.expiresAt)}` : tab === 'open' ? ' · 이벤트 끝까지' : ''}{/if}
          </span>
          {#if tab === 'open' && o.qty > 1}
            <span class="prog" role="progressbar" aria-valuemin="0" aria-valuemax={o.qty} aria-valuenow={o.filled} aria-valuetext="{o.qty}장 중 {o.filled}장 체결" aria-label="체결 진행"><i style="width:{(o.filled / o.qty) * 100}%"></i></span>
            <span class="t-micro sub num">{o.filled}/{o.qty}장 체결{o.filled ? ` · 평균 ${won(o.avgPrice)} G` : ''}</span>
          {/if}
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
      <div class="t-caption sub empty">{loading ? '불러오는 중…' : tab === 'open' ? '미체결 주문이 없어요' : '아직 내역이 없어요'}</div>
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
  .prog {
    display: block;
    height: 4px;
    border-radius: 2px;
    background: var(--line);
    overflow: hidden;
    margin-top: 4px;
  }
  .prog i {
    display: block;
    height: 100%;
    background: var(--accent);
  }
  .cancel {
    padding: 8px;
  }
  .empty {
    padding: 48px 0;
    text-align: center;
  }
</style>
