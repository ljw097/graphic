<script lang="ts">
  import { admin, poll, run, ask, go, onEnter } from './store.svelte';
  import { won, pct, clock, chg } from '$lib/format';
  import { downloadText, csvCell } from '$lib/admin';
  let { screen }: { screen: 'levels' | 'trades' | 'vi' | 'dealer' | 'sanctions' } = $props();

  // ── 종목 현황 ──
  let lv = $state<any>(null);
  const SRC: Record<string, string> = { vwap: 'VWAP', mid: '중간 호가', bid: '팔면 받는 값', cost: '들어간 비용' };
  // 호가 차이가 목표(4%)를 5분 넘게 벗어난 행
  const wideSince = new Map<number, number>();
  async function loadLevels() {
    lv = await admin('/market/levels');
    const now = Date.now();
    for (const r of lv.items) {
      if (r.spreadPct !== null && r.spreadPct > 0.04) {
        if (!wideSince.has(r.level)) wideSince.set(r.level, now);
      } else wideSince.delete(r.level);
    }
  }
  const wideLong = (l: number) => (wideSince.get(l) ?? Infinity) < Date.now() - 5 * 60_000;
  async function toggleHalt(r: any) {
    if (r.halted) {
      const a = await ask({ title: `+${r.level} 점검 끝내기`, effect: '이 종목 거래가 다시 열리고 점검 끝 소식이 나가요' });
      if (a.ok) await run(`+${r.level} 재개`, () => admin('/market/resume', { method: 'POST', body: { level: r.level } }));
    } else {
      const a = await ask({ title: `+${r.level} 종목 점검`, effect: '이 종목 화면에 점검 띠가 뜨고 새 주문을 받지 않아요', reason: 'optional' });
      if (a.ok) await run(`+${r.level} 점검`, () => admin('/market/halt', { method: 'POST', body: { level: r.level, reason: a.reason } }));
    }
    loadLevels();
  }
  async function haltAll() {
    if (lv?.haltAll) {
      const a = await ask({ title: '전체 점검 끝내기', effect: '모든 종목 거래가 다시 열려요 (10분 넘게 멈췄으면 그만큼 마감이 늦춰져요)' });
      if (a.ok) await run('전체 재개', () => admin('/market/resume', { method: 'POST', body: {} }));
    } else {
      const a = await ask({ title: '전체 점검', effect: '모든 참가자 화면에 점검 띠가 뜨고 전체 공지가 나가요', phrase: '전체 점검', reason: 'optional', danger: true, confirmText: '전체 점검 시작' });
      if (a.ok) await run('전체 점검', () => admin('/market/halt', { method: 'POST', body: { level: 'all', reason: a.reason } }));
    }
    loadLevels();
  }

  // ── 체결 조회 ──
  let accA = $state('');
  let accB = $state('');
  let tLevel = $state('');
  let tFrom = $state('');
  let tTo = $state('');
  let offOnly = $state(false);
  let trades = $state<any[]>([]);
  let tCount = $state(0);
  let picked = $state<any>(null);
  const toMs = (hhmm: string) => {
    if (!hhmm) return '';
    const [h, m] = hhmm.split(':').map(Number);
    const d = new Date();
    d.setHours(h, m, 0, 0);
    return String(d.getTime());
  };
  async function loadTrades() {
    const p = new URLSearchParams({ accounts: [accA, accB].filter(Boolean).join(','), level: tLevel, from: toMs(tFrom), to: toMs(tTo), ...(offOnly ? { off: '1' } : {}) });
    const r = await admin(`/trades?${p}`);
    trades = r.items;
    tCount = r.count;
  }
  function exportTrades() {
    const rows = ['id,at,level,price,qty,buyer,buyAcc,seller,sellAcc,deviation'];
    for (const t of trades) rows.push([t.id, new Date(t.at).toISOString(), t.level, t.price, t.qty, t.buyer, t.buyAcc, t.seller, t.sellAcc, t.deviation.toFixed(4)].map(csvCell).join(','));
    downloadText('trades.csv', rows.join('\n'));
  }

  // ── VI ──
  let vi = $state<any>(null);
  let viForm = $state({ movePct: 10, windowSec: 60, durationSec: 60 });
  async function loadVi() {
    const r = await admin('/market/levels');
    vi = r.vi;
    lv = r;
  }
  $effect(() => {
    if (vi) viForm = { movePct: Math.round(vi.move * 100), windowSec: Math.round(vi.windowMs / 1000), durationSec: Math.round(vi.durationMs / 1000) };
  });
  async function viToggle() {
    const turningOff = vi.on;
    const a = await ask(
      turningOff
        ? { title: 'VI 끄기', effect: '가격이 급하게 움직여도 거래가 멈추지 않는다는 소식이 나가요', phrase: 'VI 끄기', danger: true }
        : { title: 'VI 켜기', effect: '가격이 급하게 움직이면 잠깐 쉬어 간다는 소식이 나가요' },
    );
    if (a.ok) await run(turningOff ? 'VI 끄기' : 'VI 켜기', () => admin('/market/vi', { method: 'POST', body: { on: !turningOff } }));
    loadVi();
  }
  async function viSave() {
    const a = await ask({ title: 'VI 기준 바꾸기', effect: `${viForm.windowSec}초 안에 ${viForm.movePct}% 넘게 움직이면 ${viForm.durationSec}초 쉬어요` });
    if (a.ok) await run('VI 기준 변경', () => admin('/market/vi', { method: 'POST', body: viForm }));
    loadVi();
  }

  // ── 매입상 ──
  let dealer = $state<any>(null);
  let dealerHist = $state<{ t: number; v: number }[]>([]);
  async function loadDealer() {
    dealer = await admin('/dealer/stats');
    dealerHist = [...dealerHist.slice(-119), { t: Date.now(), v: dealer.soldHumans }];
  }
  async function dealerToggle() {
    const pause = !dealer.paused;
    const a = await ask({ title: pause ? '매입상 멈추기' : '매입상 다시 열기', effect: pause ? "'중고 매입상이 잠시 쉬어요' 소식이 나가고 +0 팔기 버튼이 잠겨요" : '+0 카드를 다시 팔 수 있어요' });
    if (a.ok) await run(pause ? '매입상 중지' : '매입상 재개', () => admin(pause ? '/dealer/pause' : '/dealer/resume', { method: 'POST' }));
    loadDealer();
  }

  // ── 제재 기록 ──
  let sanc = $state<any[]>([]);

  $effect(() => {
    if (screen === 'levels') return poll(loadLevels, 5000);
    if (screen === 'vi') return poll(loadVi, 10_000);
    if (screen === 'dealer') return poll(loadDealer, 10_000);
    if (screen === 'sanctions') return poll(async () => (sanc = (await admin('/sanctions')).items), 10_000);
    if (screen === 'trades') loadTrades().catch(() => {});
  });
</script>

{#if screen === 'levels'}
  <header class="head">
    <h1>종목 현황</h1>
    <div class="acts"><button class="btn" class:red={!lv?.haltAll} onclick={haltAll}>{lv?.haltAll ? '전체 점검 끝내기' : '전체 점검'}</button></div>
  </header>
  {#if lv}
    <div class="tblwrap">
      <table class="tbl">
        <thead><tr><th>단계</th><th class="r">현재가</th><th class="r">등락</th><th class="r">호가 차이</th><th class="r">사자 잔량</th><th class="r">팔자 잔량</th><th class="r">평가가</th><th>출처</th><th class="r">유통량</th><th class="r">VI</th><th>점검</th></tr></thead>
        <tbody>
          {#each lv.items as r (r.level)}
            <tr class:warnrow={wideLong(r.level)}>
              <td>+{r.level}</td>
              <td class="r num">{won(r.price)}</td>
              <td class="r num {r.change > 0 ? 'up' : r.change < 0 ? 'down' : ''}">{chg(r.change)}</td>
              <td class="r num">{r.spreadPct === null ? '–' : pct(r.spreadPct)}</td>
              <td class="r num">{won(r.bidQty)}</td>
              <td class="r num">{won(r.askQty)}</td>
              <td class="r num">{won(r.valuation)}</td>
              <td class="sub">{SRC[r.valSource] ?? r.valSource ?? '–'}</td>
              <td class="r num">{won(r.supply)}</td>
              <td class="r num">{r.viLeftMs ? Math.ceil(r.viLeftMs / 1000) + '초' : ''}</td>
              <td><label class="sw"><input type="checkbox" aria-label="+{r.level} 점검" checked={r.halted} disabled={lv.haltAll} onchange={(e) => { e.currentTarget.checked = r.halted; toggleHalt(r); }} /> {r.halted ? '점검 중' : ''}</label></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="sub">주황 바탕: 호가 차이가 목표(4%)를 5분 넘게 벗어난 종목</p>
  {/if}
{:else if screen === 'trades'}
  <header class="head"><h1>체결·주문 조회</h1><div class="acts"><button class="btn" onclick={exportTrades} disabled={!trades.length}>CSV 내보내기</button></div></header>
  <div class="filters">
    <input class="inp w90" placeholder="계정 번호" bind:value={accA} aria-label="계정 1" />
    <input class="inp w90" placeholder="계정 번호 2" bind:value={accB} aria-label="계정 2" />
    <select class="inp" bind:value={tLevel} aria-label="종목"><option value="">모든 종목</option>{#each Array(21) as _, l}<option value={String(l)}>+{l}</option>{/each}</select>
    <input class="inp" type="time" bind:value={tFrom} aria-label="부터" />
    <input class="inp" type="time" bind:value={tTo} aria-label="까지" />
    <label class="chk"><input type="checkbox" bind:checked={offOnly} /> 시세에서 20% 넘게 벗어난 것만</label>
    <button class="btn primary" onclick={() => loadTrades()}>조회</button>
  </div>
  <div class="sub">{won(tCount)}건 {accA && accB ? '· 두 계정 사이 체결만' : ''}</div>
  <div class="split">
    <div class="tblwrap">
      <table class="tbl">
        <thead><tr><th>시각</th><th>종목</th><th class="r">가격</th><th class="r">수량</th><th>산 사람</th><th>판 사람</th><th class="r">시세 대비</th></tr></thead>
        <tbody>
          {#each trades as t (t.id)}
            <tr class:on={picked?.id === t.id} tabindex="0" aria-selected={picked?.id === t.id} onclick={() => (picked = t)} onkeydown={onEnter(() => (picked = t))}>
              <td class="sub">{clock(t.at)}</td><td>+{t.level}</td><td class="r num">{won(t.price)}</td><td class="r num">{t.qty}</td>
              <td>{t.buyer} <span class="sub">#{t.buyAcc}</span></td><td>{t.seller} <span class="sub">#{t.sellAcc}</span></td>
              <td class="r num" class:redt={Math.abs(t.deviation) >= 0.2}>{chg(t.deviation)}</td>
            </tr>
          {:else}<tr><td colspan="7" class="sub">없음</td></tr>{/each}
        </tbody>
      </table>
    </div>
    {#if picked}
      <div class="card">
        <b>체결 #{picked.id}</b>
        <div class="sub">+{picked.level} · {won(picked.price)} G × {picked.qty} · {clock(picked.at)}</div>
        <div>매수 주문 #{picked.buyOrder} · <button class="link" onclick={() => go('accounts', { account: picked.buyAcc })}>{picked.buyer}</button></div>
        <div>매도 주문 #{picked.sellOrder} · <button class="link" onclick={() => go('accounts', { account: picked.sellAcc })}>{picked.seller}</button></div>
      </div>
    {/if}
  </div>
{:else if screen === 'vi'}
  <header class="head"><h1>VI·가격 제한</h1></header>
  {#if vi}
    <div class="card form">
      <div class="between"><b>변동성 완화(VI)</b><button class="btn" class:red={vi.on} onclick={viToggle}>{vi.on ? 'VI 끄기' : 'VI 켜기'}</button></div>
      <div class="sub">지금: {vi.on ? '켜짐' : '꺼짐'} · {Math.round(vi.windowMs / 1000)}초 안에 {Math.round(vi.move * 100)}% 넘게 움직이면 {Math.round(vi.durationMs / 1000)}초 쉬어요</div>
      <label>움직임 기준 (%) <input class="inp" type="number" min="1" max="50" bind:value={viForm.movePct} /></label>
      <label>보는 시간 (초) <input class="inp" type="number" min="10" max="600" bind:value={viForm.windowSec} /></label>
      <label>쉬는 시간 (초) <input class="inp" type="number" min="10" max="600" bind:value={viForm.durationSec} /></label>
      <button class="btn primary" onclick={viSave}>기준 적용</button>
    </div>
    {#if lv}
      <div class="sub">지금 쉬는 종목: {lv.items.filter((r: any) => r.viLeftMs > 0).map((r: any) => `+${r.level}`).join(', ') || '없음'}</div>
    {/if}
  {/if}
{:else if screen === 'dealer'}
  <header class="head"><h1>중고 매입상</h1>{#if dealer}<div class="acts"><button class="btn" class:red={!dealer.paused} onclick={dealerToggle}>{dealer.paused ? '다시 열기' : '멈추기'}</button></div>{/if}</header>
  {#if dealer}
    <div class="kpis3">
      <div class="kpi"><span>상태</span><b>{dealer.paused ? '멈춤' : '영업 중'}</b></div>
      <div class="kpi"><span>사람이 판 +0 카드</span><b>{won(dealer.soldHumans)}장</b></div>
      <div class="kpi"><span>가격 · 1인 한도</span><b>{dealer.price} G · {dealer.limit}장</b></div>
    </div>
    <p class="sub">판매량 추이는 이 화면을 연 뒤부터 10초마다 기록해요: {dealerHist.map((x) => x.v).slice(-12).join(' → ')}</p>
  {/if}
{:else}
  <header class="head"><h1>제재 기록</h1></header>
  <div class="tblwrap">
    <table class="tbl">
      <thead><tr><th>시각</th><th>참가자</th><th>조치</th><th>사유</th><th>운영자</th></tr></thead>
      <tbody>
        {#each sanc as s}
          <tr tabindex="0" onclick={() => go('accounts', { account: s.accountId })} onkeydown={onEnter(() => go('accounts', { account: s.accountId }))}><td class="sub">{clock(s.at)}</td><td>{s.nickname} <span class="sub">#{s.accountId}</span></td><td>{s.action}{s.before ? ` (${s.before} → ${s.after})` : ''}</td><td>{s.reason || '–'}</td><td>{s.by}</td></tr>
        {:else}<tr><td colspan="5" class="sub">없음</td></tr>{/each}
      </tbody>
    </table>
  </div>
{/if}

<style>
  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
    align-items: center;
  }
  .w90 {
    width: 110px;
  }
  .chk {
    display: flex;
    gap: 4px;
    align-items: center;
    font-size: 13px;
  }
  .split {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 280px;
    gap: 12px;
    align-items: start;
  }
  .warnrow td {
    background: color-mix(in srgb, var(--warn) 18%, transparent);
  }
  tr.on td {
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }
  .form {
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-width: 520px;
  }
  .form label {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }
  .form .inp {
    width: 120px;
  }
  .kpis3 {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
    margin-bottom: 8px;
  }
  .kpi {
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid var(--line);
    display: flex;
    flex-direction: column;
  }
  .kpi span {
    font-size: 12px;
    color: var(--text-sub);
  }
  .sw {
    display: flex;
    gap: 4px;
    align-items: center;
    font-size: 12px;
  }
  .redt {
    color: var(--danger);
  }
</style>
