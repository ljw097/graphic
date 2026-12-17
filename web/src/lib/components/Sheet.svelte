<script lang="ts">
  // 바텀시트: 아래에서 올라오고, 아래로 끌어 닫는다. 노트북에서는 오른쪽 패널로 열린다.
  import type { Snippet } from 'svelte';
  import { fade } from 'svelte/transition';
  // footer: 시트 아래에 고정되는 영역(총액 + 확정 버튼). 나머지만 스크롤하고, 키보드가 올라오면 그 위에 붙는다.
  let {
    open = $bindable(false),
    title = '',
    children,
    footer,
    onclose,
  }: { open?: boolean; title?: string; children: Snippet; footer?: Snippet; onclose?: () => void } = $props();
  let kb = $state(0);
  $effect(() => {
    if (!open || typeof visualViewport === 'undefined' || !visualViewport) return;
    const vv = visualViewport;
    const on = () => (kb = Math.max(0, innerHeight - vv.height - vv.offsetTop));
    vv.addEventListener('resize', on);
    vv.addEventListener('scroll', on);
    on();
    return () => {
      vv.removeEventListener('resize', on);
      vv.removeEventListener('scroll', on);
      kb = 0;
    };
  });
  let dragY = $state(0);
  let startY = 0;
  let dragging = false;
  let panel: HTMLDivElement | undefined = $state();

  function close() {
    open = false;
    onclose?.();
  }
  function down(e: PointerEvent) {
    dragging = true;
    startY = e.clientY;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (!dragging) return;
    dragY = Math.max(0, e.clientY - startY);
  }
  function up() {
    if (!dragging) return;
    dragging = false;
    if (dragY > 100) close();
    dragY = 0;
  }
  $effect(() => {
    if (open) {
      const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
      addEventListener('keydown', onKey);
      panel?.focus();
      return () => removeEventListener('keydown', onKey);
    }
  });
</script>

{#if open}
  <div class="scrim" transition:fade={{ duration: 200 }} onclick={close} aria-hidden="true"></div>
  <div class="sheet" bind:this={panel} tabindex="-1" role="dialog" aria-modal="true" aria-label={title} style:transform={dragY ? `translateY(${dragY}px)` : undefined} style:bottom={kb ? `${kb}px` : undefined} style:max-height={kb ? `calc(${innerHeight - kb}px - 12px)` : undefined} class:dragging={dragY > 0}>
    <div class="handle" onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} role="presentation"><span></span></div>
    {#if title}<div class="t-headline title">{title}</div>{/if}
    <div class="body">{@render children()}</div>
    {#if footer}<div class="foot">{@render footer()}</div>{/if}
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: var(--scrim);
    z-index: 60;
  }
  .sheet {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    max-height: 88dvh;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    border-radius: 20px 20px 0 0;
    box-shadow: var(--shadow-sheet);
    z-index: 61;
    padding: 0 var(--pad) calc(12px + var(--safe-b));
    animation: rise 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
    outline: none;
    transition: transform 0.2s;
    max-width: 560px;
    margin: 0 auto;
  }
  .sheet.dragging {
    transition: none;
  }
  @keyframes rise {
    from {
      transform: translateY(100%);
    }
  }
  .handle {
    display: flex;
    justify-content: center;
    padding: 10px 0 12px;
    touch-action: none;
    cursor: grab;
    position: sticky;
    top: 0;
    background: var(--bg);
  }
  .handle span {
    width: 36px;
    height: 4px;
    border-radius: 2px;
    background: var(--line);
  }
  .title {
    margin-bottom: 12px;
    flex: none;
  }
  .handle {
    flex: none;
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    padding-bottom: 8px;
  }
  .foot {
    flex: none;
    padding-top: 10px;
    border-top: 1px solid var(--line);
    background: var(--bg);
  }
  @media (min-width: 1024px) {
    .sheet {
      left: auto;
      right: 0;
      top: 0;
      bottom: 0;
      max-height: none;
      width: 400px;
      max-width: none;
      border-radius: 0;
      border-left: 1px solid var(--line);
      animation: slide 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
      padding-top: 16px;
    }
    .handle {
      display: none;
    }
    @keyframes slide {
      from {
        transform: translateX(100%);
      }
    }
  }
</style>
