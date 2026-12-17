<script lang="ts">
  import '../app.css';
  import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { goto, afterNavigate } from '$app/navigation';
  import { noteNavigation } from '$lib/back';
  import Tour from '$lib/components/Tour.svelte';
  import { api } from '$lib/api';
  import { app, syncTime, loadEvent } from '$lib/state.svelte';
  import { applyPrefs } from '$lib/settings.svelte';
  import { onVisibility } from '$lib/live';
  import { bootSession } from '$lib/session';
  import { loadCustomSprites } from '$lib/pixel/sprites.svelte';
  import TopBar from '$lib/components/TopBar.svelte';
  import Nav from '$lib/components/Nav.svelte';
  import Overlays from '$lib/components/Overlays.svelte';
  import MacroGuard from '$lib/components/MacroGuard.svelte';
  import SuspendedScreen from '$lib/components/SuspendedScreen.svelte';
  import HourBox from '$lib/components/HourBox.svelte';

  let { children } = $props();
  let scrolled = $state(false);
  const path = $derived(page.url.pathname);
  // 같은 화면 종류(예: 거래 상세 +7 → +8) 안에서는 다시 그리지 않고 데이터만 바꾼다 (A6)
  const routeKey = $derived(page.route.id ?? path);
  // 운영자 화면은 참가자 세션·하단 탭·단계별 자동 이동과 무관하게 따로 돈다
  const isAdmin = $derived(path === '/admin' || path.startsWith('/admin/'));
  // 로비에도 메뉴를 보인다 (메뉴가 없어 설정·순위로 갈 길이 없었다)
  const bare = $derived(path.startsWith('/login') || path.startsWith('/result'));
  afterNavigate(({ from }) => noteNavigation(from));
  const tabRoots = ['/', '/lobby', '/workshop', '/market', '/vault', '/settings'];
  const isSub = $derived(!tabRoots.includes(path));
  // 탭 제목: 화면이 바뀌면 화면 낭독기도 이 제목을 읽는다
  const NAMES: [string, string][] = [
    ['/market/orders', '내 주문'],
    ['/market/', '시세'],
    ['/market', '거래'],
    ['/workshop', '강화'],
    ['/vault', '보관함'],
    ['/settings', '설정'],
    ['/rank', '순위'],
    ['/result', '결과'],
    ['/lobby', '개장 대기'],
    ['/login', '입장'],
    ['/verify', '결과 검증'],
  ];
  const pageTitle = $derived.by(() => {
    const name = path === '/' ? '홈' : NAMES.find(([p]) => path.startsWith(p))?.[1];
    return name ? `${name} · 그래픽카드 강화 거래소` : '그래픽카드 강화 거래소';
  });

  function route() {
    if (!app.ready || isAdmin || app.suspended) return;
    const ph = app.event?.phase;
    if (!app.authed) {
      if (!path.startsWith('/login')) goto('/login', { replaceState: true });
      return;
    }
    if (path.startsWith('/login')) return goto(ph === 'closed' ? '/result' : ph === 'lobby' ? '/lobby' : '/', { replaceState: true });
    if (ph === 'closed' && !['/result', '/vault', '/rank', '/settings', '/verify'].some((p) => path.startsWith(p))) return goto('/result', { replaceState: true });
    if (ph === 'lobby' && !['/lobby', '/market', '/settings', '/rank', '/vault'].some((p) => path.startsWith(p))) return goto('/lobby', { replaceState: true });
    if ((ph === 'open' || ph === 'closing') && (path.startsWith('/lobby') || path.startsWith('/result'))) return goto('/', { replaceState: true });
  }

  $effect(() => {
    void path;
    void app.event?.phase;
    void app.authed;
    route();
  });

  onMount(() => {
    applyPrefs();
    if (isAdmin) {
      app.ready = true;
      return;
    }
    loadCustomSprites();
    const tick = setInterval(() => (app.now = Date.now()), 1000);
    const resync = setInterval(() => {
      syncTime().catch(() => {});
      loadEvent().catch(() => {});
    }, 5 * 60_000);
    const onScroll = () => (scrolled = scrollY > 4);
    addEventListener('scroll', onScroll, { passive: true });
    const onVis = () => onVisibility(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVis);
    (async () => {
      await Promise.allSettled([syncTime(), loadEvent(), api('/event/rules', { auth: false }).then((r) => (app.rules = r))]);
      try {
        await bootSession();
      } catch {
        app.authed = false;
      }
      app.ready = true;
      route();
    })();
    return () => {
      clearInterval(tick);
      clearInterval(resync);
      removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', onVis);
    };
  });

  // 작업실에서는 화면 꺼짐 방지
  let wake: any = null;
  $effect(() => {
    if (path.startsWith('/workshop') && 'wakeLock' in navigator) {
      (navigator as any).wakeLock
        .request('screen')
        .then((w: any) => (wake = w))
        .catch(() => {});
      return () => {
        wake?.release?.();
        wake = null;
      };
    }
  });
</script>

<svelte:head>{#if !isAdmin}<title>{pageTitle}</title>{/if}</svelte:head>

{#if isAdmin}
  {@render children()}
{:else if !app.ready}
  <div class="splash"><div class="skeleton" style="width:120px;height:20px"></div></div>
{:else}
  <div class="shell" class:bare class:offline={!app.connected && app.authed}>
    {#if !bare}<TopBar {scrolled} />{/if}
    {#if app.event?.halted}<div class="halt t-caption">시장 점검 중이에요 · 잠시만 기다려 주세요</div>{/if}
    <main class="main" class:withnav={!bare}>
      {#key routeKey}
        <div class="view" class:subpage={isSub}>{#if app.authed || path.startsWith('/login') || path.startsWith('/verify')}{@render children()}{/if}</div>
      {/key}
    </main>
    {#if !bare}<Nav />{/if}
  </div>
  <Overlays />
  <MacroGuard />
  {#if app.authed && !bare}<HourBox />{/if}
  {#if app.authed && !bare && !app.suspended}<Tour />{/if}
{/if}
{#if app.suspended && !isAdmin}<SuspendedScreen />{/if}

<style>
  .splash {
    height: 100dvh;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .shell:not(.bare) {
    padding-left: var(--nav-w);
  }
  .main {
    max-width: var(--col-max);
    margin: 0 auto;
  }
  .main.withnav {
    padding-bottom: calc(var(--nav-b) + 16px + var(--safe-b));
  }
  .view {
    animation: fadein 0.12s ease-out;
  }
  .view.subpage {
    animation: slidein 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  @keyframes fadein {
    from {
      opacity: 0;
    }
  }
  @keyframes slidein {
    from {
      transform: translateX(24px);
      opacity: 0;
    }
  }
  .offline :global(.needs-net) {
    opacity: 0.5;
    pointer-events: none;
  }
  .halt {
    position: sticky;
    top: calc(var(--top-h) + var(--safe-t));
    z-index: 38;
    background: var(--warn);
    color: var(--on-warn);
    text-align: center;
    padding: 6px;
    font-weight: 600;
  }
  @media (min-width: 1024px) {
    .main.withnav {
      padding-bottom: 24px;
    }
  }
</style>
