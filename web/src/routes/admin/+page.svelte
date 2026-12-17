<script lang="ts">
  // 운영자 화면: 개인 계정 · 역할 4개 · 9개 묶음 25개 화면.
  // 노트북(1280px+) 기준, 768px 미만은 현장 스태프용 하단 탭 3개(참가자 · 경보 · 공지).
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
  let unlockPw = $state('');
  let unlockErr = $state('');
  let now = $state(Date.now());
  let open = $state<Record<string, boolean>>({});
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
    const g = MENU.find((g) => g.items.some((x) => x[0] === adm.screen));
    if (g) open[g.group] = true;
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
      if (e.code === 'ADMIN_IDLE') adm.locked = true;
      else if (e.code === 'FORBIDDEN' && authed && e.message.includes('로그인')) logout(e.message);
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
  async function unlock() {
    unlockErr = '';
    try {
      await admin('/auth/unlock', { method: 'POST', body: { password: unlockPw } });
      adm.locked = false;
      unlockPw = '';
    } catch (e) {
      unlockErr = e instanceof Error ? e.message : '풀지 못했어요';
    }
  }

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
  const MOBILE: [ScreenId, string][] = [
    ['accounts', '참가자'],
    ['alerts', '경보'],
    ['notice', '공지'],
  ];
</script>

<svelte:head><title>운영자 · 그래픽카드 강화 거래소</title></svelte:head>

<div class="adm">
  {#if !ready}
    <div class="center sub">불러오는 중…</div>
  {:else if !authed}
    <Login onok={() => loadMe().catch((e) => toast(e.message, 'err', false))} />
  {:else}
    <header class="bar" class:bad>
      <span class="phase p-{ph}">{PHASE_NAMES[ph] ?? ph}</span>
      {#if d}
        <span class="num">{ph === 'lobby' ? '개장까지' : ph === 'closed' ? '종료' : '남은'} {ph === 'closed' ? '' : hms(remain)}</span>
        <span class="hide-m">· {halted}</span>
        <button class="hide-m lnk" onclick={() => allowed('staff') && go('alerts')}>· 경보 {d.alerts}</button>
        <span class="hide-m">· 정합성 {d.integrity?.length ? `오류 ${d.integrity.length}` : '정상'}</span>
      {/if}
      <span class="grow"></span>
      {#if allowed('staff')}<button class="srch hide-m" onclick={openSearch}>⌘K 검색</button>{/if}
      <span class="upd" class:stale>갱신 {adm.refreshedAt ? clock(adm.refreshedAt) : '–'}</span>
      <span class="who">{adm.me?.name} · {adm.me?.roleName}</span>
      <button class="lnk" onclick={() => logout()}>로그아웃</button>
    </header>

    <div class="body">
      <nav class="side" aria-label="운영자 메뉴">
        {#each menu as g (g.group)}
          <div class="grp">
            <button class="gh" onclick={() => (open[g.group] = !open[g.group])} aria-expanded={!!open[g.group]}>{g.group} <span>{open[g.group] ? '−' : '+'}</span></button>
            {#if open[g.group]}
              {#each g.items as [id, name]}
                {#if id === 'broadcast'}
                  <a class="it" href="/admin/broadcast" target="_blank">{name} ↗</a>
                {:else}
                  <button class="it" class:on={S === id} onclick={() => go(id)}>{name}</button>
                {/if}
              {/each}
            {/if}
          </div>
        {/each}
      </nav>

      <main class="content">
        {#key S + (adm.focusAccount ?? '')}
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
        {/key}
      </main>
    </div>

    {#if allowed('staff')}
      <nav class="mtabs" aria-label="현장 탭">
        {#each MOBILE as [id, name]}<button class:on={S === id} onclick={() => go(id)}>{name}</button>{/each}
      </nav>
    {/if}

    {#if searchOpen}
      <div class="scrim" role="presentation" onclick={() => (searchOpen = false)}>
        <div class="search" role="dialog" aria-label="검색" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.key === 'Enter' && sres[0] && pick(sres[0])}>
          <input class="inp" bind:this={sinput} bind:value={sq} placeholder="닉네임 · 계정 번호 · 주문 번호 · 강화 번호(예: 1025-3)" aria-label="검색어" />
          {#each sres as r}<button class="sr" onclick={() => pick(r)}><b>{r.label}</b> <span class="sub">{r.sub}</span></button>{/each}
        </div>
      </div>
    {/if}

    {#if adm.locked}
      <div class="scrim lock">
        <form class="search" onsubmit={(e) => { e.preventDefault(); unlock(); }}>
          <b>10분 동안 입력이 없어 잠겼어요</b>
          <div class="sub">{adm.me?.name} · 비밀번호만 다시 넣어 주세요</div>
          <!-- svelte-ignore a11y_autofocus -->
          <input class="inp" type="password" bind:value={unlockPw} autocomplete="current-password" autofocus aria-label="비밀번호" />
          {#if unlockErr}<div class="redt">{unlockErr}</div>{/if}
          <div class="row gap"><button class="btn primary" disabled={!unlockPw}>풀기</button><button type="button" class="btn" onclick={() => logout()}>다른 계정으로</button></div>
        </form>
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
  .adm {
    min-height: 100vh;
    background: var(--bg);
    color: var(--text);
    font-size: 14px;
  }
  .center {
    min-height: 100vh;
    display: grid;
    place-items: center;
  }
  .bar {
    position: sticky;
    top: 0;
    z-index: 50;
    height: 48px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 16px;
    background: var(--surface);
    border-bottom: 1px solid var(--line);
    white-space: nowrap;
    font-size: 13px;
  }
  .bar.bad {
    background: color-mix(in srgb, var(--danger) 85%, #000);
    color: #fff;
  }
  .phase {
    padding: 2px 8px;
    border-radius: 6px;
    font-weight: 700;
    color: #fff;
    background: #868e96;
  }
  .p-open {
    background: #2f9e44;
  }
  .p-closing {
    background: #f08c00;
  }
  .p-closed {
    background: #111;
  }
  .grow {
    flex: 1;
  }
  .srch {
    padding: 4px 10px;
    border: 1px solid var(--line);
    border-radius: 8px;
  }
  .upd.stale {
    opacity: 0.4;
  }
  .who {
    font-weight: 600;
  }
  .lnk {
    text-decoration: underline;
    color: inherit;
  }
  .body {
    display: grid;
    grid-template-columns: 200px minmax(0, 1fr);
  }
  .side {
    position: sticky;
    top: 48px;
    height: calc(100vh - 48px);
    overflow: auto;
    border-right: 1px solid var(--line);
    padding: 8px 0;
  }
  .gh {
    width: 100%;
    display: flex;
    justify-content: space-between;
    padding: 8px 16px;
    font-weight: 700;
  }
  .gh span {
    color: var(--text-sub);
  }
  .it {
    display: block;
    width: 100%;
    text-align: left;
    padding: 6px 16px 6px 28px;
    color: var(--text-sub);
  }
  .it.on {
    color: var(--text);
    font-weight: 700;
    background: color-mix(in srgb, var(--accent) 10%, transparent);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .content {
    padding: 16px 20px 40px;
    min-width: 0;
  }
  .mtabs {
    display: none;
  }
  @media (max-width: 767px) {
    .body {
      grid-template-columns: 1fr;
    }
    .side,
    .hide-m {
      display: none;
    }
    .content {
      padding: 12px 12px calc(76px + env(safe-area-inset-bottom, 0px));
    }
    .mtabs {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      z-index: 60;
      height: calc(60px + env(safe-area-inset-bottom, 0px));
      padding-bottom: env(safe-area-inset-bottom, 0px);
      background: var(--surface);
      border-top: 1px solid var(--line);
    }
    .mtabs button {
      font-size: 15px;
      font-weight: 600;
      color: var(--text-sub);
    }
    .mtabs button.on {
      color: var(--accent);
    }
    .who {
      display: none;
    }
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 150;
    background: rgba(0, 0, 0, 0.45);
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding-top: 12vh;
  }
  .scrim.lock {
    align-items: center;
    padding: 0;
    background: rgba(0, 0, 0, 0.7);
  }
  .search {
    width: min(560px, calc(100vw - 24px));
    background: var(--surface);
    border-radius: 12px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .sr {
    text-align: left;
    padding: 8px;
    border-radius: 8px;
  }
  .sr:hover,
  .sr:focus {
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }
  .toasts {
    position: fixed;
    top: 56px;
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
    padding: 10px 12px;
    border-radius: 10px;
    background: #1f2937;
    color: #fff;
    font-size: 13px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
  }
  .toast span {
    flex: 1;
  }
  .toast.err {
    background: color-mix(in srgb, var(--danger) 85%, #000);
  }
  .redt {
    color: var(--danger);
  }
  .gap {
    gap: 8px;
  }

  /* ── 운영자 화면 공용 (표는 13px 촘촘하게) ── */
  .adm :global(.head) {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 12px;
  }
  .adm :global(.head h1) {
    font-size: 20px;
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
    padding: 12px 14px;
    border-radius: 10px;
    border: 1px solid var(--line);
    background: var(--surface);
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
    color: var(--text-sub);
    padding: 6px 8px;
    border-bottom: 1px solid var(--line);
    position: sticky;
    top: 0;
    background: var(--bg);
  }
  .adm :global(.tbl td) {
    padding: 5px 8px;
    border-bottom: 1px solid var(--line);
    vertical-align: middle;
  }
  .adm :global(.tbl .r) {
    text-align: right;
  }
  .adm :global(.tblwrap) {
    overflow: auto;
    max-height: calc(100vh - 170px);
  }
  .adm :global(.num) {
    font-variant-numeric: tabular-nums;
  }
  .adm :global(.inp) {
    height: 34px;
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 0 10px;
    background: var(--bg);
    color: var(--text);
    font-size: 14px;
  }
  .adm :global(textarea.inp) {
    height: auto;
  }
  .adm :global(.btn) {
    height: 34px;
    padding: 0 12px;
    border-radius: 8px;
    border: 1px solid var(--line);
    background: var(--surface);
    color: var(--text);
    font-weight: 600;
    white-space: nowrap;
  }
  .adm :global(.btn:disabled) {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .adm :global(.btn.primary) {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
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
    padding: 1px 6px;
    border-radius: 6px;
    font-size: 12px;
    background: var(--line);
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
    padding: 10px 12px;
    border-radius: 10px;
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
    padding: 6px 10px;
    border-radius: 8px;
    border: 1px solid var(--line);
  }
  .adm :global(.seg button.on) {
    background: var(--text);
    color: var(--bg);
  }
  .adm :global(.up) {
    color: var(--up, #e03131);
  }
  .adm :global(.down) {
    color: var(--down, #1c7ed6);
  }
</style>
