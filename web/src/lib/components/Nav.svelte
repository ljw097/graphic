<script lang="ts">
  // 하단 탭(모바일) + 사이드바(노트북 1024px 이상)
  import { page } from '$app/state';
  import { app, powerNow } from '$lib/state.svelte';
  import { gold, won } from '$lib/format';
  import Icon from './Icon.svelte';

  const tabs = [
    { href: '/', name: '홈', icon: 'home', match: (p: string) => p === '/' || p.startsWith('/rank') },
    { href: '/workshop', name: '강화', icon: 'workshop', match: (p: string) => p.startsWith('/workshop') },
    { href: '/market', name: '거래', icon: 'market', match: (p: string) => p.startsWith('/market') },
    { href: '/vault', name: '보관함', icon: 'vault', match: (p: string) => p.startsWith('/vault') },
    { href: '/settings', name: '설정', icon: 'settings', match: (p: string) => p.startsWith('/settings') },
  ];
  const path = $derived(page.url.pathname);
  const active = $derived(tabs.findIndex((t) => t.match(path)));
  const full = $derived(powerNow().power >= 10 && app.event?.phase === 'open');

  function tap(e: MouseEvent, i: number) {
    if (i === active && path === tabs[i].href) {
      e.preventDefault();
      scrollTo({ top: 0, behavior: 'smooth' });
    }
  }
</script>

<nav class="tabs" aria-label="주 메뉴">
  {#each tabs as t, i}
    <a href={t.href} class:on={i === active} aria-current={i === active ? 'page' : undefined} onclick={(e) => tap(e, i)}>
      <span class="ic">
        <Icon name={t.icon} />
        {#if t.icon === 'market' && app.pendingOrders > 0}<span class="badge num">{app.pendingOrders}</span>{/if}
        {#if t.icon === 'workshop' && full}<span class="dot"></span>{/if}
      </span>
      <span class="label">{t.name}</span>
    </a>
  {/each}
  <span class="ind" style:transform="translateX({active * 100}%)" style:opacity={active < 0 ? 0 : 1}><i></i></span>
</nav>

<aside class="side" aria-label="주 메뉴">
  <div class="brand t-headline">그래픽카드<br />강화 거래소</div>
  {#each [...tabs.slice(0, 1), { href: '/rank', name: '순위', icon: 'rank', match: (p: string) => p.startsWith('/rank') }, ...tabs.slice(1)] as t}
    <a href={t.href} class:on={t.href === '/' ? path === '/' : t.match(path)}>
      <Icon name={t.icon} size={20} />
      <span>{t.name}</span>
      {#if t.icon === 'market' && app.pendingOrders > 0}<span class="sbadge num">{app.pendingOrders}</span>{/if}
    </a>
  {/each}
  <div class="me">
    <div class="t-headline">{app.me?.nickname ?? ''}</div>
    <div class="t-caption sub">{app.rank ? `${app.rank.rank}위 / ${app.rank.of}명` : '순위 계산 중'}</div>
    <div class="num t-caption">총자산 {gold(app.bal?.total ?? 0)}</div>
  </div>
</aside>

<style>
  .tabs {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 45;
    display: flex;
    height: calc(56px + var(--safe-b));
    padding-bottom: var(--safe-b);
    background: var(--bg);
    border-top: 1px solid var(--line);
  }
  .tabs a {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    color: var(--text-sub);
    font-size: 11px;
    font-weight: 500;
    transition: color var(--quick);
  }
  .tabs a.on {
    color: var(--text);
  }
  .ic {
    position: relative;
    display: flex;
  }
  .badge {
    position: absolute;
    top: -4px;
    right: -10px;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    border-radius: 8px;
    background: var(--up);
    color: var(--on-color);
    font-size: 10px;
    font-weight: 700;
    line-height: 16px;
    text-align: center;
  }
  .dot {
    position: absolute;
    top: 0;
    right: -3px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--power);
  }
  .ind {
    position: absolute;
    left: 0;
    bottom: calc(4px + var(--safe-b));
    width: 20%;
    display: flex;
    justify-content: center;
    transition: transform var(--quick);
    pointer-events: none;
  }
  .ind i {
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--text);
  }
  .side {
    display: none;
  }
  @media (min-width: 1024px) {
    .tabs {
      display: none;
    }
    .side {
      display: flex;
      flex-direction: column;
      gap: 2px;
      position: fixed;
      top: 0;
      bottom: 0;
      left: 0;
      width: 220px;
      padding: 20px 12px;
      border-right: 1px solid var(--line);
      background: var(--bg);
      z-index: 45;
    }
    .brand {
      padding: 4px 12px 20px;
    }
    .side a {
      display: flex;
      align-items: center;
      gap: 12px;
      height: 44px;
      padding: 0 12px;
      border-radius: 12px;
      color: var(--text-sub);
      font-weight: 600;
    }
    .side a.on {
      background: var(--surface);
      color: var(--text);
    }
    .sbadge {
      margin-left: auto;
      font-size: 12px;
      color: var(--up);
    }
    .me {
      margin-top: auto;
      padding: 12px;
      border-top: 1px solid var(--line);
    }
  }
</style>
