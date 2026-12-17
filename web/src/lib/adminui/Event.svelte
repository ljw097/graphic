<script lang="ts">
  import { adm, admin, poll, run, ask } from './store.svelte';
  import { won, gold, clock } from '$lib/format';
  import { PHASE_NAMES, downloadText } from '$lib/admin';
  let { screen }: { screen: 'notice' | 'time' | 'settle' } = $props();

  // ── 공지 ──
  let text = $state('');
  let feed = $state<any[]>([]);
  async function loadFeed() {
    feed = (await admin('/broadcasts')).items;
  }
  async function send() {
    const a = await ask({ title: '전체 공지 보내기', effect: `모든 참가자 화면 위에 '${text}'가 떠요` });
    if (!a.ok) return;
    if (await run('공지', () => admin('/broadcasts', { method: 'POST', body: { text } }))) text = '';
    loadFeed();
  }

  // ── 이벤트 시간 ──
  let ev = $state<any>(null);
  let openAt = $state('');
  let endsAt = $state('');
  async function loadEv() {
    ev = await admin('/event');
  }
  // 날짜까지 고른다 (자정을 넘는 긴 이벤트도 헷갈리지 않게). 값은 이 기기 시간대
  const p2 = (n: number) => String(n).padStart(2, '0');
  const toInput = (t: number) => {
    const d = new Date(t);
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
  };
  const toTs = (v: string) => (v ? new Date(v).getTime() : undefined);
  /** 입력칸은 분 단위라 서버 시각과 분까지만 비교 */
  const sameMin = (v: string, t: number) => !!v && Math.floor((toTs(v) ?? 0) / 60_000) === Math.floor(t / 60_000);
  /** 오늘이면 "14:30", 다른 날이면 "12/18 02:00" */
  const hm = (t: number) => {
    const d = new Date(t);
    const time = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
    return d.toDateString() === new Date().toDateString() ? time : `${d.getMonth() + 1}/${d.getDate()} ${time}`;
  };
  // 서버 값이 바뀌면 입력칸도 맞춘다
  let seenT0 = 0;
  let seenEnd = 0;
  $effect(() => {
    if (!ev) return;
    if (ev.t0 !== seenT0) {
      seenT0 = ev.t0;
      openAt = toInput(ev.t0);
    }
    if (ev.endsAt !== seenEnd) {
      seenEnd = ev.endsAt;
      endsAt = toInput(ev.endsAt);
    }
  });
  const canOpen = $derived(ev?.phase === 'lobby' || ev?.phase === 'presim');
  const canEnd = $derived(!!ev && ev.phase !== 'closing' && ev.phase !== 'closed');
  async function shiftEnd(min: number) {
    const ts = ev.endsAt + min * 60_000;
    const a = await ask({ title: `마감을 ${Math.abs(min)}분 ${min > 0 ? '늦춰' : '당겨'} ${hm(ts)}로`, effect: `"마감 시각이 ${hm(ts)}로 바뀌었어요" 공지가 나가요`, phrase: min < 0 ? '마감 변경' : undefined, danger: min < 0 });
    if (a.ok) await run('일정 변경', () => admin('/event/schedule', { method: 'POST', body: { endsAt: ts } }));
    loadEv();
  }
  async function reschedule(which: 'open' | 'end') {
    const ts = toTs(which === 'open' ? openAt : endsAt);
    if (!ts || !Number.isFinite(ts)) return;
    const a = await ask(
      which === 'open'
        ? { title: `개장 시각을 ${hm(ts)}로`, effect: `"개장 시각이 ${hm(ts)}로 바뀌었어요" 공지가 나가요` }
        : { title: `마감 시각을 ${hm(ts)}로`, effect: `"마감 시각이 ${hm(ts)}로 바뀌었어요" 공지가 나가요`, phrase: '마감 변경', danger: true },
    );
    if (a.ok) await run('일정 변경', () => admin('/event/schedule', { method: 'POST', body: which === 'open' ? { openAt: ts } : { endsAt: ts } }));
    loadEv();
  }
  async function openNow() {
    const a = await ask({ title: '지금 개장', effect: "'지금 개장해요!' 공지가 나가고 로비 화면이 거래 화면으로 바뀌어요", phrase: '지금 개장', danger: true });
    if (a.ok) await run('지금 개장', () => admin('/event/schedule', { method: 'POST', body: { openAt: Date.now() } }));
    loadEv();
  }
  async function extend(min: number) {
    const a = await ask({ title: `마감 ${min}분 연장`, effect: '참가자 화면의 남은 시간이 늘어나요' });
    if (a.ok) await run(`${min}분 연장`, () => admin('/event/phase', { method: 'POST', body: { extendMinutes: min } }));
    loadEv();
  }
  // 타임라인: 로비 → 개장 → 취소 금지 → 명목 마감(마감 경매 시작) → 실제 마감
  const tl = $derived.by(() => {
    if (!ev) return null;
    const a = ev.lobbyAt;
    const b = ev.endsAt + (ev.randomEndMaxMs ?? 0);
    const span = b - a || 1;
    const x = (t: number) => Math.max(0, Math.min(100, ((t - a) / span) * 100));
    return {
      segs: [
        { name: '로비', from: x(ev.lobbyAt), to: x(ev.t0), c: 'var(--text-sub)' },
        { name: '개장', from: x(ev.t0), to: x(ev.cancelFreezeAt ?? ev.closingAt), c: 'var(--success)' },
        { name: '취소 금지', from: x(ev.cancelFreezeAt ?? ev.closingAt), to: x(ev.closingAt), c: 'var(--warn)' },
        { name: '마감 경매', from: x(ev.closingAt), to: x(ev.endsAt), c: 'var(--danger)' },
        { name: '실제 마감 구간', from: x(ev.endsAt), to: 100, c: '#555' },
      ],
      now: x(Date.now()),
    };
  });

  // ── 정산 ──
  let st = $state<any>(null);
  async function loadSt() {
    st = await admin('/settlement');
  }
  const SRC: Record<string, string> = { auction: '경매 체결', vwap: '30분 VWAP', mid: '중간 호가', bid: '팔면 받는 값', cost: '들어간 비용' };
  async function request() {
    const a = await ask({ title: '최종 순위 확정 요청', effect: '승인하면 참가자 결과 화면이 확정돼요' });
    if (a.ok) await run('확정 요청', () => admin('/settlement/request', { method: 'POST' }));
    loadSt();
  }
  async function approve() {
    const a = await ask({ title: '최종 순위 승인', effect: "'최종 순위가 확정됐어요' 소식이 나가고 결과가 공개돼요", phrase: '순위 확정', danger: true });
    if (a.ok) await run('정산 승인', () => admin('/settlement/approve', { method: 'POST' }));
    loadSt();
  }
  async function exportCsv() {
    const r = await admin('/settlement/export');
    downloadText('result.csv', r.csv);
  }

  $effect(() => {
    if (screen === 'notice') return poll(loadFeed, 10_000);
    if (screen === 'time') return poll(loadEv, 5000);
    return poll(loadSt, 10_000);
  });
</script>

{#if screen === 'notice'}
  <header class="head"><h1>공지·소식</h1></header>
  <div class="card form">
    <textarea class="inp ta" maxlength="80" bind:value={text} placeholder="모든 참가자에게 보낼 공지 (80자)" aria-label="공지 내용"></textarea>
    <div class="between"><span class="sub">{text.length}/80</span><button class="btn primary big" disabled={!text.trim()} onclick={send}>보내기</button></div>
  </div>
  <h3>최근 소식</h3>
  <ul class="plain">{#each feed as f}<li><span class="sub">{clock(f.at)}</span> {f.text}</li>{/each}</ul>
{:else if screen === 'time'}
  <header class="head"><h1>이벤트 시간</h1></header>
  {#if ev && tl}
    <div class="card">
      <div class="sub">{PHASE_NAMES[ev.phase] ?? ev.phase} · 마감 경매 시작 {clock(ev.closingAt)} · 명목 마감 {clock(ev.endsAt)}</div>
      <div class="tl" aria-hidden="true">
        {#each tl.segs as s}<span class="seg" style:left="{s.from}%" style:width="{Math.max(0, s.to - s.from)}%" style:background={s.c} title={s.name}></span>{/each}
        <span class="now" style:left="{tl.now}%"></span>
      </div>
      <div class="legend">{#each tl.segs as s}<span><i style:background={s.c}></i>{s.name}</span>{/each}</div>
    </div>
    <div class="grid2">
      <div class="card form">
        <b>개장 시각</b>
        <div class="sub">지금 {clock(ev.t0)}</div>
        {#if canOpen}
          <div class="row gap wrap"><input class="inp" type="datetime-local" bind:value={openAt} aria-label="새 개장 시각" /><button class="btn" disabled={!openAt || sameMin(openAt, ev.t0)} onclick={() => reschedule('open')}>바꾸기</button><button class="btn red" onclick={openNow}>지금 개장</button></div>
          <div class="sub small">개장을 옮기면 마감도 같은 만큼 옮겨져요</div>
        {:else}
          <div class="sub small">이미 개장해서 바꿀 수 없어요</div>
        {/if}
      </div>
      <div class="card form">
        <b>마감 시각</b>
        <div class="sub">지금 {clock(ev.endsAt)}</div>
        {#if canEnd}
          <div class="row gap wrap">{#each [-60, -30, 30, 60] as m}<button class="btn" onclick={() => shiftEnd(m)}>{m > 0 ? '+' : '−'}{Math.abs(m)}분</button>{/each}</div>
          <div class="row gap wrap"><input class="inp" type="datetime-local" bind:value={endsAt} aria-label="새 마감 시각" /><button class="btn red" disabled={!endsAt || sameMin(endsAt, ev.endsAt)} onclick={() => reschedule('end')}>바꾸기</button></div>
          <div class="sub small">마감 경매는 마감 {Math.round((ev.endsAt - ev.closingAt) / 60_000)}분 전에 시작해요. 정규 거래는 최소 10분 남아야 해요</div>
        {:else}
          <div class="sub small">마감 경매가 시작돼서 바꿀 수 없어요. 장애 때는 오른쪽 연장을 쓰세요</div>
        {/if}
      </div>
      <div class="card form">
        <b>연장</b>
        <div class="sub">남은 연장 가능 {Math.round(ev.extendLeftMs / 60_000)}분 (합계 30분)</div>
        <div class="row gap">{#each [5, 10, 15] as m}<button class="btn" disabled={ev.phase === 'closed' || ev.extendLeftMs < m * 60_000} onclick={() => extend(m)}>+{m}분</button>{/each}</div>
      </div>
    </div>
  {/if}
{:else}
  <header class="head"><h1>마감 정산</h1><div class="acts"><button class="btn" onclick={exportCsv}>결과 CSV</button></div></header>
  {#if st}
    <div class="card">
      <b>상태: {st.settlement.status === 'approved' ? '확정됨' : st.settlement.status === 'requested' ? '승인 대기' : '요청 전'}</b>
      {#if st.settlement.requestedBy}<div class="sub">요청 {st.settlement.requestedBy} · {clock(st.settlement.requestedAt)}</div>{/if}
      {#if st.settlement.approvedBy}<div class="sub">승인 {st.settlement.approvedBy} · {clock(st.settlement.approvedAt)}</div>{/if}
      <div class="row gap" style="margin-top:8px">
        <button class="btn primary" disabled={st.phase !== 'closed' || st.settlement.status !== 'none'} onclick={request}>확정 요청</button>
        <button class="btn red" disabled={st.settlement.status !== 'requested'} onclick={approve}>승인</button>
      </div>
      {#if st.phase !== 'closed'}<div class="sub">이벤트가 끝난 뒤에 확정할 수 있어요</div>{/if}
    </div>
    <div class="grid2">
      <div>
        <h3>종목별 마감가</h3>
        <table class="tbl"><thead><tr><th>단계</th><th class="r">마감가</th><th class="r">평가가</th><th>근거</th></tr></thead><tbody>
          {#each st.prices as p}<tr><td>+{p.level}</td><td class="r num">{p.final === null ? '–' : won(p.final)}</td><td class="r num">{won(p.valuation)}</td><td class="sub">{SRC[p.source] ?? p.source ?? '–'}</td></tr>{/each}
        </tbody></table>
      </div>
      <div>
        <h3>순위 미리보기</h3>
        <table class="tbl"><tbody>{#each st.preview as e}<tr><td class="num">{e.rank}</td><td>{e.nickname}</td><td class="r num">{gold(e.total)}</td></tr>{/each}</tbody></table>
      </div>
    </div>
  {/if}
{/if}

<style>
  .form {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .wrap {
    flex-wrap: wrap;
  }
  .small {
    font-size: 12px;
  }
  .ta {
    min-height: 80px;
    resize: vertical;
    font-size: 16px;
    padding: 10px;
  }
  .big {
    height: 44px;
    min-width: 120px;
  }
  .plain {
    list-style: none;
    padding: 0;
    margin: 0;
    font-size: 13px;
  }
  .plain li {
    padding: 6px 0;
    border-bottom: 1px solid var(--line);
  }
  .grid2 {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 10px;
    margin-top: 10px;
  }
  .gap {
    gap: 8px;
  }
  .tl {
    position: relative;
    height: 18px;
    border-radius: 9px;
    background: var(--line);
    margin: 12px 0 6px;
    overflow: hidden;
  }
  .seg {
    position: absolute;
    top: 0;
    bottom: 0;
    opacity: 0.75;
  }
  .now {
    position: absolute;
    top: -2px;
    bottom: -2px;
    width: 3px;
    background: var(--text);
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    font-size: 12px;
    color: var(--text-sub);
  }
  .legend i {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 2px;
    margin-right: 4px;
  }
  h3 {
    font-size: 14px;
    margin: 14px 0 4px;
  }
</style>
