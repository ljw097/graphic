<script lang="ts">
  // 참가자 목록 → 오른쪽 상세 패널(탭 6개) + 고정 '조치' 패널.
  // 스태프 휴대폰: 닉네임 검색 → 결과 누르기 → [PIN 초기화] → 새 PIN 입력 → 큰 글씨로 30초 표시
  import { adm, admin, poll, run, ask, allowed, go, onEnter } from './store.svelte';
  import { gold, won, clock, ago } from '$lib/format';
  import { ALERT_TYPES } from '$lib/admin';

  let q = $state('');
  let kind = $state('human');
  let status = $state('');
  let alertsOnly = $state(false);
  let sort = $state('total');
  let list = $state<any[]>([]);
  let count = $state(0);
  let sel = $state<number | null>(adm.focusAccount);
  let det = $state<any>(null);
  let tab = $state<'assets' | 'orders' | 'activity' | 'enhance' | 'items' | 'access'>('assets');
  let pinMode = $state(false);
  let newPin = $state('');
  let shownPin = $state<{ pin: string; nick: string; left: number } | null>(null);
  let renameMode = $state(false);
  let newNick = $state('');

  async function loadList() {
    const p = new URLSearchParams({ q, kind, status, sort, ...(alertsOnly ? { alerts: '1' } : {}) });
    const r = await admin(`/accounts?${p}`);
    list = r.items;
    count = r.count;
  }
  async function loadDet() {
    if (sel === null) return;
    det = await admin(`/accounts/${sel}`);
  }
  $effect(() => {
    void [q, kind, status, alertsOnly, sort];
    const t = setTimeout(() => loadList().catch(() => {}), 200);
    return () => clearTimeout(t);
  });
  $effect(() => {
    const id = sel;
    if (id === null) {
      det = null;
      return;
    }
    return poll(loadDet, 5000);
  });
  function open(id: number) {
    sel = id;
    tab = 'assets';
    pinMode = false;
    renameMode = false;
  }

  async function suspend(minutes: number) {
    const r = await ask({
      title: minutes ? `${det.nickname} 님 ${minutes}분 임시 정지` : `${det.nickname} 님 정지`,
      effect: '참가자 화면 전체에 정지 안내와 사유가 뜨고, 주문이 모두 취소돼요',
      reason: true,
      reasonMax: 40,
      danger: true,
      confirmText: '정지하기',
    });
    if (!r.ok) return;
    const out: any = await run('정지', () => admin(`/accounts/${det.id}/suspend`, { method: 'POST', body: { minutes, reason: r.reason } }));
    if (out) {
      adm.toasts = [...adm.toasts, { id: Date.now(), text: out.liveConnections ? `접속 중인 화면 ${out.liveConnections}개에 정지 안내를 보냈어요` : '지금 접속 중이 아니에요. 다음에 들어올 때 정지 화면이 떠요', tone: 'ok' }];
      loadDet();
      loadList();
    }
  }
  async function unsuspend() {
    const r = await ask({ title: `${det.nickname} 님 정지 해제`, effect: '참가자가 다시 입장할 수 있어요', reason: 'optional' });
    if (!r.ok) return;
    await run('정지 해제', () => admin(`/accounts/${det.id}/unsuspend`, { method: 'POST', body: { reason: r.reason } }));
    loadDet();
    loadList();
  }
  async function forceLogout() {
    const r = await ask({ title: `${det.nickname} 님 강제 로그아웃`, effect: '참가자 화면이 로그인 화면으로 돌아가요', reason: 'optional' });
    if (!r.ok) return;
    await run('강제 로그아웃', () => admin(`/accounts/${det.id}/logout`, { method: 'POST', body: { reason: r.reason } }));
  }
  let pinErr = $state('');
  async function resetPin() {
    pinErr = '';
    if (!/^\d{6}$/.test(newPin)) {
      pinErr = '6자리 숫자로 정해 주세요';
      return;
    }
    const pin = newPin;
    const nick = det.nickname;
    const ok = await run('PIN 초기화', () => admin(`/accounts/${det.id}/reset-pin`, { method: 'POST', body: { pin } }));
    if (!ok) return;
    pinMode = false;
    newPin = '';
    shownPin = { pin, nick, left: 30 };
    const t = setInterval(() => {
      if (!shownPin) return clearInterval(t);
      shownPin.left -= 1;
      if (shownPin.left <= 0) {
        shownPin = null;
        clearInterval(t);
      }
    }, 1000);
  }
  async function rename() {
    const r = await ask({ title: `닉네임을 '${newNick}'(으)로 바꿀까요?`, effect: '순위표와 소식에 새 닉네임이 보여요', reason: 'optional' });
    if (!r.ok) return;
    const ok = await run('닉네임 변경', () => admin(`/accounts/${det.id}/rename`, { method: 'POST', body: { nickname: newNick, reason: r.reason } }));
    if (ok) {
      renameMode = false;
      loadDet();
      loadList();
    }
  }
  // 테스트 계정 (책임자)
  let tf = $state({ gold: true, sure: true, power: true, items: true });
  $effect(() => {
    if (det?.test) tf = { gold: det.test.gold, sure: det.test.sure, power: det.test.power, items: det.test.items };
  });
  const TF_NAMES: [keyof typeof tf, string][] = [
    ['gold', '무한 골드'],
    ['sure', '강화 확률 100%'],
    ['power', '전력 무제한'],
    ['items', '그리스·쿨러 자동 채움'],
  ];
  async function setTest(on: boolean) {
    const names = TF_NAMES.filter(([k]) => tf[k]).map(([, n]) => n).join(', ');
    const r = await ask(
      on
        ? {
            title: `${det.nickname} 님을 테스트 계정으로${det.test ? ' (기능 바꾸기)' : ''}`,
            effect: `${names} · 순위·송출 화면·통화량에서 빠지고, 화면 위에 '테스트' 표시가 붙어요. 거래는 실제 시장에서 그대로 체결돼요`,
            reason: 'optional',
            danger: true,
            phrase: det.test ? undefined : '테스트 계정',
            confirmText: '켜기',
          }
        : { title: `${det.nickname} 님 테스트 계정 끄기`, effect: '확률·전력은 정상으로 돌아오고 순위에 다시 들어가요. 이미 채운 골드·아이템은 그대로 남아요', reason: 'optional' },
    );
    if (!r.ok) return;
    await run(on ? '테스트 계정 켜기' : '테스트 계정 끄기', () => admin(`/accounts/${det.id}/test`, { method: 'POST', body: on ? { on: true, ...tf, reason: r.reason } : { on: false, reason: r.reason } }));
    loadDet();
    loadList();
  }
  const TABS: [typeof tab, string][] = [
    ['assets', '자산'],
    ['orders', '주문'],
    ['activity', '활동'],
    ['enhance', '강화 기록'],
    ['items', '아이템'],
    ['access', '접속'],
  ];
  const statusName = (s: string) => (s === 'suspended' ? '정지' : s === 'active' ? '정상' : s);
</script>

<header class="head">
  <h1>참가자</h1>
  <span class="sub">{won(count)}명</span>
</header>

<div class="wrap" class:has={sel !== null}>
  <section class="listcol">
    <div class="filters">
      <input class="inp grow" type="search" placeholder="닉네임 또는 번호" bind:value={q} aria-label="참가자 검색" />
      <select class="inp" bind:value={kind} aria-label="종류"><option value="human">사람</option><option value="agent">AI</option><option value="all">전체</option></select>
      <select class="inp" bind:value={status} aria-label="상태"><option value="">모든 상태</option><option value="active">정상</option><option value="suspended">정지</option></select>
      <select class="inp" bind:value={sort} aria-label="정렬"><option value="total">총자산순</option><option value="status">상태순</option><option value="created">가입순</option><option value="seen">최근 접속순</option></select>
      <label class="chk"><input type="checkbox" bind:checked={alertsOnly} /> 경보 있음</label>
    </div>
    <div class="tblwrap">
      <table class="tbl">
        <thead><tr><th>닉네임</th><th>번호</th><th class="r">총자산</th><th class="r">순위</th><th class="r">최고</th><th>상태</th><th>마지막 접속</th></tr></thead>
        <tbody>
          {#each list as a (a.id)}
            <tr class:on={a.id === sel} tabindex="0" aria-selected={a.id === sel} onclick={() => open(a.id)} onkeydown={onEnter(() => open(a.id))}>
              <td>{a.alert ? '⚠ ' : ''}{a.nickname}{a.kind === 'agent' ? ' · AI' : ''}{#if a.test} <span class="badge test">테스트</span>{/if}</td>
              <td class="num">{a.id}</td>
              <td class="r num">{won(a.total)}</td>
              <td class="r num">{a.rank ?? '–'}</td>
              <td class="r num">+{a.topLevel}</td>
              <td><span class="badge" class:bad={a.status === 'suspended'}>{statusName(a.status)}</span></td>
              <td class="sub">{ago(Date.now() - a.lastSeen)}</td>
            </tr>
          {:else}
            <tr><td colspan="7" class="sub emptyrow">{q || status || alertsOnly ? '조건에 맞는 참가자가 없어요' : '아직 참가자가 없어요'}</td></tr>
          {/each}
        </tbody>
      </table>
    </div>
  </section>

  {#if sel !== null}
    <section class="detail">
      {#if det}
        <div class="dhead">
          <button class="btn back" onclick={() => (sel = null)} aria-label="목록으로">‹</button>
          <div>
            <h2>{det.nickname} <span class="sub">#{det.id}</span> <span class="badge" class:bad={det.status === 'suspended'}>{statusName(det.status)}</span>{#if det.test} <span class="badge test">테스트</span>{/if}</h2>
            <div class="sub">총자산 {gold(det.total)} · 순위 {det.rank ?? '–'} · 접속 화면 {det.live}개</div>
            {#if det.status === 'suspended'}<div class="sub">정지 사유: {det.suspendReason} · {det.suspendedBy}{det.suspendUntil ? ` · ${clock(det.suspendUntil)}까지` : ''}</div>{/if}
          </div>
        </div>
        <div class="dbody">
          <div class="dmain">
            <div class="seg">
              {#each TABS as [id, name]}<button class:on={tab === id} onclick={() => (tab = id)}>{name}</button>{/each}
            </div>
            {#if tab === 'assets'}
              <table class="tbl">
                <tbody>
                  <tr><td>골드</td><td class="r num">{gold(det.gold)} <span class="sub">(주문에 묶임 {won(det.goldRes)})</span></td></tr>
                  {#each det.cards as q, l}{#if q || det.cardsRes[l]}<tr><td>+{l} 카드</td><td class="r num">{q}장 {det.cardsRes[l] ? `(묶임 ${det.cardsRes[l]})` : ''}</td></tr>{/if}{/each}
                </tbody>
              </table>
            {:else if tab === 'orders'}
              <table class="tbl">
                <thead><tr><th>번호</th><th>종목</th><th>방향</th><th class="r">가격</th><th class="r">수량</th><th>상태</th><th>시각</th></tr></thead>
                <tbody>
                  {#each [...det.openOrders, ...det.orders] as o (o.id + o.status)}
                    <tr><td class="num">{o.id}</td><td>+{o.level}</td><td class={o.side === 'buy' ? 'up' : 'down'}>{o.side === 'buy' ? '매수' : '매도'}</td><td class="r num">{won(o.price)}</td><td class="r num">{o.filled}/{o.qty}</td><td>{o.status}</td><td class="sub">{clock(o.createdAt)}</td></tr>
                  {:else}<tr><td colspan="7" class="sub">없음</td></tr>{/each}
                </tbody>
              </table>
            {:else if tab === 'activity'}
              <ul class="plain">
                {#each det.activity ?? [] as a}<li><span class="sub">{clock(a.at)}</span> {a.text}</li>{:else}<li class="sub">없음</li>{/each}
              </ul>
              <h3>제재 기록</h3>
              <ul class="plain">{#each det.sanctions as s}<li><span class="sub">{clock(s.at)}</span> {s.action} · {s.reason || '사유 없음'} · {s.by}</li>{:else}<li class="sub">없음</li>{/each}</ul>
              {#if det.alerts.length}<h3>관련 경보</h3><ul class="plain">{#each det.alerts as al}<li>{ALERT_TYPES[al.type] ?? al.type} · {clock(al.at)} · {al.status}</li>{/each}</ul>{/if}
            {:else if tab === 'enhance'}
              <table class="tbl">
                <thead><tr><th>번호</th><th>강화</th><th>결과</th><th>아이템</th><th class="r">확률</th><th>시각</th></tr></thead>
                <tbody>
                  {#each det.enhanceLogs as l (l.rollId)}
                    <tr><td class="num">{l.rollId}</td><td>+{l.from}</td><td>{l.result === 'success' ? `성공 +${l.to}` : l.result === 'cooled' ? `쿨러 +${l.to}` : '타버림'}</td><td>{l.items?.thermal ? `그리스 ${l.items.thermal}` : ''}{l.items?.cooler ? ' 쿨러' : ''}{l.scrap ? ` · 조각 +${l.scrap}` : ''}</td><td class="r num">{l.pApplied ? Math.round(l.pApplied * 100) + '%' : ''}</td><td class="sub">{clock(l.at)}</td></tr>
                  {:else}<tr><td colspan="6" class="sub">없음</td></tr>{/each}
                </tbody>
              </table>
            {:else if tab === 'items'}
              <table class="tbl">
                <tbody>
                  <tr><td>서멀 그리스</td><td class="r num">{det.items?.thermal ?? 0}개 <span class="sub">(산 수 {det.itemBought?.thermal ?? 0})</span></td></tr>
                  <tr><td>쿨러</td><td class="r num">{det.items?.cooler ?? 0}개</td></tr>
                  <tr><td>부품 조각</td><td class="r num">{det.items?.scrap ?? 0}개</td></tr>
                  <tr><td>쿨러로 지킨 횟수</td><td class="r num">{det.stats?.cooled ?? 0}</td></tr>
                </tbody>
              </table>
            {:else}
              <table class="tbl">
                <tbody>
                  <tr><td>가입</td><td>{clock(det.createdAt)}</td></tr>
                  <tr><td>마지막 접속</td><td>{clock(det.lastSeen)}</td></tr>
                  <tr><td>지금 연결</td><td>{det.live}개</td></tr>
                  <tr><td>IP</td><td>{(det.ips ?? []).join(', ') || '–'}</td></tr>
                  <tr><td>기기</td><td>{(det.devices ?? []).join(', ') || '–'}</td></tr>
                  {#each det.sessions as s}<tr><td>세션</td><td class="sub">{clock(s.createdAt)} ~ {clock(s.expiresAt)}</td></tr>{/each}
                </tbody>
              </table>
            {/if}
          </div>

          <aside class="actions">
            <b>조치</b>
            <button class="btn big" onclick={() => { pinMode = !pinMode; newPin = ''; pinErr = ''; }}>PIN 초기화</button>
            {#if pinMode}
              <div class="pinbox">
                <input class="inp pin" inputmode="numeric" maxlength="6" placeholder="새 PIN 6자리" bind:value={newPin} onkeydown={(e) => e.key === 'Enter' && resetPin()} aria-label="새 PIN" />
                {#if pinErr}<small class="redt">{pinErr}</small>{/if}
                <button class="btn primary big" disabled={newPin.length !== 6} onclick={resetPin}>이 PIN으로 바꾸기</button>
              </div>
            {/if}
            {#if det.status !== 'suspended'}
              <button class="btn big" onclick={() => suspend(30)}>임시 정지 30분</button>
              {#if allowed('operator')}<button class="btn red big" onclick={() => suspend(0)}>정지</button>{/if}
            {:else if allowed('operator')}
              <button class="btn big" onclick={unsuspend}>정지 해제</button>
            {/if}
            <button class="btn big" onclick={() => { renameMode = !renameMode; newNick = det.nickname; }}>닉네임 변경</button>
            {#if renameMode}
              <div class="pinbox"><input class="inp" bind:value={newNick} aria-label="새 닉네임" /><button class="btn primary" disabled={!newNick.trim() || newNick === det.nickname} onclick={rename}>바꾸기</button></div>
            {/if}
            {#if allowed('operator')}<button class="btn big" onclick={forceLogout}>강제 로그아웃</button>{/if}
            {#if allowed('chief')}<button class="btn big" onclick={() => go('adjust', { account: det.id })}>보정 요청</button>{/if}
            {#if allowed('chief')}
              <div class="testbox">
                <b>테스트 계정</b>
                {#if det.test}<small class="sub">켬 · {det.test.by} · {clock(det.test.at)}</small>{/if}
                {#each TF_NAMES as [k, name]}
                  <label class="chk"><input type="checkbox" bind:checked={tf[k]} /> {name}</label>
                {/each}
                <button class="btn" disabled={!tf.gold && !tf.sure && !tf.power && !tf.items} onclick={() => setTest(true)}>{det.test ? '기능 바꾸기' : '테스트 계정 켜기'}</button>
                {#if det.test}<button class="btn" onclick={() => setTest(false)}>끄기</button>{/if}
              </div>
            {/if}
          </aside>
        </div>
      {:else}
        <div class="sub">불러오는 중…</div>
      {/if}
    </section>
  {/if}
</div>

{#if shownPin}
  <div class="pinshow" role="dialog" aria-label="새 PIN">
    <div class="sub">{shownPin.nick} 님의 새 PIN · 참가자에게 보여 주세요</div>
    <div class="bigpin">{shownPin.pin}</div>
    <div class="sub">{shownPin.left}초 뒤 사라져요</div>
    <button class="btn" onclick={() => (shownPin = null)}>닫기</button>
  </div>
{/if}

<style>
  .wrap {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
  .wrap.has {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr);
  }
  @media (max-width: 1100px) {
    .wrap.has {
      grid-template-columns: minmax(0, 1fr);
    }
    .wrap.has .listcol {
      display: none;
    }
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
  }
  @media (max-width: 600px) {
    .filters .grow {
      flex: 1 1 100%;
      min-width: 0;
      box-sizing: border-box;
    }
  }
  .grow {
    flex: 1;
    min-width: 160px;
  }
  .chk {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 13px;
  }
  .tblwrap {
    max-height: calc(100vh - 200px);
    overflow: auto;
  }
  .emptyrow {
    text-align: center;
    padding: 28px 10px !important;
  }
  tr.on td {
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }
  tbody tr {
    cursor: pointer;
  }
  .detail {
    min-width: 0;
  }
  .dhead {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    margin-bottom: 10px;
  }
  .dhead h2 {
    margin: 0;
    font-size: 18px;
  }
  .back {
    width: 36px;
  }
  .dbody {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 190px;
    gap: 12px;
  }
  @media (max-width: 767px) {
    .dbody {
      grid-template-columns: 1fr;
    }
    .actions {
      order: -1;
    }
  }
  .dmain {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    overflow-x: auto;
  }
  .actions {
    position: sticky;
    top: 116px;
    align-self: start;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px;
    border-radius: 10px;
    border: 1px solid var(--line);
    background: var(--surface);
  }
  .big {
    height: 44px;
  }
  .testbox {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 6px;
    padding: 10px;
    border-radius: 8px;
    border: 1px dashed #7048e8;
  }
  .pinbox {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .pin {
    font-size: 22px;
    letter-spacing: 0.3em;
    text-align: center;
  }
  .plain {
    list-style: none;
    padding: 0;
    margin: 0;
    font-size: 13px;
  }
  .plain li {
    padding: 4px 0;
    border-bottom: 1px solid var(--line);
  }
  h3 {
    font-size: 14px;
    margin: 12px 0 4px;
  }
  .pinshow {
    position: fixed;
    inset: 0;
    z-index: 210;
    background: var(--bg);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 16px;
  }
  .bigpin {
    font-size: min(22vw, 140px);
    font-weight: 800;
    letter-spacing: 0.08em;
    font-variant-numeric: tabular-nums;
  }
  .redt {
    color: var(--danger);
  }
</style>
