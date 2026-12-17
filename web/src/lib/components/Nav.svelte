<script lang="ts">
  // 하단 탭(모바일) + 사이드바(노트북 1024px 이상)
  import { page } from '$app/state';
  import { app, powerNow, toast } from '$lib/state.svelte';
  import { gold, won } from '$lib/format';
  import Icon from './Icon.svelte';

  // 개장 전(로비)에는 홈이 로비이고, 강화는 잠겨 있다 (전에는 눌러도 로비로 튕겨 돌아왔다)
  const lobby = $derived(app.event?.phase === 'lobby' || app.event?.phase === 'presim');
  const tabs = $derived([
    { href: lobby ? '/lobby' : '/', name: lobby ? '대기실' : '홈', icon: 'home', match: (p: string) => p === '/' || p.startsWith('/lobby') || p.startsWith('/rank') },
    { href: '/workshop', name: '강화', icon: 'workshop', match: (p: string) => p.startsWith('/workshop') },
    { href: '/market', name: '거래', icon: 'market', match: (p: string) => p.startsWith('/market') },
    { href: '/vault', name: '보관함', icon: 'vault', match: (p: string) => p.startsWith('/vault') },
    { href: '/settings', name: '설정', icon: 'settings', match: (p: string) => p.startsWith('/settings') },
  ]);
  const sideTabs = $derived([...tabs.slice(0, 1), { href: '/rank', name: '순위', icon: 'rank', match: (p: string) => p.startsWith('/rank') }, ...tabs.slice(1)]);
  const locked = (icon: string) => lobby && icon === 'workshop';
  const path = $derived(page.url.pathname);
  const active = $derived(tabs.findIndex((t) => t.match(path)));
  const full = $derived(powerNow().power >= 10 && app.event?.phase === 'open');

  // 아이콘 레일(태블릿 가로·휴대전화 가로)은 누르면 220으로 펼친다
  let expanded = $state(false);
  $effect(() => {
    void path;
    expanded = false;
  });
  const itemN = $derived((app.bal?.items?.thermal ?? 0) + (app.bal?.items?.cooler ?? 0));

  function guard(e: MouseEvent, icon: string) {
    if (!locked(icon)) return false;
    e.preventDefault();
    toast('조립·강화는 개장 후에 열려요');
    return true;
  }
  function tap(e: MouseEvent, i: number) {
    if (guard(e, tabs[i].icon)) return;
    if (i === active && path === tabs[i].href) {
      e.preventDefault();
      scrollTo({ top: 0, behavior: 'smooth' });
    }
  }
</script>

<svelte:window onkeydown={(e) => expanded && e.key === 'Escape' && (expanded = false)} />

<nav class="tabs" aria-label="주 메뉴" data-tour="nav">
  <div class="tabsin">
  {#each tabs as t, i}
    <a href={t.href} class:on={i === active} class:locked={locked(t.icon)} aria-current={i === active ? 'page' : undefined} aria-disabled={locked(t.icon) || undefined} data-tour="nav-{t.icon}" onclick={(e) => tap(e, i)}>
      <span class="ic">
        {#if locked(t.icon)}<Icon name="lock" />{:else}<Icon name={t.icon} />{/if}
        {#if t.icon === 'market' && app.pendingOrders > 0}<span class="badge num">{app.pendingOrders}</span>{/if}
        {#if t.icon === 'workshop' && full}<span class="dot"></span>{/if}
        {#if t.icon === 'vault' && app.vaultBadge}{#key app.vaultBadge.id}<span class="badge pop num" data-vault-target>+{app.vaultBadge.n}</span>{/key}{/if}
      </span>
      <span class="label">{t.name}</span>
    </a>
  {/each}
  <span class="ind" style:transform="translateX({active * 100}%)" style:opacity={active < 0 ? 0 : 1}><i></i></span>
  </div>
</nav>

<!-- 레일을 펼쳤을 때: 가림막을 누르면 접힌다 -->
{#if expanded}<button class="railscrim" aria-label="메뉴 접기" tabindex="-1" onclick={() => (expanded = false)}></button>{/if}
<aside class="side" class:expanded aria-label="주 메뉴" data-tour="nav">
  <button class="railtoggle" onclick={() => (expanded = !expanded)} aria-label={expanded ? '메뉴 접기' : '메뉴 펼치기'} aria-expanded={expanded}>
    <Icon name={expanded ? 'back' : 'chev'} size={18} />
  </button>
  <div class="brand t-headline">그래픽카드<br />강화 거래소</div>
  {#each sideTabs as t}
    <a href={t.href} class:on={t.icon === 'home' ? path === '/' || path.startsWith('/lobby') : t.match(path)} class:locked={locked(t.icon)} aria-disabled={locked(t.icon) || undefined} data-tour="nav-{t.icon}" title={t.name} onclick={(e) => guard(e, t.icon)}>
      {#if locked(t.icon)}<Icon name="lock" size={20} />{:else}<Icon name={t.icon} size={20} />{/if}
      <span class="lbl">{t.name}</span>
      {#if t.icon === 'market' && app.pendingOrders > 0}<span class="sbadge num">{app.pendingOrders}</span>{/if}
    </a>
  {/each}
  <div class="me">
    <div class="t-headline">{app.me?.nickname ?? ''}</div>
    <div class="t-caption sub">{app.rank ? `${app.rank.rank}위 / ${app.rank.of}명` : '순위 계산 중'}</div>
    <div class="num t-caption">총자산 {gold(app.bal?.total ?? 0)}</div>
    {#if itemN}<div class="t-caption sub">아이템 {itemN}개</div>{/if}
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
  /* 태블릿 세로처럼 넓은 화면에서도 탭 묶음은 가운데 560 안에 (전에는 1000px 넘게 퍼졌다) */
  .tabsin {
    position: relative;
    display: flex;
    width: 100%;
    max-width: 560px;
    margin: 0 auto;
  }
  .tabs a.locked,
  .side a.locked {
    opacity: 0.55;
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
    bottom: 4px;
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
  .pop {
    animation: pop 0.45s cubic-bezier(0.22, 1, 0.36, 1);
  }
  @keyframes pop {
    0% {
      transform: scale(0.4);
    }
    60% {
      transform: scale(1.3);
    }
  }
  .side {
    display: none;
  }
  .railtoggle {
    display: none;
  }
  .railscrim {
    position: fixed;
    inset: 0;
    z-index: 44;
    background: var(--scrim);
    animation: fade var(--quick);
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  @media (hover: hover) {
    .side a:not(.on):hover {
      background: color-mix(in srgb, var(--surface) 60%, transparent);
      color: var(--text);
    }
  }
  /* 왼쪽 메뉴: 태블릿 가로·작은 노트북·휴대전화 가로는 아이콘 레일, PC(1280 이상)는 220 사이드바 */
  @media (min-width: 1024px), (orientation: landscape) and (max-height: 499px) {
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
      width: var(--nav-w);
      padding: 20px 12px;
      border-right: 1px solid var(--line);
      background: var(--bg);
      z-index: 45;
      overflow-y: auto;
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
      white-space: nowrap;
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
  @media (max-width: 1279px) {
    .side:not(.expanded) {
      padding: 12px 8px;
      align-items: center;
    }
    .side:not(.expanded) .brand,
    .side:not(.expanded) .me,
    .side:not(.expanded) .lbl {
      display: none;
    }
    .side:not(.expanded) a {
      justify-content: center;
      padding: 0;
      width: 44px;
      position: relative;
    }
    .side:not(.expanded) .sbadge {
      position: absolute;
      top: 2px;
      right: 0;
    }
    .side.expanded {
      width: 220px;
      box-shadow: var(--shadow-modal);
    }
    .railtoggle {
      display: flex;
      align-items: center;
      justify-content: center;
      height: 36px;
      width: 44px;
      margin-bottom: 8px;
      border-radius: 10px;
      color: var(--text-sub);
    }
  }
  @media (orientation: landscape) and (max-height: 499px) {
    .side a {
      height: 38px;
    }
  }
</style>
