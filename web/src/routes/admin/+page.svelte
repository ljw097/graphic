<script lang="ts">
  // 운영자 화면: 현황 감시, 참가자 관리, 부정행위 경보, 시장·AI 손잡이, 공지·이벤트 시간, 감사 로그
  import { onMount } from 'svelte';
  import { admin, AdminError, getToken, setToken, ALERT_TYPES, RUMOR_KINDS, PHASE_NAMES } from '$lib/admin';
  import { gold, won, pct, hms, clock } from '$lib/format';

  type Tab = 'overview' | 'accounts' | 'alerts' | 'market' | 'event' | 'audit';
  const TABS: [Tab, string][] = [
    ['overview', '현황'],
    ['accounts', '참가자'],
    ['alerts', '경보'],
    ['market', '시장·AI'],
    ['event', '공지·이벤트'],
    ['audit', '감사 로그'],
  ];

  let token = $state('');
  let tokenInput = $state('');
  let authed = $state(false);
  let loginError = $state('');
  let tab = $state<Tab>('overview');
  let dash = $state<any>(null);
  let lastLoad = $state(0);
  let now = $state(Date.now());
  let msg = $state<{ text: string; tone: 'ok' | 'err' } | null>(null);
  let busy = $state(false);
  let msgTimer: ReturnType<typeof setTimeout>;

  function say(text: string, tone: 'ok' | 'err' = 'ok') {
    msg = { text, tone };
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => (msg = null), tone === 'err' ? 6000 : 3000);
  }

  /** 상태를 바꾸는 요청: 확인 문구가 있으면 먼저 묻고, 성공·실패를 띠로 알린다 */
  async function act(label: string, fn: () => Promise<unknown>, confirmText?: string) {
    if (confirmText && !confirm(confirmText)) return;
    busy = true;
    try {
      await fn();
      say(`${label} 완료`);
      await loadDash();
    } catch (e) {
      onError(e);
    } finally {
      busy = false;
    }
  }

  function onError(e: unknown) {
    if (e instanceof AdminError && (e.code === 'FORBIDDEN' || e.code === 'ADMIN_DISABLED')) {
      logout(e.message);
      return;
    }
    say(e instanceof Error ? e.message : '요청이 실패했어요', 'err');
  }

  async function login(t: string) {
    loginError = '';
    try {
      dash = await admin('/dashboard', { token: t });
      token = t;
      setToken(t);
      authed = true;
      lastLoad = Date.now();
    } catch (e) {
      loginError = e instanceof Error ? e.message : '로그인하지 못했어요';
    }
  }

  function logout(reason = '') {
    setToken('');
    token = '';
    authed = false;
    dash = null;
    loginError = reason;
  }

  async function loadDash() {
    if (!authed) return;
    try {
      dash = await admin('/dashboard');
      lastLoad = Date.now();
    } catch (e) {
      onError(e);
    }
  }

  onMount(() => {
    const saved = getToken();
    if (saved) login(saved);
    const t1 = setInterval(() => (now = Date.now()), 1000);
    const t2 = setInterval(() => {
      if (document.visibilityState === 'visible' && (tab === 'overview' || tab === 'market')) loadDash();
    }, 5000);
    return () => {
      clearInterval(t1);
      clearInterval(t2);
    };
  });

  const ev = $derived(dash?.event);
  const serverOffset = $derived(ev ? ev.now - lastLoad : 0);
  const timeText = $derived.by(() => {
    if (!ev) return '';
    const n = now + serverOffset;
    if (ev.phase === 'lobby' || ev.phase === 'presim') return `개장까지 ${hms(ev.t0 - n)}`;
    if (ev.phase === 'closed') return '종료';
    const left = ev.endsAt - n;
    return left > 0 ? `마감까지 ${hms(left)}` : '랜덤 엔드 대기 중';
  });

  // ───────── 참가자 ─────────
  let q = $state('');
  let accounts = $state<any[]>([]);
  let picked = $state<any>(null);
  let newPin = $state('');
  let newNick = $state('');

  async function search() {
    try {
      accounts = (await admin(`/accounts?q=${encodeURIComponent(q.trim())}`)).items;
    } catch (e) {
      onError(e);
    }
  }
  async function openAccount(id: number) {
    try {
      picked = await admin(`/accounts/${id}`);
      newPin = '';
      newNick = '';
      tab = 'accounts';
    } catch (e) {
      onError(e);
    }
  }
  async function refreshPicked() {
    newPin = '';
    newNick = '';
    if (picked) picked = await admin(`/accounts/${picked.id}`).catch(() => picked);
    if (accounts.length) await search();
  }

  // ───────── 경보 ─────────
  let alerts = $state<any[]>([]);
  let alertFilter = $state<'open' | 'all'>('open');
  async function loadAlerts() {
    try {
      alerts = (await admin('/surveillance/alerts')).items;
    } catch (e) {
      onError(e);
    }
  }
  const shownAlerts = $derived(alertFilter === 'open' ? alerts.filter((a) => a.status === 'open') : alerts);

  // ───────── 시장·AI ─────────
  let haltLevel = $state(0);
  // 변동성 완화(VI) 기준 입력칸: 서버 값으로 채우고, 저장하면 다시 서버 값으로 맞춘다
  let viForm = $state<{ move: number; window: number; dur: number } | null>(null);
  $effect(() => {
    const v = ev?.vi;
    if (v && !viForm) viForm = { move: Math.round(v.move * 1000) / 10, window: Math.round(v.windowMs / 1000), dur: Math.round(v.durationMs / 1000) };
  });
  const inR = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  const viMoveOk = $derived(!viForm || inR(viForm.move, 1, 50));
  const viWindowOk = $derived(!viForm || inR(viForm.window, 10, 1800));
  const viDurOk = $derived(!viForm || inR(viForm.dur, 10, 1800));
  const viFormOk = $derived(!!viForm && viMoveOk && viWindowOk && viDurOk);
  const viDirty = $derived(
    !!viForm && !!ev?.vi && (viForm.move !== Math.round(ev.vi.move * 1000) / 10 || viForm.window !== Math.round(ev.vi.windowMs / 1000) || viForm.dur !== Math.round(ev.vi.durationMs / 1000)),
  );
  function saveVi(body: Record<string, unknown>, label: string, confirmText?: string) {
    return act(label, () => admin('/market/vi', { method: 'POST', body }).then(() => (viForm = null)), confirmText);
  }
  let knobs = $state({ activity: 1, assembleRate: 0.8, spread: 0 });
  let knobsLoaded = false;
  $effect(() => {
    const k = dash?.agents?.knobs;
    if (k && !knobsLoaded) {
      knobs = { ...k };
      knobsLoaded = true;
    }
  });
  let stopArch = $state('');
  let stopLevel = $state(0);
  let rumorKind = $state('collectors');
  let rumorLevel = $state(7);

  // ───────── 공지·이벤트 ─────────
  let notice = $state('');
  let extendMin = $state(10);
  // 일정 바꾸기: datetime-local 값(이 기기의 시간대)과 ms 사이 변환
  const toLocalInput = (t: number) => {
    const d = new Date(t);
    const p2 = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
  };
  let openInput = $state('');
  let endInput = $state('');
  let keepLength = $state(true);
  // 서버 값이 바뀔 때마다 입력칸을 새 값으로 맞춘다
  let seenOpen = 0;
  let seenEnd = 0;
  $effect(() => {
    if (ev?.t0 && ev.t0 !== seenOpen) {
      seenOpen = ev.t0;
      openInput = toLocalInput(ev.t0);
    }
    if (ev?.endsAt && ev.endsAt !== seenEnd) {
      seenEnd = ev.endsAt;
      endInput = toLocalInput(ev.endsAt);
    }
  });
  const fmtWhen = (t: number) => new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  function schedule(body: Record<string, unknown>, label: string, confirmText: string) {
    return act(label, () => admin('/event/schedule', { method: 'POST', body }), confirmText);
  }

  // ───────── 감사 로그 ─────────
  let audit = $state<any[]>([]);
  async function loadAudit() {
    try {
      audit = (await admin('/audit-logs')).items;
    } catch (e) {
      onError(e);
    }
  }

  $effect(() => {
    if (!authed) return;
    if (tab === 'alerts') loadAlerts();
    if (tab === 'audit') loadAudit();
    if (tab === 'accounts' && !accounts.length) search();
  });

  const LEVELS = Array.from({ length: 21 }, (_, i) => i);
  const fmtJson = (x: unknown) => JSON.stringify(x, null, 2);
  const nonzero = (arr: number[] | undefined) => (arr ?? []).map((q, l) => [l, q]).filter(([, q]) => q > 0);
</script>

<svelte:head><title>운영자 화면 · 카드 거래소</title></svelte:head>

{#if !authed}
  <div class="login">
    <form
      class="box"
      onsubmit={(e) => {
        e.preventDefault();
        login(tokenInput.trim());
      }}
    >
      <h1>운영자 화면</h1>
      <p class="sub">서버의 <code>ADMIN_TOKEN</code> 값을 입력하세요. 이 탭을 닫으면 지워져요.</p>
      <input type="password" bind:value={tokenInput} placeholder="관리자 토큰" autocomplete="off" aria-label="관리자 토큰" />
      {#if loginError}<p class="err">{loginError}</p>{/if}
      <button class="primary" type="submit" disabled={!tokenInput.trim()}>들어가기</button>
    </form>
  </div>
{:else}
  <div class="adm">
    <header class="head">
      <div class="title">
        <h1 class="ttl">운영자 화면</h1>
        {#if ev}
          <span class="badge {ev.phase}">{PHASE_NAMES[ev.phase] ?? ev.phase}</span>
          <span class="num">{timeText}</span>
          {#if ev.halted}<span class="badge warn">전체 점검 중</span>{/if}
          {#if ev.haltedLevels?.length}<span class="badge warn">점검 중: {ev.haltedLevels.map((l: number) => '+' + l).join(', ')}</span>{/if}
          {#if ev.dealerPaused}<span class="badge warn">매입상 중지</span>{/if}
        {/if}
      </div>
      <div class="right">
        <span class="sub small">갱신 {lastLoad ? clock(lastLoad) : '–'}</span>
        <button onclick={loadDash}>새로고침</button>
        <button onclick={() => logout()}>나가기</button>
      </div>
    </header>

    <nav class="tabs">
      {#each TABS as [k, name]}
        <button class:on={tab === k} aria-pressed={tab === k} onclick={() => (tab = k)}>
          {name}{#if k === 'alerts' && dash?.alerts}<span class="count">{dash.alerts}</span>{/if}
        </button>
      {/each}
    </nav>

    {#if msg}<div class="msg {msg.tone}" role="status">{msg.text}</div>{/if}

    <main>
      {#if tab === 'overview' && dash}
        {#if dash.integrity?.length}
          <section class="card danger">
            <h2>정합성 오류 {dash.integrity.length}건</h2>
            <p class="sub">장부 합계나 묶인 자산이 주문과 맞지 않아요. 원인을 찾기 전까지 해당 종목 거래를 멈추는 것을 고려하세요.</p>
            <pre>{dash.integrity.join('\n')}</pre>
          </section>
        {/if}
        <section class="kpis">
          <div class="kpi"><span>참가자 / 접속 중</span><b class="num">{dash.players} / {dash.online}</b></div>
          <div class="kpi"><span>총 골드 통화량</span><b class="num">{gold(dash.moneySupply)}</b></div>
          <div class="kpi"><span>거래 수수료 누적(소멸)</span><b class="num">{gold(dash.fees)}</b></div>
          <div class="kpi"><span>AI 거래 비중 (최근 1시간)</span><b class="num">{pct(dash.aiShare)}</b></div>
          <div class="kpi"><span>GPU 지수</span><b class="num">{won(dash.index)}</b></div>
          <div class="kpi" class:alert={dash.alerts > 0}><span>처리 안 한 경보</span><b class="num">{dash.alerts}</b></div>
          <div class="kpi"><span>AI 활동 / 교체</span><b class="num">{dash.agents.agents} / {dash.agents.replacements}</b></div>
          <div class="kpi"><span>AI 예비 자금</span><b class="num">{gold(dash.agents.pool)}</b></div>
          <div class="kpi"><span>시장 심리</span><b class="num">{dash.agents.sentiment.toFixed(2)}</b></div>
          <div class="kpi"><span>정합성</span><b class="num" class:okc={!dash.integrity?.length}>{dash.integrity?.length ? '오류' : '정상'}</b></div>
        </section>

        {#if dash.rumors?.length}
          <section class="card">
            <h2>진행 중인 시장 소문</h2>
            {#each dash.rumors as r}<div class="row">{r.text} <span class="sub">· {clock(r.endsAt)}까지</span></div>{/each}
          </section>
        {/if}

        <section class="card">
          <h2>종목별 호가와 평가가</h2>
          <div class="scroll">
            <table>
              <thead>
                <tr><th>단계</th><th class="num">최고 매수가</th><th class="num">최저 매도가</th><th class="num">차이</th><th class="num">마지막 체결</th><th class="num">평가가</th><th class="num">유통량</th><th>상태</th></tr>
              </thead>
              <tbody>
                {#each dash.spreads as s}
                  <tr>
                    <td><b>+{s.level}</b></td>
                    <td class="num">{s.bid ? won(s.bid) : '–'}</td>
                    <td class="num">{s.ask ? won(s.ask) : '–'}</td>
                    <td class="num" class:warnc={s.spreadPct !== null && s.spreadPct > 0.05}>{s.spreadPct === null ? '–' : pct(s.spreadPct)}</td>
                    <td class="num">{s.last ? won(s.last) : '–'}</td>
                    <td class="num">{won(s.valuation)}</td>
                    <td class="num">{won(dash.supply?.[s.level])}</td>
                    <td>{ev?.halted || ev?.haltedLevels?.includes(s.level) ? '점검 중' : ''}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
          <p class="sub small">차이가 5%를 넘는 종목은 주황색이에요. 매수·매도 호가가 비어 있으면 거래하기 어려운 종목이에요.</p>
        </section>
      {/if}

      {#if tab === 'accounts'}
        <div class="split">
          <section class="card">
            <form
              class="inline"
              onsubmit={(e) => {
                e.preventDefault();
                search();
              }}
            >
              <input bind:value={q} placeholder="닉네임으로 찾기" aria-label="닉네임 검색" />
              <button type="submit">찾기</button>
            </form>
            <div class="scroll">
              <table>
                <thead><tr><th class="num">번호</th><th>닉네임</th><th>상태</th><th class="num">총자산</th><th class="num">골드</th></tr></thead>
                <tbody>
                  {#each accounts as a (a.id)}
                    <tr class="click" class:sel={picked?.id === a.id} tabindex="0" aria-selected={picked?.id === a.id} onclick={() => openAccount(a.id)} onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), openAccount(a.id))}>
                      <td class="num">{a.id}</td>
                      <td>{a.nickname}</td>
                      <td>{a.status === 'suspended' ? '정지' : '정상'}</td>
                      <td class="num">{won(a.total)}</td>
                      <td class="num">{won(a.gold)}</td>
                    </tr>
                  {:else}
                    <tr><td colspan="5" class="sub">참가자가 없어요</td></tr>
                  {/each}
                </tbody>
              </table>
            </div>
          </section>

          <section class="card">
            {#if !picked}
              <p class="sub">왼쪽에서 참가자를 고르세요.</p>
            {:else}
              <h2>{picked.nickname} <span class="sub">#{picked.id} · {picked.kind === 'agent' ? 'AI' : '사람'} · {picked.status === 'suspended' ? '정지됨' : '정상'}</span></h2>
              <div class="kv">
                <span>총자산</span><b class="num">{gold(picked.total)}</b>
                <span>골드 (가용 / 묶임)</span><b class="num">{gold(picked.gold)} / {gold(picked.goldRes)}</b>
                <span>조립 / 강화 성공·파괴</span><b class="num">{picked.stats.assembled} / {picked.stats.enhanceOk}·{picked.stats.enhanceBurn}</b>
                <span>거래 횟수 / 최고 단계</span><b class="num">{picked.stats.trades} / +{picked.stats.maxLevel}</b>
                <span>매입상 판매 / 정각 보너스</span><b class="num">{picked.dealerSold}장 / {picked.bonusCount}회</b>
                <span>PIN 실패 / 잠금</span><b class="num">{picked.pinFails}회 / {picked.lockUntil > Date.now() ? clock(picked.lockUntil) + '까지' : '없음'}</b>
                <span>마지막 접속</span><b class="num">{picked.lastSeen ? clock(picked.lastSeen) : '–'}</b>
              </div>
              <h3>보유 카드</h3>
              <div class="chips">
                {#each nonzero(picked.cards) as [l, n]}<span class="chip">+{l} × {n}</span>{/each}
                {#each nonzero(picked.cardsRes) as [l, n]}<span class="chip res">+{l} × {n} 묶임</span>{/each}
                {#if !nonzero(picked.cards).length && !nonzero(picked.cardsRes).length}<span class="sub">없음</span>{/if}
              </div>
              <h3>미체결 주문 {picked.openOrders.length}건</h3>
              {#each picked.openOrders as o}
                <div class="row small num">+{o.level} {o.side === 'buy' ? '매수' : '매도'} {won(o.price)} G × {o.qty - o.filled} · {clock(o.createdAt)}</div>
              {/each}

              <h3>조치</h3>
              <div class="actions">
                {#if picked.status === 'suspended'}
                  <button disabled={busy} onclick={() => act('정지 해제', () => admin(`/accounts/${picked.id}/unsuspend`, { method: 'POST' }).then(refreshPicked), `${picked.nickname} 님의 정지를 풀까요?`)}>정지 해제</button>
                {:else}
                  <button
                    class="danger"
                    disabled={busy}
                    onclick={() =>
                      act(
                        '계정 정지',
                        () => admin(`/accounts/${picked.id}/suspend`, { method: 'POST' }).then(refreshPicked),
                        `${picked.nickname} 님을 정지할까요?\n미체결 주문이 모두 취소되고, 접속이 끊기고, 순위에서 빠져요.`,
                      )}>계정 정지</button
                  >
                {/if}
              </div>
              <form
                class="inline"
                onsubmit={(e) => {
                  e.preventDefault();
                  act('PIN 초기화', () => admin(`/accounts/${picked.id}/reset-pin`, { method: 'POST', body: { pin: newPin } }).then(refreshPicked), `현장에서 본인을 확인했나요?\n${picked.nickname} 님의 PIN을 새 값으로 바꿔요.`);
                }}
              >
                <input bind:value={newPin} inputmode="numeric" maxlength="6" placeholder="새 PIN 6자리" aria-label="새 PIN" />
                <button type="submit" disabled={busy || !/^\d{6}$/.test(newPin)}>PIN 초기화</button>
              </form>
              <form
                class="inline"
                onsubmit={(e) => {
                  e.preventDefault();
                  act('닉네임 변경', () => admin(`/accounts/${picked.id}/rename`, { method: 'POST', body: { nickname: newNick.trim() } }).then(refreshPicked), `닉네임을 '${newNick.trim()}'(으)로 바꿀까요?`);
                }}
              >
                <input bind:value={newNick} maxlength="12" placeholder="새 닉네임 (부적절한 닉네임 변경)" aria-label="새 닉네임" />
                <button type="submit" disabled={busy || newNick.trim().length < 2}>닉네임 변경</button>
              </form>
            {/if}
          </section>
        </div>
      {/if}

      {#if tab === 'alerts'}
        <section class="card">
          <div class="between">
            <h2>부정행위·이상 경보</h2>
            <div class="seg">
              <button class:on={alertFilter === 'open'} onclick={() => (alertFilter = 'open')}>처리 안 한 것</button>
              <button class:on={alertFilter === 'all'} onclick={() => (alertFilter = 'all')}>전체</button>
              <button onclick={loadAlerts}>새로고침</button>
            </div>
          </div>
          {#each shownAlerts as a (a.id)}
            <div class="alertrow" class:closed={a.status !== 'open'}>
              <div class="between">
                <div>
                  <b>{ALERT_TYPES[a.type] ?? a.type}</b>
                  <span class="sub">#{a.id} · {clock(a.at)} · {a.status === 'open' ? '처리 안 함' : '처리됨'}</span>
                </div>
                {#if a.status === 'open'}
                  <button disabled={busy} onclick={() => act('경보 처리', () => admin(`/surveillance/alerts/${a.id}`, { method: 'PATCH', body: { status: 'closed' } }).then(loadAlerts))}>처리 완료</button>
                {/if}
              </div>
              {#if a.accounts?.length}
                <div class="chips">
                  {#each a.accounts as id}<button class="chip link" onclick={() => openAccount(id)}>계정 #{id} 보기</button>{/each}
                </div>
              {/if}
              <details><summary class="sub">근거 자료</summary><pre>{fmtJson(a.evidence)}</pre></details>
            </div>
          {:else}
            <p class="sub">경보가 없어요.</p>
          {/each}
        </section>
      {/if}

      {#if tab === 'market' && dash}
        <div class="grid2">
          <section class="card">
            <h2>시장 점검</h2>
            <p class="sub small">점검 중에는 시장가 주문이 막히고, 지정가 주문은 받아 두었다가 재개할 때 한 가격에 체결돼요. 전체 점검이 10분을 넘으면 재개할 때 멈춘 시간만큼 종료가 늦춰져요(최대 30분).</p>
            <div class="actions">
              {#if ev?.halted}
                <button class="primary" disabled={busy} onclick={() => act('전체 재개', () => admin('/market/resume', { method: 'POST', body: { level: 'all' } }), '모든 종목 거래를 재개할까요?')}>전체 재개</button>
              {:else}
                <button class="danger" disabled={busy} onclick={() => act('전체 점검', () => admin('/market/halt', { method: 'POST', body: { level: 'all' } }), '모든 종목 거래를 멈출까요?\n참가자 화면에 \'시장 점검 중\' 띠가 떠요.')}>전체 점검</button>
              {/if}
            </div>
            <div class="inline">
              <select bind:value={haltLevel} aria-label="점검할 단계">
                {#each LEVELS as l}<option value={l}>+{l} 카드</option>{/each}
              </select>
              {#if ev?.haltedLevels?.includes(haltLevel)}
                <button disabled={busy} onclick={() => act(`+${haltLevel} 재개`, () => admin('/market/resume', { method: 'POST', body: { level: haltLevel } }))}>이 종목 재개</button>
              {:else}
                <button class="danger" disabled={busy} onclick={() => act(`+${haltLevel} 점검`, () => admin('/market/halt', { method: 'POST', body: { level: haltLevel } }), `+${haltLevel} 카드 거래를 멈출까요?`)}>이 종목 점검</button>
              {/if}
            </div>
          </section>

          <section class="card">
            <div class="between">
              <h2>급등락 일시정지 (VI)</h2>
              {#if ev?.vi}<span class="badge {ev.vi.on ? 'open' : 'closed'}">{ev.vi.on ? '켜짐' : '꺼짐'}</span>{/if}
            </div>
            <p class="sub small">
              정해 둔 시간 안에 가격이 기준보다 크게 움직이면 그 종목을 잠깐 단일가 매매로 멈춰요(참가자 화면의 '잠깐 쉬는 중'). 끄면 지금 걸려 있는 일시정지도 바로 풀리고, 쌓인 주문이 한 가격에 체결돼요.
            </p>
            {#if ev?.vi}
              <div class="actions">
                {#if ev.vi.on}
                  <button class="danger" disabled={busy} onclick={() => saveVi({ on: false }, 'VI 끄기', '급등락 일시정지를 끌까요?\n지금 멈춰 있는 종목도 바로 풀리고, 참가자에게 전체 공지가 나가요.')}>끄기</button>
                {:else}
                  <button class="primary" disabled={busy} onclick={() => saveVi({ on: true }, 'VI 켜기', '급등락 일시정지를 다시 켤까요?\n참가자에게 전체 공지가 나가요.')}>켜기</button>
                {/if}
              </div>
            {/if}
            {#if viForm}
              <h3>기준</h3>
              <p class="sub small">감시 시간 안에 움직임 기준보다 크게 오르거나 내리면, 정지 시간 동안 멈춰요.</p>
              <div class="vi-fields">
                <label class="vi-f">
                  <span>움직임 기준</span>
                  <span class="vi-in"><input type="number" min="1" max="50" step="0.5" bind:value={viForm.move} aria-invalid={!viMoveOk} aria-describedby="vi-err" /><span class="sub">%</span></span>
                  <span class="sub small">1~50</span>
                </label>
                <label class="vi-f">
                  <span>감시 시간</span>
                  <span class="vi-in"><input type="number" min="10" max="1800" step="10" bind:value={viForm.window} aria-invalid={!viWindowOk} aria-describedby="vi-err" /><span class="sub">초</span></span>
                  <span class="sub small">10~1800</span>
                </label>
                <label class="vi-f">
                  <span>정지 시간</span>
                  <span class="vi-in"><input type="number" min="10" max="1800" step="10" bind:value={viForm.dur} aria-invalid={!viDurOk} aria-describedby="vi-err" /><span class="sub">초</span></span>
                  <span class="sub small">10~1800</span>
                </label>
              </div>
              <div class="inline">
                <button
                  class="primary"
                  disabled={busy || !viFormOk || !viDirty}
                  onclick={() => viForm && saveVi({ movePct: Number(viForm.move), windowSec: Number(viForm.window), durationSec: Number(viForm.dur) }, 'VI 기준 저장', `VI 기준을 ${viForm.move}% · ${viForm.window}초 감시 · ${viForm.dur}초 정지로 바꿀까요?`)}>기준 저장</button
                >
                {#if viDirty}<button disabled={busy} onclick={() => (viForm = null)}>되돌리기</button>{/if}
                <span id="vi-err" class="err small" role="alert">{viForm && !viFormOk ? '범위를 벗어난 값이 있어요: 움직임 기준은 1~50%, 시간은 10~1800초' : ''}</span>
              </div>
              <p class="sub small">기본값: 10% · 120초 감시 · 120초 정지. 서버를 다시 켜도 여기서 바꾼 값이 남아요. 처음 값은 .env의 VI_ENABLED, VI_MOVE_PCT, VI_WINDOW_SEC, VI_DURATION_SEC로 정해요.</p>
            {/if}
          </section>

          <section class="card">
            <h2>중고 매입상</h2>
            <p class="sub small">통화량이 1시간에 20% 넘게 늘 때만 멈추세요. 멈추면 전체 공지가 나가요.</p>
            <div class="actions">
              {#if ev?.dealerPaused}
                <button class="primary" disabled={busy} onclick={() => act('매입상 재개', () => admin('/dealer/resume', { method: 'POST' }))}>매입상 재개</button>
              {:else}
                <button class="danger" disabled={busy} onclick={() => act('매입상 중지', () => admin('/dealer/pause', { method: 'POST' }), '중고 매입상을 멈출까요?')}>매입상 중지</button>
              {/if}
            </div>
          </section>

          <section class="card">
            <h2>AI 조절값</h2>
            <label class="knob">전체 활동 배수 <b class="num">{knobs.activity.toFixed(2)}</b><input type="range" min="0.5" max="1.5" step="0.05" bind:value={knobs.activity} /></label>
            <label class="knob">조립 참여율 <b class="num">{knobs.assembleRate.toFixed(2)}</b><input type="range" min="0.3" max="1" step="0.05" bind:value={knobs.assembleRate} /></label>
            <label class="knob">시장조성자 호가 간격 <b class="num">{knobs.spread > 0 ? '+' : ''}{knobs.spread}호가</b><input type="range" min="-1" max="1" step="1" bind:value={knobs.spread} /></label>
            <div class="actions">
              <button
                class="primary"
                disabled={busy}
                onclick={() =>
                  act('AI 조절값 적용', async () => {
                    knobs = await admin('/agents/params', { method: 'PATCH', body: { activity: Number(knobs.activity), assembleRate: Number(knobs.assembleRate), spread: Number(knobs.spread) } });
                  })}>적용</button
              >
              <span class="sub small">지금 값: 활동 {dash.agents.knobs.activity} · 조립 {dash.agents.knobs.assembleRate} · 간격 {dash.agents.knobs.spread}</span>
            </div>
          </section>

          <section class="card">
            <h2>AI 비상 정지</h2>
            {#if dash.agents.stopped.all || dash.agents.stopped.arch.length || dash.agents.stopped.levels.length}
              <p class="warnc">
                정지 중: {dash.agents.stopped.all ? 'AI 전체' : ''}
                {dash.agents.stopped.arch.map((a: string) => dash.agents.byArch.find((x: any) => x.arch === a)?.name ?? a).join(', ')}
                {dash.agents.stopped.levels.map((l: number) => `+${l} 종목`).join(', ')}
              </p>
            {:else}
              <p class="sub small">모든 AI가 움직이고 있어요.</p>
            {/if}
            <div class="inline">
              <select bind:value={stopArch} aria-label="정지할 성향">
                <option value="">성향 고르기</option>
                {#each dash.agents.byArch as a}<option value={a.arch}>{a.name}</option>{/each}
              </select>
              <button class="danger" disabled={busy || !stopArch} onclick={() => act('성향 정지', () => admin('/agents/stop', { method: 'POST', body: { archetype: stopArch } }), '이 성향의 AI를 멈추고 미체결 주문을 모두 취소할까요?')}>이 성향 정지</button>
            </div>
            <div class="inline">
              <select bind:value={stopLevel} aria-label="AI를 멈출 종목">
                {#each LEVELS as l}<option value={l}>+{l} 카드</option>{/each}
              </select>
              <button class="danger" disabled={busy} onclick={() => act('종목 AI 정지', () => admin('/agents/stop', { method: 'POST', body: { level: stopLevel } }), `+${stopLevel} 종목에서 AI를 모두 멈출까요?\n참가자에게 '시장 점검 중' 띠가 떠요.`)}>이 종목 AI 정지</button>
            </div>
            <div class="actions">
              <button class="danger" disabled={busy} onclick={() => act('AI 전체 정지', () => admin('/agents/stop', { method: 'POST', body: {} }), 'AI 전체를 멈추고 모든 AI 주문을 취소할까요?\n시장 유동성이 거의 사라져요.')}>AI 전체 정지</button>
              <button class="primary" disabled={busy} onclick={() => act('AI 재개', () => admin('/agents/start', { method: 'POST' }), '멈춘 AI를 모두 다시 켤까요?')}>모두 재개</button>
            </div>
          </section>

          <section class="card">
            <h2>시장 소문</h2>
            <p class="sub small">소문은 사람과 AI에게 동시에 알려지고, AI의 심리·관심만 바꿔요. 확률·비용은 바뀌지 않아요.</p>
            <div class="inline">
              <select bind:value={rumorKind} aria-label="소문 종류">
                {#each RUMOR_KINDS as [k, text]}<option value={k}>{text}</option>{/each}
              </select>
              {#if rumorKind === 'whale'}
                <select bind:value={rumorLevel} aria-label="소문 대상 단계">
                  {#each LEVELS.slice(0, 15) as l}<option value={l}>+{l}</option>{/each}
                </select>
              {/if}
              <button disabled={busy} onclick={() => act('소문 발생', () => admin('/rumors', { method: 'POST', body: { kind: rumorKind, level: rumorKind === 'whale' ? rumorLevel : undefined } }), '이 소문을 지금 모든 참가자에게 알릴까요?')}>지금 발생</button>
            </div>
            {#each dash.rumors ?? [] as r}
              <div class="between row">
                <span>{r.text} <span class="sub small">· {clock(r.endsAt)}까지</span></span>
                <button disabled={busy} onclick={() => act('소문 취소', () => admin(`/rumors/${r.id}`, { method: 'DELETE' }))}>취소</button>
              </div>
            {/each}
          </section>
        </div>

        <section class="card">
          <h2>AI 성향별 성과</h2>
          <div class="scroll">
            <table>
              <thead><tr><th>성향</th><th class="num">활동 중</th><th class="num">은퇴</th><th class="num">총자산</th><th class="num">시작 자본 대비</th></tr></thead>
              <tbody>
                {#each dash.agents.byArch as a}
                  <tr>
                    <td>{a.name}</td>
                    <td class="num">{a.count}</td>
                    <td class="num">{a.retired}</td>
                    <td class="num">{won(a.total)}</td>
                    <td class="num" class:upc={a.pnl > 0} class:downc={a.pnl < 0}>{pct(a.pnl)}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
          <p class="sub small">주문 제출 {won(dash.agents.submitted)}건 · 버려진 주문 {won(dash.agents.dropped)}건 · 대기 {won(dash.agents.queue)}건</p>
        </section>
      {/if}

      {#if tab === 'event' && dash}
        <div class="grid2">
          <section class="card">
            <h2>전체 공지</h2>
            <p class="sub small">모든 참가자 화면 위쪽 띠로 나가요. 80자까지.</p>
            <form
              class="stack"
              onsubmit={(e) => {
                e.preventDefault();
                act('공지 발송', () => admin('/broadcasts', { method: 'POST', body: { text: notice.trim() } }).then(() => (notice = '')), `이 공지를 모든 참가자에게 보낼까요?\n\n${notice.trim()}`);
              }}
            >
              <textarea bind:value={notice} maxlength="80" rows="2" placeholder="예: 5분 뒤 시장 점검이 있어요" aria-label="공지 내용"></textarea>
              <div class="between">
                <span class="sub small num">{notice.length}/80</span>
                <button class="primary" type="submit" disabled={busy || !notice.trim()}>보내기</button>
              </div>
            </form>
            <h3>최근 소식</h3>
            {#each dash.broadcasts ?? [] as b}
              <div class="row small"><span class="sub num">{clock(b.at)}</span> {b.text}</div>
            {:else}
              <p class="sub small">아직 없어요.</p>
            {/each}
          </section>

          <section class="card">
            <h2>이벤트 시간</h2>
            <div class="kv">
              <span>단계</span><b>{PHASE_NAMES[ev.phase] ?? ev.phase}</b>
              <span>개장(T0)</span><b class="num">{clock(ev.t0)}</b>
              <span>마감 경매 시작</span><b class="num">{clock(ev.closingAt)}</b>
              <span>취소 금지 시작</span><b class="num">{ev.cancelFreezeAt ? clock(ev.cancelFreezeAt) : '–'}</b>
              <span>명목 마감</span><b class="num">{clock(ev.endsAt)}</b>
              <span>실제 마감</span><b class="num">{ev.closedAt ? clock(ev.closedAt) : `명목 마감 뒤 0~${Math.round((ev.randomEndMaxMs ?? 30000) / 1000)}초 (비공개)`}</b>
              <span>서버 시드 해시</span><b class="mono">{ev.seedHash ? ev.seedHash.slice(0, 16) + '…' : '개장 때 공개'}</b>
            </div>
            {#if ev.phase === 'lobby' || ev.phase === 'presim'}
              <h3>개장 시각 바꾸기</h3>
              <div class="inline">
                <input type="datetime-local" bind:value={openInput} aria-label="새 개장 시각" />
                <button
                  disabled={busy || !openInput}
                  onclick={() => {
                    const t = new Date(openInput).getTime();
                    schedule({ openAt: t, keepLength }, '개장 시각 변경', `개장을 ${fmtWhen(t)}로 바꿀까요?${keepLength ? '\n마감도 같은 만큼 옮겨요.' : ''}\n참가자에게 전체 공지가 나가요.`);
                  }}>바꾸기</button
                >
                <button class="danger" disabled={busy} onclick={() => schedule({ openAt: Date.now(), keepLength }, '지금 개장', `지금 바로 개장할까요?${keepLength ? '\n마감도 같은 만큼 앞당겨요.' : ''}`)}>지금 개장</button>
              </div>
              <label class="check small"><input type="checkbox" bind:checked={keepLength} /> 이벤트 길이 유지 (마감도 같이 옮기기)</label>
            {/if}
            {#if ev.phase !== 'closing' && ev.phase !== 'closed'}
              <h3>마감 시각 바꾸기</h3>
              <div class="inline">
                {#each [-60, -30, 30, 60] as m}
                  <button
                    disabled={busy}
                    onclick={() => {
                      const t = ev.endsAt + m * 60_000;
                      schedule({ endsAt: t }, `마감 ${m > 0 ? '+' : ''}${m}분`, `마감을 ${Math.abs(m)}분 ${m > 0 ? '늦춰' : '당겨'} ${fmtWhen(t)}로 바꿀까요?\n참가자에게 전체 공지가 나가요.`);
                    }}>{m > 0 ? '+' : '−'}{Math.abs(m)}분</button
                  >
                {/each}
              </div>
              <div class="inline">
                <input type="datetime-local" bind:value={endInput} aria-label="새 마감 시각" />
                <button
                  disabled={busy || !endInput}
                  onclick={() => {
                    const t = new Date(endInput).getTime();
                    schedule({ endsAt: t }, '마감 시각 변경', `마감을 ${fmtWhen(t)}로 바꿀까요?\n마감 경매는 그 ${Math.round((ev.endsAt - ev.closingAt) / 60_000)}분 전에 시작돼요. 참가자에게 전체 공지가 나가요.`);
                  }}>바꾸기</button
                >
              </div>
              <p class="sub small">시각은 이 컴퓨터의 시간대 기준이에요. 마감 경매가 시작되면 더는 바꿀 수 없어요(아래 종료 연장만 가능). 정규 거래는 최소 10분이어야 해요.</p>
            {/if}
            <h3>종료 연장</h3>
            <p class="sub small">장애로 시장을 멈췄을 때만 쓰세요. 이벤트 전체에서 합계 30분까지만 늘릴 수 있어요.</p>
            <div class="inline">
              <input type="number" min="1" max="30" bind:value={extendMin} aria-label="연장할 분" />
              <span>분</span>
              <button
                class="danger"
                disabled={busy || !(extendMin >= 1 && extendMin <= 30) || ev.phase === 'closed'}
                onclick={() => act('종료 연장', () => admin('/event/phase', { method: 'POST', body: { extendMinutes: Number(extendMin) } }), `종료를 ${extendMin}분 늦출까요?\n전체 공지로 따로 알려 주세요.`)}>연장</button
              >
            </div>
          </section>
        </div>
      {/if}

      {#if tab === 'audit'}
        <section class="card">
          <div class="between"><h2>감사 로그</h2><button onclick={loadAudit}>새로고침</button></div>
          <p class="sub small">상태를 바꾼 관리자 동작이 해시 사슬로 남아요. 지금은 서버 메모리에만 있어서 재시작하면 지워져요.</p>
          <div class="scroll">
            <table>
              <thead><tr><th>시각</th><th>동작</th><th>대상</th><th>IP</th><th>해시</th></tr></thead>
              <tbody>
                {#each audit as a}
                  <tr>
                    <td class="mono small">{clock(a.at)}</td>
                    <td>{a.action}</td>
                    <td class="mono small">{a.target === undefined ? '' : JSON.stringify(a.target)}</td>
                    <td class="mono small">{a.ip}</td>
                    <td class="mono small">{a.hash.slice(0, 10)}…</td>
                  </tr>
                {:else}
                  <tr><td colspan="5" class="sub">기록이 없어요</td></tr>
                {/each}
              </tbody>
            </table>
          </div>
        </section>
      {/if}
    </main>
  </div>
{/if}

<style>
  .login {
    min-height: 100dvh;
    display: grid;
    place-items: center;
    padding: 20px;
  }
  .box {
    width: min(380px, 100%);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  h1 {
    font-size: 22px;
    margin: 0;
  }
  /* 로그인 뒤 머리글: 예전 굵은 글자 크기 그대로 */
  h1.ttl {
    font-size: inherit;
  }
  h2 {
    font-size: 17px;
    margin: 0 0 10px;
  }
  h3 {
    font-size: 14px;
    margin: 16px 0 6px;
    color: var(--text-sub);
  }
  .adm {
    max-width: 1280px;
    margin: 0 auto;
    padding: 0 20px 48px;
  }
  .head {
    position: sticky;
    top: 0;
    z-index: 5;
    background: var(--bg);
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    padding: 14px 0 10px;
    border-bottom: 1px solid var(--line);
  }
  .title,
  .right {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .tabs {
    display: flex;
    gap: 4px;
    overflow-x: auto;
    padding: 10px 0;
  }
  .tabs button {
    border: 0;
    background: none;
    padding: 8px 12px;
    border-radius: 10px;
    color: var(--text-sub);
    font-weight: 600;
    white-space: nowrap;
  }
  .tabs button.on {
    background: var(--accent);
    color: var(--accent-fg);
  }
  .count {
    margin-left: 6px;
    background: var(--danger);
    color: var(--on-color);
    border-radius: 999px;
    padding: 0 7px;
    font-size: 12px;
  }
  .msg {
    position: sticky;
    top: 64px;
    z-index: 6;
    padding: 10px 14px;
    border-radius: 12px;
    margin-bottom: 10px;
    font-weight: 600;
  }
  .msg.ok {
    background: var(--success);
    color: var(--on-color);
  }
  .msg.err {
    background: var(--danger);
    color: var(--on-color);
  }
  main {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .card {
    border: 1px solid var(--line);
    border-radius: var(--r-card);
    padding: 16px;
    min-width: 0;
  }
  .card.danger {
    border-color: var(--danger);
  }
  .kpis {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
    gap: 10px;
  }
  .kpi {
    border: 1px solid var(--line);
    border-radius: 14px;
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .kpi span {
    font-size: 13px;
    color: var(--text-sub);
  }
  .kpi b {
    font-size: 20px;
  }
  .kpi.alert {
    border-color: var(--danger);
  }
  .split {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr);
    gap: 12px;
    align-items: start;
  }
  .grid2 {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
    gap: 12px;
    align-items: start;
  }
  @media (max-width: 800px) {
    .split {
      grid-template-columns: 1fr;
    }
  }
  .scroll {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 14px;
  }
  th,
  td {
    text-align: left;
    padding: 7px 8px;
    border-bottom: 1px solid var(--line);
    white-space: nowrap;
  }
  th {
    color: var(--text-sub);
    font-weight: 600;
    font-size: 13px;
  }
  td.num,
  th.num {
    text-align: right;
  }
  tr.click {
    cursor: pointer;
  }
  tr.click:hover,
  tr.sel {
    background: var(--surface);
  }
  .num {
    font-variant-numeric: tabular-nums;
  }
  .mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .sub {
    color: var(--text-sub);
  }
  .small {
    font-size: 13px;
  }
  .warnc {
    color: var(--warn-ink);
  }
  .okc {
    color: var(--success);
  }
  .upc {
    color: var(--up);
  }
  .downc {
    color: var(--down);
  }
  .err {
    color: var(--danger);
    margin: 0;
  }
  .badge {
    font-size: 12px;
    font-weight: 700;
    padding: 3px 9px;
    border-radius: 999px;
    background: var(--surface);
    border: 1px solid var(--line);
  }
  .badge.open {
    background: var(--success);
    color: var(--on-color);
    border-color: transparent;
  }
  .badge.closing,
  .badge.warn {
    background: var(--warn);
    color: var(--on-warn);
    border-color: transparent;
  }
  .badge.closed {
    background: var(--text-sub);
    color: var(--bg);
  }
  button,
  input,
  select,
  textarea {
    font: inherit;
    color: inherit;
  }
  button {
    border: 1px solid var(--line);
    background: var(--bg);
    border-radius: 10px;
    padding: 7px 12px;
    cursor: pointer;
    min-height: 36px;
  }
  button:disabled {
    opacity: 0.45;
    cursor: default;
  }
  button.primary {
    background: var(--accent);
    color: var(--accent-fg);
    border-color: transparent;
    font-weight: 600;
  }
  button.danger {
    color: var(--danger);
    border-color: var(--danger);
    font-weight: 600;
  }
  input,
  select,
  textarea {
    border: 1px solid var(--line);
    background: var(--bg);
    border-radius: 10px;
    padding: 8px 10px;
    min-height: 36px;
    min-width: 0;
  }
  textarea {
    width: 100%;
    resize: vertical;
  }
  .box input {
    min-height: 44px;
  }
  .box .primary {
    min-height: 48px;
  }
  .inline {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
    margin: 8px 0;
  }
  .inline input:not([type='number']) {
    flex: 1;
  }
  .inline input[type='number'] {
    width: 80px;
  }
  .actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: center;
    margin: 8px 0;
  }
  .stack {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .between {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .row {
    padding: 5px 0;
  }
  .kv {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 6px 16px;
    font-size: 14px;
  }
  .kv span {
    color: var(--text-sub);
  }
  .kv b {
    text-align: right;
  }
  .chips {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    margin: 6px 0;
  }
  .chip {
    font-size: 13px;
    padding: 3px 10px;
    border-radius: 999px;
    background: var(--surface);
    border: 1px solid var(--line);
    min-height: 0;
  }
  .chip.res {
    border-style: dashed;
  }
  .chip.link {
    cursor: pointer;
  }
  .seg {
    display: flex;
    gap: 4px;
  }
  .seg button.on {
    background: var(--accent);
    color: var(--accent-fg);
    border-color: transparent;
  }
  .alertrow {
    border-top: 1px solid var(--line);
    padding: 10px 0;
  }
  .alertrow.closed {
    opacity: 0.55;
  }
  pre {
    background: var(--surface);
    border-radius: 10px;
    padding: 10px;
    font-size: 12px;
    overflow-x: auto;
    max-height: 260px;
    margin: 6px 0 0;
  }
  /* VI 기준: 라벨 붙은 세 칸. 좁으면 아래로 내려간다 */
  .vi-fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
    gap: 10px;
    margin: 8px 0;
  }
  .vi-f {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 14px;
    font-weight: 600;
  }
  .vi-f .small {
    font-weight: 400;
  }
  .vi-in {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .vi-in input {
    width: 100%;
    min-width: 0;
  }
  .vi-in input[aria-invalid='true'] {
    border-color: var(--danger);
  }
  .check {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
  }
  .knob {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 4px 8px;
    margin: 8px 0;
    font-size: 14px;
  }
  .knob input {
    grid-column: 1 / -1;
    padding: 0;
  }
  code {
    background: var(--surface);
    padding: 1px 5px;
    border-radius: 6px;
  }
</style>
