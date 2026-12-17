<script lang="ts">
  import { admin, poll, run, ask } from './store.svelte';
  import { won, gold, pct } from '$lib/format';
  import LineChart from '$lib/components/LineChart.svelte';
  import ItemIcon from '$lib/components/ItemIcon.svelte';
  let { screen }: { screen: 'itemstats' | 'shop' } = $props();
  const NAMES: Record<string, string> = { thermal: '서멀 그리스', cooler: '쿨러', scrap: '부품 조각' };
  const IDS = ['thermal', 'cooler', 'scrap'] as const;
  let st = $state<any>(null);
  let edit = $state<Record<string, { price: number; buyLimit: number; holdLimit: number }>>({});
  async function load() {
    st = await admin('/items/stats');
    if (!Object.keys(edit).length) for (const id of IDS) edit[id] = { price: st.defs[id].price, buyLimit: st.defs[id].buyLimit, holdLimit: st.defs[id].holdLimit };
  }
  $effect(() => poll(load, 10_000));
  const editable = $derived(st && (st.phase === 'lobby' || st.phase === 'presim'));
  async function pause(which: 'shop' | 'craft' | 'box') {
    const now = st.paused[which];
    const label = { shop: '상점 판매', craft: '조합', box: '정각 상자' }[which];
    const a = await ask({ title: `${label} ${now ? '다시 열기' : '잠시 멈추기'}`, effect: now ? `참가자가 다시 ${label}를 쓸 수 있어요` : `참가자 화면에 '잠시 쉬는 중'이 보여요` });
    if (a.ok) await run(`${label} ${now ? '재개' : '중지'}`, () => admin(`/items/${which}`, { method: 'PATCH', body: { paused: !now } }));
    load();
  }
  async function saveRule(id: string) {
    const a = await ask({ title: `${NAMES[id]} 규칙 바꾸기`, effect: '개장 뒤 참가자 보관함에 새 가격·한도가 보여요' });
    if (a.ok) await run(`${NAMES[id]} 규칙 변경`, () => admin(`/items/${id}`, { method: 'PATCH', body: edit[id] }));
    load();
  }
  const boxShare = (id: string) => (st?.boxTotal ? st.box[id] / st.boxTotal : 0);
</script>

{#if screen === 'itemstats'}
  <header class="head"><h1>아이템 현황</h1></header>
  {#if st}
    <div class="grid4">
      {#each IDS as id}
        <div class="card">
          <div class="row"><ItemIcon {id} size={20} /> <b>{NAMES[id]}</b></div>
          <div class="kv"><span>발행</span><b class="num">{won(st.issued[id])}</b></div>
          <div class="kv"><span>소모</span><b class="num">{won(st.consumed[id])}</b></div>
          <div class="kv"><span>보유</span><b class="num">{won(st.held[id])}</b></div>
        </div>
      {/each}
      <div class="card">
        <b>상점 소멸 골드</b>
        <div class="big num">{gold(st.shopGold)}</div>
        <div class="kv"><span>쿨러 발동</span><b class="num">{won(st.coolerSaves)}번</b></div>
        <div class="kv"><span>구매 한도 다 쓴 참가자</span><b class="num">{won(st.maxedBuy)}명</b></div>
      </div>
    </div>
    <div class="grid2">
      <div class="card"><div class="sub">쿨러 발동 (1분)</div><LineChart points={st.timeline.map((x: any) => ({ t: x.t, v: x.cooled }))} height={110} /></div>
      <div class="card"><div class="sub">그리스 사용 (1분)</div><LineChart points={st.timeline.map((x: any) => ({ t: x.t, v: x.thermal }))} height={110} /></div>
    </div>
    <div class="card">
      <b>정각 상자 결과 분포</b> <span class="sub">총 {won(st.boxTotal)}개</span>
      <table class="tbl">
        <thead><tr><th>아이템</th><th class="r">개수</th><th class="r">실제</th><th class="r">기대</th></tr></thead>
        <tbody>
          {#each IDS as id}<tr><td>{NAMES[id]}</td><td class="r num">{won(st.box[id])}</td><td class="r num">{pct(boxShare(id))}</td><td class="r num sub">{pct(st.expected[id])}</td></tr>{/each}
        </tbody>
      </table>
    </div>
  {/if}
{:else}
  <header class="head"><h1>상점 운영</h1></header>
  {#if st}
    <div class="card">
      <b>일시 중지</b>
      <div class="row gap">
        {#each [['shop', '상점 판매'], ['craft', '조합'], ['box', '정각 상자']] as [k, name]}
          <button class="btn" class:red={!st.paused[k]} onclick={() => pause(k as any)}>{name} {st.paused[k] ? '· 멈춤 (다시 열기)' : '· 운영 중 (멈추기)'}</button>
        {/each}
      </div>
    </div>
    {#if !editable}<p class="sub">이벤트 중에는 바꿀 수 없어요 (가격·한도는 개장 전에만)</p>{/if}
    <table class="tbl">
      <thead><tr><th>아이템</th><th class="r">가격</th><th class="r">구매 한도</th><th class="r">보유 한도</th><th class="r">조합 비용</th><th></th></tr></thead>
      <tbody>
        {#each IDS as id}
          {@const d = st.defs[id]}
          <tr>
            <td><span class="row"><ItemIcon {id} size={18} /> {NAMES[id]}</span></td>
            <td class="r">{#if d.price > 0}<input class="inp w80" type="number" aria-label="{NAMES[id]} 가격" bind:value={edit[id].price} disabled={!editable} />{:else}<span class="sub">팔지 않음</span>{/if}</td>
            <td class="r">{#if d.price > 0}<input class="inp w80" type="number" aria-label="{NAMES[id]} 구매 한도" bind:value={edit[id].buyLimit} disabled={!editable} />{:else}–{/if}</td>
            <td class="r">{#if id !== 'scrap'}<input class="inp w80" type="number" aria-label="{NAMES[id]} 보유 한도" bind:value={edit[id].holdLimit} disabled={!editable} />{:else}–{/if}</td>
            <td class="r num">{id === 'thermal' ? '조각 3' : id === 'cooler' ? '조각 10' : '–'}</td>
            <td>{#if id !== 'scrap'}<button class="btn" disabled={!editable} onclick={() => saveRule(id)}>적용</button>{/if}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
{/if}

<style>
  .grid4 {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
    margin-bottom: 8px;
  }
  .grid2 {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 8px;
    margin-bottom: 8px;
  }
  @media (max-width: 900px) {
    .grid4,
    .grid2 {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
  }
  .kv {
    display: flex;
    justify-content: space-between;
    font-size: 13px;
  }
  .kv span {
    color: var(--text-sub);
  }
  .big {
    font-size: 20px;
    font-weight: 700;
  }
  .gap {
    gap: 8px;
    flex-wrap: wrap;
    margin-top: 8px;
  }
  .w80 {
    width: 90px;
    text-align: right;
  }
</style>
