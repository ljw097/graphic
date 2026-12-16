<script lang="ts">
  // 바텀시트: 아래에서 올라오고, 아래로 끌어 닫는다. 노트북에서는 오른쪽 패널로 열린다.
  import type { Snippet } from 'svelte';
  import { fade } from 'svelte/transition';
  let { open = $bindable(false), title = '', children, onclose }: { open?: boolean; title?: string; children: Snippet; onclose?: () => void } = $props();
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
  <div class="sheet" bind:this={panel} tabindex="-1" role="dialog" aria-modal="true" aria-label={title} style:transform={dragY ? `translateY(${dragY}px)` : undefined} class:dragging={dragY > 0}>
    <div class="handle" onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} role="presentation"><span></span></div>
    {#if title}<div class="t-headline title">{title}</div>{/if}
    <div class="body">{@render children()}</div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.4);
    z-index: 60;
  }
  .sheet {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    max-height: 88dvh;
    overflow: auto;
    background: var(--bg);
    border-radius: 20px 20px 0 0;
    box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.08);
    z-index: 61;
    padding: 0 var(--pad) calc(20px + var(--safe-b));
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
