<script lang="ts">
  // 보정: 바로 적용하거나, 요청으로 남겨 두고 승인 대기열에서 처리
  import { adm, admin, poll, run, ask } from './store.svelte';
  import { gold, clock } from '$lib/format';
  let { screen }: { screen: 'adjust' | 'approvals' } = $props();
  let accountId = $state(adm.focusAccount ? String(adm.focusAccount) : '');
  let kind = $state<'gold' | 'card' | 'item'>('gold');
  let level = $state(0);
  let item = $state<'thermal' | 'cooler' | 'scrap'>('thermal');
  let delta = $state(0);
  let reason = $state('');
  let preview = $state<any>(null);
  let target = $state<any>(null);
  let list = $state<any[]>([]);
  const NAMES: Record<string, string> = { thermal: '서멀 그리스', cooler: '쿨러', scrap: '부품 조각' };
  const assetText = (a: any) => (a.kind === 'gold' ? '골드' : a.kind === 'card' ? `+${a.level} 카드` : NAMES[a.item]);

  $effect(() => {
    const id = Number(accountId);
    void [kind, level, delta];
    if (!id || !delta) {
      preview = null;
      return;
    }
    const t = setTimeout(async () => {
      try {
        target = await admin(`/accounts/${id}`);
        preview = await admin(`/adjustments/preview?accountId=${id}&kind=${kind}&delta=${delta}&level=${level}`);
      } catch {
        preview = null;
      }
    }, 300);
    return () => clearTimeout(t);
  });
  async function submit(apply: boolean) {
    const a = await ask(apply ? { title: '바로 적용', effect: '참가자 잔고와 총자산이 바로 바뀌어요', danger: true, confirmText: '적용' } : { title: '보정 요청', effect: '승인 대기열에서 승인하기 전에는 아무것도 바뀌지 않아요' });
    if (!a.ok) return;
    const asset = kind === 'gold' ? { kind } : kind === 'card' ? { kind, level } : { kind, item };
    if (await run(apply ? '보정 적용' : '보정 요청', () => admin('/adjustments', { method: 'POST', body: { accountId: Number(accountId), asset, delta, reason, apply } }))) {
      delta = 0;
      reason = '';
    }
  }
  async function load() {
    list = (await admin('/adjustments')).items;
  }
  $effect(() => (screen === 'approvals' ? poll(load, 10_000) : undefined));
  async function decide(x: any, ok: boolean) {
    const a = await ask(
      ok
        ? { title: `${x.nickname} 님 ${assetText(x.asset)} ${x.delta > 0 ? '+' : ''}${x.delta} 승인`, effect: '참가자 잔고와 총자산이 바로 바뀌어요', danger: true }
        : { title: '보정 반려', effect: '아무것도 바뀌지 않아요', reason: 'optional' },
    );
    if (!a.ok) return;
    await run(ok ? '보정 승인' : '보정 반려', () => admin(`/adjustments/${x.id}/${ok ? 'approve' : 'reject'}`, { method: 'POST', body: { reason: a.reason } }));
    load();
  }
</script>

{#if screen === 'adjust'}
  <header class="head"><h1>지급·회수 요청</h1></header>
  <div class="card form">
    <label>대상 참가자 번호 <input class="inp" inputmode="numeric" bind:value={accountId} /></label>
    {#if target && Number(accountId) === target.id}<div class="sub">{target.nickname} · 총자산 {gold(target.total)}</div>{/if}
    <label>자산
      <select class="inp" bind:value={kind}><option value="gold">골드</option><option value="card">카드</option><option value="item">아이템</option></select>
    </label>
    {#if kind === 'card'}<label>단계 <select class="inp" bind:value={level}>{#each Array(21) as _, l}<option value={l}>+{l}</option>{/each}</select></label>{/if}
    {#if kind === 'item'}<label>아이템 <select class="inp" bind:value={item}><option value="thermal">서멀 그리스</option><option value="cooler">쿨러</option><option value="scrap">부품 조각</option></select></label>{/if}
    <label>수량 (+ 지급 / − 회수) <input class="inp" type="number" bind:value={delta} /></label>
    <label>사유 (선택) <input class="inp" maxlength="120" bind:value={reason} /></label>
    {#if preview}
      <div class="pv">총자산 {gold(preview.before)} → <b>{gold(preview.after)}</b> · 순위 {preview.rankBefore ?? '–'} → <b>{preview.rankAfter}</b>{kind === 'item' ? ' (아이템은 총자산에 넣지 않아요)' : ''}</div>
    {/if}
    <div class="row gap">
      <button class="btn red" disabled={!accountId || !delta} onclick={() => submit(true)}>바로 적용</button>
      <button class="btn" disabled={!accountId || !delta} onclick={() => submit(false)}>요청만 남기기</button>
    </div>
  </div>
{:else}
  <header class="head"><h1>승인 대기열</h1></header>
  <div class="cards">
    {#each list as x (x.id)}
      <div class="card req" class:done={x.status !== 'pending'}>
        <div class="between"><b>#{x.id} {x.nickname} · {assetText(x.asset)} <span class={x.delta > 0 ? 'up' : 'down'}>{x.delta > 0 ? '+' : ''}{x.delta}</span></b><span class="badge">{x.status === 'pending' ? '대기' : x.status === 'approved' ? '승인' : '반려'}</span></div>
        <div class="sub">요청 {x.requestedBy} · {clock(x.requestedAt)}{x.decidedBy ? ` · 처리 ${x.decidedBy} ${clock(x.decidedAt)}` : ''}</div>
        <div>사유: {x.reason || '–'}</div>
        {#if x.rejectReason}<div class="sub">반려 사유: {x.rejectReason}</div>{/if}
        {#if x.status === 'pending'}
          <div class="row gap"><button class="btn red" onclick={() => decide(x, true)}>승인</button><button class="btn" onclick={() => decide(x, false)}>반려</button></div>
        {/if}
      </div>
    {:else}<div class="sub">요청이 없어요</div>{/each}
  </div>
{/if}

<style>
  .form {
    display: flex;
    flex-direction: column;
    gap: 10px;
    max-width: 520px;
  }
  .form label {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    font-size: 13px;
  }
  .form .inp {
    width: 220px;
  }
  .pv {
    padding: 8px 10px;
    border-radius: 8px;
    background: color-mix(in srgb, var(--accent) 10%, transparent);
    font-size: 13px;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
    gap: 10px;
  }
  .req {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .req.done {
    opacity: 0.6;
  }
  .gap {
    gap: 8px;
  }
</style>
