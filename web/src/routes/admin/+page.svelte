<script lang="ts">
  // 운영자 화면: 개인 계정 · 역할 4개 · 9개 묶음 25개 화면.
  // 위쪽 고정: 상태 바(진행 단계·남은 시간·경보) → 묶음 탭. 화면 탭은 본문 맨 위. 좁은 화면은 탭이 가로로 밀린다.
  import { onMount } from 'svelte';
  import { admin, AdminError, getToken, setToken, setAdminErrorHandler, MENU, PHASE_NAMES, type ScreenId } from '$lib/admin';
  import { adm, allowed, go, toast, dismiss, poll } from '$lib/adminui/store.svelte';
  import { hms, clock } from '$lib/format';
  import Login from '$lib/adminui/Login.svelte';
  import Confirm from '$lib/adminui/Confirm.svelte';
  import Dashboard from '$lib/adminui/Dashboard.svelte';
  import Accounts from '$lib/adminui/Accounts.svelte';
  import Market from '$lib/adminui/Market.svelte';
  import Items from '$lib/adminui/Items.svelte';
  import Ai from '$lib/adminui/Ai.svelte';
  import Event from '$lib/adminui/Event.svelte';
  import Security from '$lib/adminui/Security.svelte';
  import Adjust from '$lib/adminui/Adjust.svelte';
  import System from '$lib/adminui/System.svelte';

  let ready = $state(false);
  let authed = $state(false);
  let now = $state(Date.now());
  let searchOpen = $state(false);
  let sq = $state('');
  let sres = $state<any[]>([]);
  let sinput = $state<HTMLInputElement | null>(null);

  async function loadMe() {
    const me = await admin('/auth/me');
    adm.me = { name: me.name, role: me.role, roleName: me.roleName, bootstrap: me.bootstrap };
    authed = true;
    const h = location.hash.slice(1).split('/');
    const s = h[0] as ScreenId;
    const item = MENU.flatMap((g) => g.items).find((x) => x[0] === s);
    if (item && allowed(item[2])) go(s, { account: h[1] ? Number(h[1]) : undefined });
    else go(allowed('staff') && innerWidth < 768 ? 'accounts' : 'dash');
  }
  function logout(reason = '') {
    admin('/auth/logout', { method: 'POST' }).catch(() => {});
    setToken('');
    authed = false;
    adm.me = null;
    adm.locked = false;
    if (reason) toast(reason, 'err', false);
  }
  onMount(() => {
    setAdminErrorHandler((e: AdminError) => {
      if (e.code === 'FORBIDDEN' && authed && e.message.includes('로그인')) logout(e.message);
    });
    (async () => {
      if (getToken()) await loadMe().catch(() => setToken(''));
      ready = true;
    })();
    const t = setInterval(() => (now = Date.now()), 1000);
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openSearch();
      } else if (e.key === 'Escape') searchOpen = false;
    };
    addEventListener('keydown', key);
    return () => {
      clearInterval(t);
      removeEventListener('keydown', key);
      setAdminErrorHandler(null);
    };
  });
  // 상태 바 숫자: 5초마다
  $effect(() => {
    if (!authed) return;
    return poll(async () => (adm.dash = await admin('/dashboard')), 5000);
  });

  function openSearch() {
    if (!allowed('staff')) return;
    searchOpen = true;
    sq = '';
    sres = [];
    setTimeout(() => sinput?.focus(), 0);
  }
  $effect(() => {
    const q = sq.trim();
    if (!searchOpen || !q) {
      sres = [];
      return;
    }
    const t = setTimeout(async () => {
      const out: any[] = [];
      // 강화 번호(roll id): "계정-순번"
      const roll = q.match(/^(\d+)-(\d+)$/);
      if (roll) out.push({ label: `강화 기록 ${q}`, sub: `계정 #${roll[1]}`, go: () => go('accounts', { account: Number(roll[1]), roll: q }) });
      if (/^\d+$/.test(q)) out.push({ label: `번호 #${q}`, sub: '계정 번호로 열기', go: () => go('accounts', { account: Number(q) }) });
      if (/^\d+$/.test(q) && allowed('staff')) out.push({ label: `주문·체결 #${q}`, sub: '체결 조회에서 찾기', go: () => go('trades') });
      try {
        const r = await admin(`/accounts?q=${encodeURIComponent(q)}&kind=all`);
        for (const a of r.items.slice(0, 8)) out.push({ label: a.nickname, sub: `#${a.id} · ${a.kind === 'agent' ? 'AI' : '사람'} · ${a.status === 'suspended' ? '정지' : '정상'}`, go: () => go('accounts', { account: a.id }) });
      } catch {
        /* 무시 */
      }
      sres = out;
    }, 150);
    return () => clearTimeout(t);
  });
  function pick(r: any) {
    r.go();
    searchOpen = false;
  }

  const d = $derived(adm.dash);
  const ph = $derived(d?.event?.phase ?? '');
  const remain = $derived(d ? Math.max(0, (ph === 'lobby' ? d.event.t0 : d.event.endsAt) - now) : 0);
  const halted = $derived(d ? (d.event.halted ? '전체 점검 중' : d.event.haltedLevels?.length ? `점검 ${d.event.haltedLevels.map((l: number) => '+' + l).join(' ')}` : '점검 없음') : '');
  const bad = $derived(!!d && (d.integrity?.length > 0 || d.event.halted));
  const stale = $derived(adm.refreshFailedSince > 0 && now - adm.refreshFailedSince > 30_000);
  const menu = $derived(MENU.map((g) => ({ ...g, items: g.items.filter((x) => allowed(x[2])) })).filter((g) => g.items.length));
  const S = $derived(adm.screen);
  const curGroup = $derived(menu.find((g) => g.items.some((x) => x[0] === S)) ?? menu[0]);
  function goGroup(g: (typeof menu)[number]) {
    const first = g.items.find((x) => x[0] !== 'broadcast') ?? g.items[0];
    if (first) go(first[0]);
  }
  const initial = $derived((adm.me?.name ?? '?').slice(0, 1));
</script>

<svelte:head><title>운영 콘솔 · 그래픽카드 강화 거래소</title></svelte:head>

<div class="adm">
  {#if !ready}
    <div class="center sub">불러오는 중…</div>
  {:else if !authed}
    <Login onok={() => loadMe().catch((e) => toast(e.message, 'err', false))} />
  {:else}
    <div class="top">
      <header class="bar" class:bad>
        <div class="brand">
          <span class="logo" aria-hidden="true">GPU</span>
          <span class="bname">운영 콘솔</span>
        </div>
        <div class="stats">
          <span class="phase p-{ph}"><i></i>{PHASE_NAMES[ph] ?? ph}</span>
          {#if d}
            <span class="pill num"><span class="hide-m">{ph === 'lobby' ? '개장까지' : ph === 'closed' ? '종료' : '남은 시간'} </span><b>{ph === 'closed' ? '' : hms(remain)}</b></span>
            <span class="pill hide-m" class:warnp={d.event.halted || d.event.haltedLevels?.length}>{halted}</span>
            <button class="pill hide-m" class:warnp={d.alerts > 0} onclick={() => allowed('staff') && go('alerts')}>경보 <b>{d.alerts}</b></button>
            <span class="pill hide-m" class:badp={d.integrity?.length}>정합성 <b>{d.integrity?.length ? `오류 ${d.integrity.length}` : '정상'}</b></span>
          {/if}
        </div>
        <span class="grow"></span>
        {#if allowed('staff')}<button class="srch" onclick={openSearch} aria-label="검색"><span class="hide-m">검색</span><kbd class="hide-m">⌘K</kbd><span class="only-m">🔍</span></button>{/if}
        <span class="upd hide-m" class:stale title="마지막 갱신">● {adm.refreshedAt ? clock(adm.refreshedAt) : '–'}</span>
        <div class="me">
          <span class="av" aria-hidden="true">{initial}</span>
          <span class="who hide-m"><b>{adm.me?.name}</b><small>{adm.me?.roleName}</small></span>
          <button class="out" onclick={() => logout()}>로그아웃</button>
        </div>
      </header>
      <nav class="gnav" aria-label="운영자 메뉴">
        {#each menu as g (g.group)}
          <button class="gt" class:on={curGroup?.group === g.group} onclick={() => goGroup(g)}>{g.group}</button>
        {/each}
      </nav>
    </div>

    <main class="content">
      {#if curGroup && curGroup.items.length > 1}
        <div class="snav" role="tablist" aria-label="{curGroup.group} 화면">
          {#each curGroup.items as [id, name]}
            {#if id === 'broadcast'}
              <a class="st" href="/admin/broadcast" target="_blank">{name} ↗</a>
            {:else}
              <button class="st" role="tab" aria-selected={S === id} class:on={S === id} onclick={() => go(id)}>{name}</button>
            {/if}
          {/each}
        </div>
      {/if}
      {#key S + (adm.focusAccount ?? '')}
        <div class="screen">
          {#if S === 'dash'}<Dashboard />
          {:else if S === 'accounts'}<Accounts />
          {:else if S === 'sanctions' || S === 'levels' || S === 'trades' || S === 'vi' || S === 'dealer'}<Market screen={S} />
          {:else if S === 'itemstats' || S === 'shop'}<Items screen={S} />
          {:else if S === 'aiperf' || S === 'aiknobs' || S === 'rumors'}<Ai screen={S} />
          {:else if S === 'notice' || S === 'time' || S === 'settle'}<Event screen={S} />
          {:else if S === 'alerts' || S === 'sessions' || S === 'audit'}<Security screen={S} />
          {:else if S === 'adjust' || S === 'approvals'}<Adjust screen={S} />
          {:else if S === 'system' || S === 'snapshots' || S === 'operators'}<System screen={S} />
          {:else}<Dashboard />{/if}
        </div>
      {/key}
    </main>

    {#if searchOpen}
      <div class="scrim" role="presentation" onclick={() => (searchOpen = false)}>
        <div class="search" role="dialog" aria-label="검색" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.key === 'Enter' && sres[0] && pick(sres[0])}>
          <input class="inp" bind:this={sinput} bind:value={sq} placeholder="닉네임 · 계정 번호 · 주문 번호 · 강화 번호(예: 1025-3)" aria-label="검색어" />
          {#each sres as r}<button class="sr" onclick={() => pick(r)}><b>{r.label}</b> <span class="sub">{r.sub}</span></button>{/each}
          {#if sq.trim() && !sres.length}<div class="sub sr">찾는 중…</div>{/if}
        </div>
      </div>
    {/if}
  {/if}

  <div class="toasts" aria-live="polite">
    {#each adm.toasts as t (t.id)}
      <div class="toast" class:err={t.tone === 'err'}>
        <span>{t.text}</span>
        {#if t.audit && authed}<button class="lnk" onclick={() => { go('audit'); dismiss(t.id); }}>감사 로그</button>{/if}
        <button class="lnk" aria-label="닫기" onclick={() => dismiss(t.id)}>✕</button>
      </div>
    {/each}
  </div>
  <Confirm />
</div>

<style>
  /* 운영 콘솔 전용 색: 참가자 화면(흑백)과 구분되게 남색 계열 */
  .adm {
    --accent: #4c5bd4;
    --accent-fg: #fff;
    --bg: #f3f4f8;
    --surface: #ffffff;
    --line: #e3e5ec;
    --text: #161a2b;
    --text-sub: #646a80;
    --nav: #121629;
    --soft: color-mix(in srgb, var(--accent) 9%, transparent);
    --shadow: 0 1px 2px rgba(18, 22, 41, 0.05), 0 4px 14px rgba(18, 22, 41, 0.05);
    min-height: 100vh;
    background: var(--bg);
    color: var(--text);
    font-size: 14px;
  }
  :global(:root[data-theme='dark']) .adm {
    --accent: #8c97ff;
    --accent-fg: #0d1022;
    --bg: #0d0f17;
    --surface: #161927;
    --line: #262a3d;
    --text: #eceef6;
    --text-sub: #9aa0b8;
    --nav: #090b13;
    --shadow: 0 1px 2px rgba(0, 0, 0, 0.4);
  }
  .center {
    min-height: 100vh;
    display: grid;
    place-items: center;
  }
  .top {
    position: sticky;
    top: 0;
    z-index: 50;
    box-shadow: 0 2px 12px rgba(18, 22, 41, 0.12);
  }
  .bar {
    height: 56px;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 0 20px;
    background: var(--nav);
    color: #e8eaf4;
    white-space: nowrap;
    font-size: 13px;
  }
  .bar.bad {
    background: linear-gradient(90deg, #7a1521, #a51d2d);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 9px;
  }
  .logo {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 9px;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.02em;
    color: #fff;
    background: linear-gradient(135deg, #6d7cff, #4c5bd4 55%, #7b4fd6);
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.15) inset;
  }
  .bname {
    font-size: 15px;
    font-weight: 700;
    color: #fff;
  }
  .stats {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-left: 6px;
    min-width: 0;
    overflow: hidden;
  }
  .phase {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 999px;
    font-weight: 700;
    color: #fff;
    background: #5b6178;
  }
  .phase i {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: currentColor;
    opacity: 0.9;
  }
  .p-open {
    background: #23854a;
  }
  .p-open i {
    animation: blink 1.6s ease-in-out infinite;
  }
  .p-closing {
    background: #d97706;
  }
  .p-closed {
    background: #000;
  }
  @keyframes blink {
    50% {
      opacity: 0.25;
    }
  }
  .pill {
    padding: 4px 10px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    color: #c9cde0;
  }
  .pill b {
    color: #fff;
    font-weight: 700;
    margin-left: 2px;
  }
  .pill.warnp {
    background: rgba(245, 158, 11, 0.22);
    color: #fcd34d;
  }
  .pill.badp {
    background: rgba(239, 68, 68, 0.28);
    color: #fecaca;
  }
  button.pill:hover {
    background: rgba(255, 255, 255, 0.16);
  }
  .grow {
    flex: 1;
  }
  .srch {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 32px;
    padding: 0 8px 0 12px;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.08);
    color: #c9cde0;
    min-width: 150px;
    justify-content: space-between;
  }
  .srch:hover {
    background: rgba(255, 255, 255, 0.14);
  }
  kbd {
    font: inherit;
    font-size: 11px;
    padding: 1px 6px;
    border-radius: 5px;
    background: rgba(255, 255, 255, 0.12);
  }
  .upd {
    color: #7ee2a8;
    font-size: 12px;
  }
  .upd.stale {
    color: #8a8fa6;
  }
  .me {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-left: 12px;
    border-left: 1px solid rgba(255, 255, 255, 0.12);
  }
  .av {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 50%;
    background: #2e3555;
    color: #fff;
    font-weight: 700;
  }
  .who {
    display: flex;
    flex-direction: column;
    line-height: 1.15;
  }
  .who b {
    color: #fff;
  }
  .who small {
    color: #9aa0b8;
    font-size: 11px;
  }
  .out {
    height: 30px;
    padding: 0 10px;
    border-radius: 8px;
    color: #c9cde0;
    border: 1px solid rgba(255, 255, 255, 0.16);
  }
  .out:hover {
    background: rgba(255, 255, 255, 0.08);
  }
  .gnav {
    display: flex;
    gap: 2px;
    padding: 0 14px;
    height: 46px;
    align-items: stretch;
    background: var(--surface);
    border-bottom: 1px solid var(--line);
    overflow-x: auto;
    scrollbar-width: none;
  }
  .gnav::-webkit-scrollbar {
    display: none;
  }
  .gt {
    position: relative;
    padding: 0 14px;
    font-weight: 600;
    color: var(--text-sub);
    white-space: nowrap;
  }
  .gt:hover {
    color: var(--text);
  }
  .gt.on {
    color: var(--accent);
  }
  .gt.on::after {
    content: '';
    position: absolute;
    left: 10px;
    right: 10px;
    bottom: 0;
    height: 3px;
    border-radius: 3px 3px 0 0;
    background: var(--accent);
  }
  .content {
    max-width: 1600px;
    margin: 0 auto;
    padding: 16px 24px 48px;
    min-width: 0;
  }
  .snav {
    display: flex;
    gap: 6px;
    margin-bottom: 14px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .st {
    padding: 7px 14px;
    border-radius: 999px;
    background: var(--surface);
    border: 1px solid var(--line);
    color: var(--text-sub);
    font-weight: 600;
    font-size: 13px;
    white-space: nowrap;
    text-decoration: none;
  }
  .st:hover {
    color: var(--text);
  }
  .st.on {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-fg);
  }
  .screen {
    animation: fadein 0.18s ease-out;
  }
  @keyframes fadein {
    from {
      opacity: 0;
      transform: translateY(4px);
    }
  }
  .only-m {
    display: none;
  }
  @media (max-width: 900px) {
    .hide-m {
      display: none !important;
    }
    .only-m {
      display: inline;
    }
    .bar {
      padding: 0 12px;
      gap: 8px;
    }
    .bname,
    .av {
      display: none;
    }
    .stats {
      flex: none;
      margin-left: 0;
    }
    .grow {
      min-width: 0;
    }
    .srch {
      min-width: 0;
      padding: 0 10px;
    }
    .me {
      padding-left: 8px;
    }
    .content {
      padding: 12px 12px 40px;
    }
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 150;
    background: rgba(10, 12, 24, 0.5);
    backdrop-filter: blur(2px);
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding-top: 12vh;
  }
  .search {
    width: min(560px, calc(100vw - 24px));
    background: var(--surface);
    border-radius: 14px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.3);
  }
  .search .inp {
    height: 44px;
    font-size: 15px;
  }
  .sr {
    text-align: left;
    padding: 9px 10px;
    border-radius: 8px;
  }
  .sr:hover,
  .sr:focus {
    background: var(--soft);
  }
  .toasts {
    position: fixed;
    top: 112px;
    right: 16px;
    z-index: 220;
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-width: min(420px, calc(100vw - 32px));
  }
  .toast {
    display: flex;
    gap: 10px;
    align-items: center;
    padding: 11px 14px;
    border-radius: 12px;
    background: var(--nav);
    color: #fff;
    font-size: 13px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25);
    border-left: 4px solid #4ade80;
    animation: fadein 0.18s ease-out;
  }
  .toast span {
    flex: 1;
  }
  .toast.err {
    border-left-color: #f87171;
  }
  .lnk {
    text-decoration: underline;
    color: inherit;
  }

  /* ── 운영자 화면 공용 (표는 13px 촘촘하게) ── */
  .adm :global(.head) {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 12px;
  }
  .adm :global(.head h1) {
    font-size: 22px;
    font-weight: 800;
    letter-spacing: -0.01em;
    margin: 0;
  }
  .adm :global(.head .acts) {
    margin-left: auto;
    display: flex;
    gap: 6px;
  }
  .adm :global(.sub) {
    color: var(--text-sub);
  }
  .adm :global(.card) {
    padding: 14px 16px;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--surface);
    box-shadow: var(--shadow);
  }
  .adm :global(.row) {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .adm :global(.between) {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }
  .adm :global(.tbl) {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }
  .adm :global(.tbl th) {
    text-align: left;
    font-weight: 600;
    font-size: 12px;
    color: var(--text-sub);
    padding: 8px 10px;
    border-bottom: 1px solid var(--line);
    position: sticky;
    top: 0;
    background: var(--surface);
    z-index: 1;
  }
  .adm :global(.tbl th),
  .adm :global(.tbl td) {
    white-space: nowrap;
  }
  .adm :global(.tbl td) {
    padding: 7px 10px;
    border-bottom: 1px solid var(--line);
    vertical-align: middle;
  }
  .adm :global(.tbl tbody tr:hover td) {
    background: var(--soft);
  }
  @media (max-width: 900px) {
    .adm :global(.head) {
      flex-wrap: wrap;
    }
    .adm :global(.head .acts) {
      flex-wrap: wrap;
      min-width: 0;
    }
    .adm :global(.head .acts .inp) {
      min-width: 0;
      width: 140px;
    }
    .adm :global(.tbl) {
      display: block;
      overflow-x: auto;
    }
    .adm :global(.card) {
      min-width: 0;
      overflow-x: auto;
    }
  }
  .adm :global(.tbl .r) {
    text-align: right;
  }
  .adm :global(.tblwrap) {
    overflow: auto;
    max-height: calc(100vh - 230px);
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 12px;
    box-shadow: var(--shadow);
  }
  .adm :global(.num) {
    font-variant-numeric: tabular-nums;
  }
  .adm :global(.inp) {
    height: 36px;
    border: 1px solid var(--line);
    border-radius: 9px;
    padding: 0 11px;
    background: var(--surface);
    color: var(--text);
    font-size: 14px;
    transition: border-color 0.12s, box-shadow 0.12s;
  }
  .adm :global(.inp:focus) {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent);
  }
  .adm :global(textarea.inp) {
    height: auto;
  }
  .adm :global(.btn) {
    height: 36px;
    padding: 0 14px;
    border-radius: 9px;
    border: 1px solid var(--line);
    background: var(--surface);
    color: var(--text);
    font-weight: 600;
    white-space: nowrap;
    transition: filter 0.12s, background 0.12s;
  }
  .adm :global(.btn:not(:disabled):hover) {
    filter: brightness(0.96);
  }
  .adm :global(.btn:not(:disabled):active) {
    transform: translateY(1px);
  }
  .adm :global(.btn:disabled) {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .adm :global(.btn.primary) {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-fg);
  }
  .adm :global(.btn.red) {
    background: var(--danger);
    border-color: var(--danger);
    color: #fff;
  }
  .adm :global(.link) {
    color: var(--accent);
    text-decoration: underline;
  }
  .adm :global(.badge) {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 700;
    background: var(--soft);
    color: var(--accent);
  }
  .adm :global(.badge.test) {
    background: #7048e8;
    color: #fff;
  }
  .adm :global(.badge.bad) {
    background: var(--danger);
    color: #fff;
  }
  .adm :global(.banner) {
    display: block;
    width: 100%;
    text-align: left;
    padding: 12px 14px;
    border-radius: 12px;
    margin-bottom: 10px;
    font-weight: 600;
  }
  .adm :global(.banner.red) {
    background: color-mix(in srgb, var(--danger) 18%, transparent);
    color: var(--danger);
  }
  .adm :global(.banner.warn) {
    background: color-mix(in srgb, var(--warn) 20%, transparent);
  }
  .adm :global(.banner.ok) {
    background: color-mix(in srgb, var(--success) 15%, transparent);
  }
  .adm :global(.seg) {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }
  .adm :global(.seg button) {
    padding: 6px 12px;
    border-radius: 999px;
    border: 1px solid var(--line);
    background: var(--surface);
  }
  .adm :global(.seg button.on) {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-fg);
  }
  .adm :global(.up) {
    color: var(--up, #e03131);
  }
  .adm :global(.down) {
    color: var(--down, #1c7ed6);
  }
</style>
