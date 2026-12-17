<script lang="ts">
  // 정각 상자: 화면 아래에서 올라와 멈춤 → 누르면 뚜껑이 열리고 500 G → 아이템 순서로 튀어나옴.
  // 10초 뒤 저절로 열리고, 강화 연출 중에는 끝날 때까지 도착을 미룬다.
  import { app } from '$lib/state.svelte';
  import { api } from '$lib/api';
  import { gold, ITEM_NAMES } from '$lib/format';
  import { prefs, reduced } from '$lib/settings.svelte';
  import ItemIcon from './ItemIcon.svelte';
  import Icon from './Icon.svelte';

  let opened = $state(false);
  let stage = $state(0); // 0 닫힘 · 1 뚜껑 · 2 골드 · 3 아이템
  let timers: ReturnType<typeof setTimeout>[] = [];
  const box = $derived(app.box);
  const show = $derived(!!box && !app.fxBusy);
  const quick = $derived(prefs.enhanceFx !== 'full' || reduced());

  $effect(() => {
    if (!show) return;
    opened = false;
    stage = 0;
    const t = setTimeout(open, 10_000);
    return () => clearTimeout(t);
  });

  function open() {
    if (opened || !box) return;
    opened = true;
    api('/bonus/open', { method: 'POST' }).catch(() => {});
    app.goldDelta = { id: Date.now(), amount: box.gold };
    const step = quick ? 0 : 300;
    stage = 1;
    timers.push(setTimeout(() => (stage = 2), step));
    timers.push(setTimeout(() => (stage = 3), step * 2));
    timers.push(setTimeout(close, step * 2 + 2600));
  }
  function close() {
    timers.forEach(clearTimeout);
    timers = [];
    app.box = null;
  }
</script>

{#if show && box}
  <div class="wrap">
    <button class="boxcard" class:open={stage > 0} class:cool={box.item === 'cooler' && stage >= 3} onclick={() => (opened ? close() : open())} aria-label={opened ? '정각 상자 닫기' : '정각 상자 열기'}>
      <div class="lid"><Icon name="box" size={36} /></div>
      <div class="txt">
        {#if stage === 0}
          <div class="t-headline">정각 상자가 왔어요</div>
          <div class="t-caption sub">눌러서 열기 · 10초 뒤 저절로 열려요</div>
        {:else}
          <div class="items">
            {#if stage >= 2}<span class="pop num t-headline">+{gold(box.gold)}</span>{/if}
            {#if stage >= 3 && box.item}<span class="pop it"><ItemIcon id={box.item} size={22} /> {ITEM_NAMES[box.item]} 1개</span>{/if}
          </div>
        {/if}
      </div>
    </button>
  </div>
{/if}

<style>
  .wrap {
    position: fixed;
    left: var(--nav-w);
    right: 0;
    bottom: calc(var(--nav-b) + var(--safe-b) + 12px);
    z-index: 70;
    display: flex;
    justify-content: center;
    padding: 0 16px;
    pointer-events: none;
  }
  .boxcard {
    pointer-events: auto;
    width: 100%;
    max-width: 420px;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 14px 16px;
    border-radius: 18px;
    background: var(--bg);
    border: 1px solid var(--line);
    box-shadow: var(--shadow-modal);
    text-align: left;
    animation: rise var(--standard);
  }
  .boxcard.cool {
    border-color: var(--i-cooler);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--i-cooler) 30%, transparent), var(--shadow-modal);
  }
  .lid {
    width: 52px;
    height: 52px;
    border-radius: 14px;
    background: var(--surface);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--warn-ink);
    transition: transform var(--standard);
  }
  .open .lid {
    transform: translateY(-4px) rotate(-8deg);
  }
  .items {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
  }
  .it {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    font-weight: 700;
  }
  .pop {
    animation: pop var(--emphasis);
  }
  @keyframes rise {
    from {
      transform: translateY(120%);
      opacity: 0;
    }
  }
  @keyframes pop {
    0% {
      transform: translateY(8px) scale(0.6);
      opacity: 0;
    }
    60% {
      transform: translateY(-4px) scale(1.1);
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .boxcard,
    .pop {
      animation: none;
    }
  }
</style>
