<script lang="ts">
  // 운영자 화면: 개인 계정 · 역할 4개 · 위쪽 메뉴 6개.
  // 메뉴마다 본 화면 하나 + 본문 맨 위 단추로 여는 창(모달). 위쪽 고정: 상태 바 → 메뉴.
  import { onMount } from 'svelte';
  import { admin, AdminError, getToken, setToken, setAdminErrorHandler, PAGES, SCREENS, PHASE_NAMES, type ScreenId } from '$lib/admin';
  import { adm, allowed, go, toast, dismiss, poll, closeModal } from '$lib/adminui/store.svelte';
  import AdminModal from '$lib/adminui/AdminModal.svelte';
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
  let searching = $state(false);
  let searchBack: HTMLElement | null = null;
  function closeSearch() {
    if (!searchOpen) return;
    searchOpen = false;
    searchBack?.focus?.();
  }

  async function loadMe() {
    const me = await admin('/auth/me');
    adm.me = { name: me.name, role: me.role, roleName: me.roleName, bootstrap: me.bootstrap };
    authed = true;
    if (!fromHash()) go(allowed('staff') && innerWidth < 768 ? 'accounts' : 'dash', { replace: true });
  }
  /** 주소의 #화면/계정 을 읽어 그 화면으로 (권한 없는 화면은 무시) */
  function fromHash() {
    const h = location.hash.slice(1).split('/');
    const s = h[0] as ScreenId;
    const def = SCREENS[s];
    if (!def || !allowed(def[1])) return false;
    const account = h[1] ? Number(h[1]) : undefined;
    if ((adm.modal ?? adm.screen) !== s || adm.focusAccount !== (account ?? null)) go(s, { account, replace: true });
    return true;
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
      } else if (e.key === 'Escape') closeSearch();
    };
    addEventListener('keydown', key);
    // 뒤로·앞으로 가기, 주소창에서 #화면 을 바꿨을 때
    const nav = () => authed && fromHash();
    addEventListener('popstate', nav);
    addEventListener('hashchange', nav);
    return () => {
      clearInterval(t);
      removeEventListener('keydown', key);
      removeEventListener('popstate', nav);
      removeEventListener('hashchange', nav);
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
    searchBack = document.activeElement as HTMLElement | null;
    searchOpen = true;
    sq = '';
    sres = [];
    setTimeout(() => sinput?.focus(), 0);
  }
  $effect(() => {
    const q = sq.trim();
    if (!searchOpen || !q) {
      sres = [];
      searching = false;
      return;
    }
    searching = true;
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
      searching = false;
    }, 150);
    return () => clearTimeout(t);
  });
  function pick(r: any) {
    r.go();
    searchOpen = false;
  }
  // 검색 창 안에서 Tab 이 밖으로 나가지 않게
  function searchKeys(e: KeyboardEvent) {
    if (e.key === 'Enter' && e.target === sinput && sres[0]) {
      pick(sres[0]);
      return;
    }
    if (e.key !== 'Tab') return;
    const box = e.currentTarget as HTMLElement;
    const f = [...box.querySelectorAll<HTMLElement>('input, button')];
    const i = f.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey && i <= 0) {
      e.preventDefault();
      f[f.length - 1].focus();
    } else if (!e.shiftKey && i === f.length - 1) {
      e.preventDefault();
      f[0].focus();
    }
  }

  const d = $derived(adm.dash);
  const ph = $derived(d?.event?.phase ?? '');
  const remain = $derived(d ? Math.max(0, (ph === 'lobby' ? d.event.t0 : d.event.endsAt) - now) : 0);
  const halted = $derived(d ? (d.event.halted ? '전체 점검 중' : d.event.haltedLevels?.length ? `점검 ${d.event.haltedLevels.map((l: number) => '+' + l).join(' ')}` : '점검 없음') : '');
  const bad = $derived(!!d && (d.integrity?.length > 0 || d.event.halted));
  const stale = $derived(adm.refreshFailedSince > 0 && now - adm.refreshFailedSince > 30_000);
  // 본 화면 권한이 없어도 그 메뉴의 창 하나라도 열 수 있으면 메뉴를 보여 준다
  const menu = $derived(PAGES.map((p) => ({ ...p, modals: p.modals.filter((m) => allowed(m[2])) })).filter((p) => allowed(p.role) || p.modals.length));
  const S = $derived(adm.screen);
  const cur = $derived(menu.find((p) => p.id === S) ?? menu[0]);
  const modalName = $derived(adm.modal ? (SCREENS[adm.modal]?.[0] ?? '') : '');
  const initial = $derived((adm.me?.name ?? '?').slice(0, 1));
</script>

<svelte:head><title>운영 콘솔 · 그래픽카드 강화 거래소</title></svelte:head>

{#snippet view(id: ScreenId)}
  {#if id === 'dash'}<Dashboard />
  {:else if id === 'accounts'}<Accounts />
  {:else if id === 'sanctions' || id === 'levels' || id === 'trades' || id === 'vi' || id === 'dealer'}<Market screen={id} />
  {:else if id === 'itemstats' || id === 'shop'}<Items screen={id} />
  {:else if id === 'aiperf' || id === 'aiknobs' || id === 'rumors'}<Ai screen={id} />
  {:else if id === 'notice' || id === 'time' || id === 'settle'}<Event screen={id} />
  {:else if id === 'alerts' || id === 'sessions' || id === 'audit'}<Security screen={id} />
  {:else if id === 'adjust' || id === 'approvals'}<Adjust screen={id} />
  {:else if id === 'system' || id === 'snapshots' || id === 'operators'}<System screen={id} />
  {:else}<Dashboard />{/if}
{/snippet}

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
        {#if allowed('staff')}<button class="srch" onclick={openSearch} aria-label="검색"><span class="hide-m">검색</span><kbd class="hide-m">⌘K</kbd><svg class="only-m" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg></button>{/if}
        <span class="upd hide-m" class:stale title="마지막 갱신">● {adm.refreshedAt ? clock(adm.refreshedAt) : '–'}</span>
        <div class="me">
          <span class="av" aria-hidden="true">{initial}</span>
          <span class="who hide-m"><b>{adm.me?.name}</b><small>{adm.me?.roleName}</small></span>
          <button class="out" onclick={() => logout()}>로그아웃</button>
        </div>
      </header>
      <nav class="gnav" aria-label="운영자 메뉴">
        {#each menu as p (p.id)}
          <button class="gt" class:on={cur?.id === p.id} aria-current={cur?.id === p.id ? 'page' : undefined} onclick={() => go(p.id)}>{p.name}</button>
        {/each}
      </nav>
    </div>

    <main class="content">
      {#if cur && (cur.modals.length || (cur.link && allowed(cur.link[2])))}
        <div class="tools" role="group" aria-label="{cur.name} 도구">
          {#each cur.modals as [id, name] (id)}
            <button class="tool" class:on={adm.modal === id} class:hot={id === 'settle' && ph === 'closed'} aria-haspopup="dialog" onclick={() => go(id)}>{name}</button>
          {/each}
          {#if cur.link && allowed(cur.link[2])}<a class="tool" href={cur.link[0]} target="_blank" rel="noopener">{cur.link[1]} ↗<span class="sr-only"> (새 창)</span></a>{/if}
        </div>
      {/if}
      {#key S + (adm.focusAccount ?? '')}
        <div class="screen">
          {#if cur && allowed(cur.role)}
            {@render view(S)}
          {:else}
            <header class="head"><h1>{cur?.name}</h1></header>
            <p class="sub">이 화면은 권한이 더 높은 운영자만 볼 수 있어요. 위 단추로 열 수 있는 것만 쓸 수 있어요.</p>
          {/if}
        </div>
      {/key}
    </main>

    {#if adm.modal}
      <AdminModal title={modalName} onclose={closeModal}>
        {#key adm.modal}{@render view(adm.modal)}{/key}
      </AdminModal>
    {/if}

    {#if searchOpen}
      <div class="scrim" role="presentation" onclick={closeSearch}>
        <div class="search" role="dialog" aria-modal="true" aria-label="검색" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={searchKeys}>
          <input class="inp" bind:this={sinput} bind:value={sq} placeholder="닉네임 · 계정 번호 · 주문 번호 · 강화 번호(예: 1025-3)" aria-label="검색어" />
          {#each sres as r}<button class="sr" onclick={() => pick(r)}><b>{r.label}</b> <span class="sub">{r.sub}</span></button>{/each}
          {#if sq.trim() && !sres.length}<div class="sub sr" role="status">{searching ? '찾는 중…' : '찾는 결과가 없어요'}</div>{/if}
        </div>
      </div>
    {/if}
  {/if}

  <div class="toasts" aria-live="polite">
    {#each adm.toasts as t (t.id)}
      <div class="toast" class:err={t.tone === 'err'} role={t.tone === 'err' ? 'alert' : undefined}>
        <span>{t.text}</span>
        {#if t.audit && authed}<button class="lnk" onclick={() => { go('audit'); dismiss(t.id); }}>감사 로그</button>{/if}
        <button class="lnk x" aria-label="알림 닫기" onclick={() => dismiss(t.id)}>✕</button>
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
    accent-color: var(--accent);
  }
  /* 남색 상단 바 위에서는 초점선을 밝게 */
  .bar :focus-visible {
    outline-color: #fff;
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
    background: #b45309;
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
  .tools {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 14px;
  }
  .tool {
    display: inline-flex;
    align-items: center;
    height: 34px;
    padding: 0 14px;
    border-radius: 9px;
    background: var(--surface);
    border: 1px solid var(--line);
    color: var(--text);
    font-weight: 600;
    font-size: 13px;
    white-space: nowrap;
    text-decoration: none;
    box-shadow: var(--shadow);
  }
  .tool:hover {
    border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
    color: var(--accent);
  }
  .tool.on,
  .tool.hot {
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
      display: inline-block;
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
    /* 옆으로 밀리는 메뉴가 더 있다는 걸 오른쪽 끝을 흐려서 알린다 */
    .gnav {
      mask-image: linear-gradient(to right, #000 calc(100% - 36px), transparent);
      padding-right: 36px;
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
    animation: fadein 0.18s ease-out;
  }
  .toast::before {
    content: '';
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #4ade80;
  }
  .toast span {
    flex: 1;
  }
  .toast.err::before {
    background: #f87171;
  }
  .lnk {
    text-decoration: underline;
    color: inherit;
  }
  .lnk.x {
    text-decoration: none;
    min-width: 28px;
    min-height: 28px;
    border-radius: 6px;
  }
  .toast :focus-visible {
    outline-color: #fff;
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
  .adm :global(.tbl tbody tr[tabindex]) {
    cursor: pointer;
  }
  .adm :global(.tbl tbody tr[tabindex]:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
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
    color: var(--on-color);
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
    color: var(--on-color);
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
    color: color-mix(in srgb, var(--danger) 80%, var(--text));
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
