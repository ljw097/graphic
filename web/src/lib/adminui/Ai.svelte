<script lang="ts">
  import { admin, poll, run, ask } from './store.svelte';
  import { won, gold, pct, clock } from '$lib/format';
  import { RUMOR_KINDS } from '$lib/admin';
  let { screen }: { screen: 'aiperf' | 'aiknobs' | 'rumors' } = $props();
  let st = $state<any>(null);
  let knobs = $state({ activity: 1, spread: 0, assembleRate: 1 });
  let arch = $state('');
  let level = $state('');
  let rumors = $state<any>(null);
  let rKind = $state<string>('collectors');
  let rLevel = $state(5);
  let sortKey = $state<'pnl' | 'count' | 'retired'>('pnl');
  let loadedKnobs = false;
  async function load() {
    st = await admin('/agents/params');
    if (!loadedKnobs) {
      knobs = { ...st.knobs };
      loadedKnobs = true;
    }
  }
  async function loadRumors() {
    rumors = await admin('/rumors');
  }
  $effect(() => (screen === 'rumors' ? poll(loadRumors, 10_000) : poll(load, 10_000)));
  const rows = $derived(st ? [...st.byArch].sort((a: any, b: any) => (b[sortKey] ?? 0) - (a[sortKey] ?? 0)) : []);
  async function applyKnobs() {
    const a = await ask({ title: 'AI 손잡이 적용', effect: '참가자에게 직접 보이는 변화는 없고, 시장 호가·거래량이 달라져요' });
    if (a.ok) await run('AI 조절', () => admin('/agents/params', { method: 'PATCH', body: knobs }));
    loadedKnobs = false;
    load();
  }
  async function stop(kind: 'arch' | 'level' | 'all') {
    const body = kind === 'arch' ? { archetype: arch } : kind === 'level' ? { level: Number(level) } : {};
    const a = await ask(
      kind === 'all'
        ? { title: 'AI 전체 정지', effect: "모든 AI 주문이 취소되고 '시장 점검 중' 소식이 나가요", phrase: 'AI 전체 정지', danger: true, confirmText: '전체 정지' }
        : kind === 'level'
          ? { title: `+${level} 종목 AI 정지`, effect: `+${level} 카드 시장 점검 중 소식이 나가요`, danger: true }
          : { title: `성향 '${arch}' 정지`, effect: '참가자에게 보이는 소식은 없어요', danger: true },
    );
    if (a.ok) await run('AI 정지', () => admin('/agents/stop', { method: 'POST', body }));
    load();
  }
  async function start() {
    const a = await ask({ title: 'AI 모두 재개', effect: '멈췄던 AI가 다시 주문을 내요' });
    if (a.ok) await run('AI 재개', () => admin('/agents/start', { method: 'POST', body: {} }));
    load();
  }
  async function fire() {
    const a = await ask({ title: '소문 지금 내기', effect: '참가자 화면 소식 띠에 소문이 떠요' });
    if (a.ok) await run('소문', () => admin('/rumors', { method: 'POST', body: { kind: rKind, level: rKind === 'whale' ? rLevel : undefined } }));
    loadRumors();
  }
  async function cancelRumor(id: number) {
    const a = await ask({ title: '소문 취소', effect: '진행 중인 소문 효과가 바로 끝나요' });
    if (a.ok) await run('소문 취소', () => admin(`/rumors/${id}`, { method: 'DELETE' }));
    loadRumors();
  }
</script>

{#if screen === 'aiperf'}
  <header class="head"><h1>성향별 성과</h1>
    <div class="acts"><select class="inp" bind:value={sortKey} aria-label="정렬"><option value="pnl">손익순</option><option value="count">수순</option><option value="retired">은퇴순</option></select></div>
  </header>
  {#if st}
    <div class="sub">활동 중 {st.agents} · 교체 {st.replacements} · 예비 자금 {gold(st.pool)} · 대기열 {st.queue} · 버린 주문 {st.dropped}</div>
    <table class="tbl">
      <thead><tr><th>성향</th><th class="r">수</th><th class="r">손익</th><th class="r">총자산</th><th class="r">은퇴</th><th>상태</th></tr></thead>
      <tbody>
        {#each rows as r (r.arch)}
          <tr><td>{r.name} <span class="sub">{r.arch}</span></td><td class="r num">{r.count}</td><td class="r num {r.pnl > 0 ? 'up' : r.pnl < 0 ? 'down' : ''}">{pct(r.pnl)}</td><td class="r num">{won(r.total)}</td><td class="r num">{r.retired}</td><td class="sub">{st.stopped.arch.includes(r.arch) ? '정지' : ''}</td></tr>
        {/each}
      </tbody>
    </table>
  {/if}
{:else if screen === 'aiknobs'}
  <header class="head"><h1>조절·비상 정지</h1></header>
  {#if st}
    <div class="card form">
      <b>손잡이</b>
      <label>활동 배수 <span class="num">{knobs.activity.toFixed(2)}</span><input type="range" min="0.5" max="1.5" step="0.05" bind:value={knobs.activity} /><small class="sub">0.5 ~ 1.5</small></label>
      <label>호가 간격 <span class="num">{knobs.spread}</span><input type="range" min="-1" max="1" step="1" bind:value={knobs.spread} /><small class="sub">−1 좁게 · 0 · +1 넓게</small></label>
      <label>조립 참여율 <span class="num">{knobs.assembleRate.toFixed(2)}</span><input type="range" min="0.3" max="1" step="0.05" bind:value={knobs.assembleRate} /><small class="sub">0.3 ~ 1</small></label>
      <button class="btn primary" onclick={applyKnobs}>적용</button>
    </div>
    <div class="card form emerg">
      <b>비상 정지</b>
      <div class="sub">지금: {st.stopped.all ? '전체 정지' : '운영 중'}{st.stopped.arch.length ? ` · 성향 ${st.stopped.arch.join(', ')}` : ''}{st.stopped.levels.length ? ` · 종목 ${st.stopped.levels.map((l: number) => '+' + l).join(', ')}` : ''}</div>
      <div class="row gap">
        <select class="inp" bind:value={arch} aria-label="성향"><option value="">성향 고르기</option>{#each st.byArch as r}<option value={r.arch}>{r.name}</option>{/each}</select>
        <button class="btn red" disabled={!arch} onclick={() => stop('arch')}>성향 정지</button>
      </div>
      <div class="row gap">
        <select class="inp" bind:value={level} aria-label="종목"><option value="">종목 고르기</option>{#each Array(21) as _, l}<option value={String(l)}>+{l}</option>{/each}</select>
        <button class="btn red" disabled={level === ''} onclick={() => stop('level')}>종목 정지</button>
      </div>
      <div class="row gap">
        <button class="btn red" onclick={() => stop('all')}>전체 정지</button>
        <button class="btn" onclick={start}>모두 재개</button>
      </div>
    </div>
  {/if}
{:else}
  <header class="head"><h1>시장 소문</h1></header>
  <div class="card form">
    <b>지금 발생</b>
    <div class="row gap">
      <select class="inp" bind:value={rKind} aria-label="소문 종류">{#each RUMOR_KINDS as [k, t]}<option value={k}>{t}</option>{/each}</select>
      {#if rKind === 'whale'}<input class="inp w60" type="number" min="1" max="19" bind:value={rLevel} aria-label="단계" />{/if}
      <button class="btn primary" onclick={fire}>내기</button>
    </div>
  </div>
  {#if rumors}
    <h3>진행 중</h3>
    <table class="tbl"><tbody>
      {#each rumors.active as r (r.id)}<tr><td>{r.text}</td><td class="sub">{clock(r.endsAt)}까지</td><td><button class="btn" onclick={() => cancelRumor(r.id)}>취소</button></td></tr>{:else}<tr><td class="sub">없음</td></tr>{/each}
    </tbody></table>
    <h3>예정</h3>
    <div class="sub">{rumors.planned.filter((t: number) => t > Date.now()).map((t: number) => clock(t)).join(' · ') || '없음'}</div>
    <h3>지난 소문</h3>
    <table class="tbl"><tbody>
      {#each rumors.past as r (r.id)}<tr><td>{r.text}</td><td class="sub">{clock(r.startsAt)} ~ {clock(r.endsAt)}</td></tr>{:else}<tr><td class="sub">없음</td></tr>{/each}
    </tbody></table>
  {/if}
{/if}

<style>
  .form {
    display: flex;
    flex-direction: column;
    gap: 10px;
    max-width: 560px;
    margin-bottom: 12px;
  }
  .form label {
    display: grid;
    grid-template-columns: 110px 50px 1fr 120px;
    gap: 8px;
    align-items: center;
    font-size: 13px;
  }
  @media (max-width: 600px) {
    .form label {
      grid-template-columns: 1fr auto;
    }
    .form label input[type='range'],
    .form label small {
      grid-column: 1 / -1;
    }
  }
  .emerg {
    border: 2px solid var(--danger);
  }
  .gap {
    gap: 8px;
  }
  .w60 {
    width: 70px;
  }
  h3 {
    font-size: 14px;
    margin: 14px 0 4px;
  }
</style>
