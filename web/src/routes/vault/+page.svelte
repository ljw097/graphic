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
  import ItemIcon from '$lib/components/ItemIcon.svelte';
  import { page } from '$app/state';
  import { ITEM_NAMES, ITEM_SHORT, ITEM_KIND, toInt, type ItemId } from '$lib/format';
  import { setBalance } from '$lib/state.svelte';

  // 탭: 내 카드 · 아이템 · 강화 기록 (매입상은 +0 카드 시트 안으로 옮겼다)
  let tab = $state<'cards' | 'items' | 'logs'>('cards');
  type ItemRule = { id: ItemId; name: string; effect: string; label: string; price: number; buyLimit: number; holdLimit: number; minLevel: number; maxLevel: number; craft: number | null };
  let shop = $state<{ rules: { items: ItemRule[] }; have: Record<ItemId, number>; buyLeft: { thermal: number }; paused: { shop: boolean; craft: boolean; box: boolean }; phase: string } | null>(null);
  let itemPick = $state<ItemRule | null>(null);
  let itemBusy = $state(false);
  let buyQty = $state(1);
  let sucking = $state(0);
  async function loadItems() {
    shop = await api('/items');
  }
  const rule = (id: ItemId) => shop?.rules.items.find((r) => r.id === id);
  const have = (id: ItemId) => shop?.have[id] ?? app.bal?.items?.[id] ?? 0;
  async function buy(id: ItemId, qty: number) {
    itemBusy = true;
    try {
      const r = await api('/items/buy', { method: 'POST', body: { item: id, qty }, key: true });
      if (r.balance) setBalance(r.balance);
      toast(`${ITEM_NAMES[id]} ${qty}개를 샀어요 · −${gold(r.gold)}`, 'success');
      await loadItems();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '사지 못했어요', 'error');
    } finally {
      itemBusy = false;
    }
  }
  async function craft(id: ItemId) {
    itemBusy = true;
    try {
      const r = await api('/items/craft', { method: 'POST', body: { item: id, qty: 1 }, key: true });
      sucking = Date.now();
      setTimeout(() => (sucking = 0), 400);
      if (r.balance) setBalance(r.balance);
      toast(`${ITEM_NAMES[id]} 1개를 만들었어요`, 'success');
      await loadItems();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '만들지 못했어요', 'error');
    } finally {
      itemBusy = false;
    }
  }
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
    app.vaultBadge = null;
    const q = page.url.searchParams;
    if (q.get('tab') === 'items') tab = 'items';
    if (q.get('tab') === 'logs') tab = 'logs';
    loadInv()
      .then(() => {
        if (q.has('sell0')) {
          const z = inv?.items.find((x) => x.level === 0);
          if (z) open(z);
        }
      })
      .catch(() => {});
    let t: ReturnType<typeof setTimeout> | null = null;
    const off = on('user.balance', () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => loadInv().catch(() => {}), 400);
    });
    return off;
  });
  $effect(() => {
    if (tab === 'logs') loadLogs().catch(() => {});
    if (tab === 'items') loadItems().catch(() => {});
  });

  const closed = $derived(app.event?.phase === 'closed');
  const ok = $derived(logs.filter((l) => l.result === 'success').length);
  const cooledN = $derived(logs.filter((l) => l.result === 'cooled').length);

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
    <button class:on={tab === 'items'} onclick={() => (tab = 'items')}>아이템</button>
    <button class:on={tab === 'logs'} onclick={() => (tab = 'logs')}>강화 기록</button>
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
  {:else if tab === 'items'}
    {#if shop}
      <div class="igrid">
        {#each shop.rules.items as r (r.id)}
          <button class="cell card icell" class:suck={sucking && r.id !== 'scrap'} onclick={() => { itemPick = r; buyQty = 1; }}>
            <ItemIcon id={r.id} size={40} />
            <span class="t-caption">{ITEM_SHORT[r.id]}</span>
            {#key shop.have[r.id]}<b class="num bump">{shop.have[r.id]}{r.holdLimit ? `/${r.holdLimit}` : ''}</b>{/key}
            <span class="t-micro sub">{r.label}</span>
          </button>
        {/each}
      </div>

      <div class="card stack">
        <div class="between"><b>만들기</b><span class="t-caption sub">부품 조각은 희귀 이상 카드가 타면 떨어져요</span></div>
        {#each shop.rules.items.filter((r) => r.craft) as r (r.id)}
          {@const n = shop.have.scrap}
          {@const full = r.holdLimit > 0 && shop.have[r.id] >= r.holdLimit}
          <div class="between craftrow">
            <span class="row"><ItemIcon id={r.id} size={22} /> {ITEM_SHORT[r.id]} <span class="t-caption sub num">조각 {Math.min(n, r.craft!)}/{r.craft}{n < r.craft! ? ' 부족' : ''}</span></span>
            <Button small busy={itemBusy} disabled={n < r.craft! || full || shop.paused.craft || shop.phase !== 'open'} onclick={() => craft(r.id)}>{full ? '가득 찼어요' : '만들기'}</Button>
          </div>
        {/each}
        {#if shop.paused.craft}<div class="t-caption sub">만들기가 잠시 멈췄어요</div>{:else if shop.phase !== 'open'}<div class="t-caption sub">개장 중에만 만들 수 있어요</div>{/if}
      </div>

      <div class="card stack">
        <div class="between"><b>상점</b><span class="t-caption sub">거래할 수 없고 총자산에 넣지 않아요</span></div>
        {#each shop.rules.items.filter((r) => r.price > 0) as r (r.id)}
          <div class="between craftrow">
            <span class="row"><ItemIcon id={r.id} size={22} /> {ITEM_SHORT[r.id]} <span class="t-caption sub num">{gold(r.price)} · 남은 한도 {shop.buyLeft.thermal}개</span></span>
            <Button small busy={itemBusy} disabled={!shop.buyLeft.thermal || shop.paused.shop || (shop.phase !== 'open' && shop.phase !== 'lobby') || (app.bal?.gold ?? 0) < r.price || (r.holdLimit > 0 && shop.have[r.id] >= r.holdLimit)} onclick={() => buy(r.id, 1)}>1개 사기</Button>
          </div>
        {/each}
        {#if shop.paused.shop}<div class="t-caption sub">상점이 잠시 쉬고 있어요</div>{/if}
        <div class="t-caption sub">매시 정각 보너스 상자에서도 아이템이 나와요.</div>
      </div>
    {:else}
      <div class="igrid">{#each Array(3) as _}<div class="cell skeleton" style="height:120px"></div>{/each}</div>
    {/if}
  {:else}
    <div class="card t-caption sub">
      시도 {logs.length}{logsNext !== null ? '+' : ''}번 · 성공 {ok}번{cooledN ? ` · 쿨러로 지킴 ${cooledN}번` : ''}
      {#if !closed}<br />이벤트가 끝나면 서버 시드가 공개되고, 각 기록의 결과를 직접 검증할 수 있어요.{/if}
    </div>
    <div class="logs">
      {#each logs as l (l.rollId)}
        <div class="log between" class:burned={l.result === 'burned' || (!l.result && l.to === undefined)}>
          <span class="row"><LevelBadge level={l.from} size="sm" /><span class="sub">→</span>
            {#if l.result === 'success'}<span class="success">+{l.from + 1} 성공</span>
            {:else if l.result === 'cooled'}<span class="cool">쿨러 · +{l.to}로</span>
            {:else}<span class="danger">타버림</span>{/if}
            {#if l.items?.thermal}<span class="row ic" title="그리스 {l.items.thermal}개"><ItemIcon id="thermal" size={14} />{l.items.thermal > 1 ? `×${l.items.thermal}` : ''}</span>{/if}
            {#if l.items?.cooler}<span class="row ic" title="쿨러"><ItemIcon id="cooler" size={14} /></span>{/if}
            {#if l.scrap}<span class="row ic t-micro sub" title="조각 {l.scrap}개"><ItemIcon id="scrap" size={14} />+{l.scrap}</span>{/if}
          </span>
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
      {#if picked.level === 0 && inv}
        <div class="card surface dealer">
          <div class="between"><span><b>중고 매입상</b> <Hint text="+0 카드를 한 장에 {inv.dealerPrice} G에 언제든 사 줘요. 이벤트 동안 {limit}장까지 팔 수 있어요." /></span><span class="t-caption sub num">남은 한도 {won(inv.dealerLeft)}/{won(limit)}장</span></div>
          <span class="prog"><i style="width:{((limit - inv.dealerLeft) / limit) * 100}%"></i></span>
          <Button ghost small disabled={!canDealer} onclick={openDealer}>매입상에 팔기 · 한 장 {gold(inv.dealerPrice)}</Button>
          {#if app.event?.phase !== 'open'}<div class="t-caption sub">거래 시간에만 팔 수 있어요.</div>{/if}
        </div>
      {/if}
      <a class="t-caption sub center" href="/market/{picked.level}">시세 보기 ›</a>
    </div>
  {/if}
</Sheet>

<Sheet open={itemPick !== null} title={itemPick ? itemPick.name : ''} onclose={() => (itemPick = null)}>
  {#if itemPick && shop}
    {@const r = itemPick}
    <div class="stack">
      <div class="center"><ItemIcon id={r.id} size={72} /></div>
      <div class="t-body info">
        <div class="between"><span class="sub">종류</span><span>{ITEM_KIND[r.id]}</span></div>
        <div class="between"><span class="sub">효과</span><span class="right">{r.effect}</span></div>
        {#if r.id !== 'scrap'}<div class="between"><span class="sub">쓸 수 있는 단계</span><span class="num">+{r.minLevel} ~ +{r.maxLevel}</span></div>{/if}
        <div class="between"><span class="sub">가진 수</span><span class="num">{shop.have[r.id]}{r.holdLimit ? ` / 최대 ${r.holdLimit}` : ''}개</span></div>
        {#if r.id === 'thermal'}<div class="between"><span class="sub">쓰는 수</span><span class="t-caption">+0~+9 1개 · +10~+14 2개 · +15~+17 3개 · +18~+19 5개</span></div>{/if}
        {#if r.id === 'scrap'}<div class="between"><span class="sub">얻는 법</span><span class="t-caption">+10~+14 1개 · +15~+17 2개 · +18~+19 3개 (탈 때)</span></div>{/if}
      </div>
      {#if r.price > 0}
        <Button busy={itemBusy} disabled={!shop.buyLeft.thermal || shop.paused.shop || (app.bal?.gold ?? 0) < r.price} onclick={() => buy(r.id, 1)}>1개 사기 · {gold(r.price)} (남은 한도 {shop.buyLeft.thermal})</Button>
      {/if}
      {#if r.craft}
        <Button ghost busy={itemBusy} disabled={shop.have.scrap < r.craft || shop.paused.craft || shop.phase !== 'open'} onclick={() => craft(r.id)}>조각 {r.craft}개로 만들기 ({shop.have.scrap}/{r.craft})</Button>
      {/if}
      {#if r.id !== 'scrap'}<Button ghost onclick={() => goto('/workshop')}>강화하러 가기</Button>{/if}
    </div>
  {/if}
</Sheet>

<Sheet bind:open={dealerOpen} title="중고 매입상에 팔기">
  <div class="stack">
    <div class="t-caption sub">+0 카드를 한 장에 {inv?.dealerPrice ?? 50} G에 팔아요. 되돌릴 수 없어요.</div>
    <div class="stepper">
      <button onclick={() => (dealerQty = Math.max(1, dealerQty - 1))} aria-label="한 장 빼기">−</button>
      <input class="num" inputmode="numeric" value={dealerQty} oninput={(e) => (dealerQty = toInt(e.currentTarget.value))} aria-label="수량" />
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
  /* 태블릿 세로·휴대전화 가로: 4칸 */
  @media (min-width: 600px) {
    .grid {
      grid-template-columns: repeat(4, 1fr);
    }
  }
  @media (min-width: 1024px) {
    .grid {
      grid-template-columns: repeat(6, 1fr);
    }
  }
  .igrid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
  }
  .icell {
    padding: 14px 4px;
  }
  .icell.suck :global(svg) {
    animation: suck 0.4s ease-in;
  }
  @keyframes suck {
    50% { transform: scale(0.6) rotate(-10deg); }
  }
  .bump {
    display: inline-block;
    animation: bump 0.3s;
  }
  @keyframes bump {
    50% { transform: scale(1.3); }
  }
  .craftrow {
    gap: 8px;
  }
  .card > .between > b {
    flex: none;
    white-space: nowrap;
  }
  .card > .between > .t-caption {
    text-align: right;
  }
  .craftrow > .row {
    flex: 1;
    min-width: 0;
    flex-wrap: wrap;
    white-space: nowrap;
  }
  .craftrow > :global(button) {
    flex: none;
    width: auto;
    min-width: 96px;
  }
  .ic {
    gap: 2px;
  }
  .cool {
    color: color-mix(in srgb, var(--i-cooler) 75%, var(--text));
  }
  .right {
    text-align: right;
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
    padding: 12px;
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
