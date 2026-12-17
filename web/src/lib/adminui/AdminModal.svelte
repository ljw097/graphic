<script lang="ts">
  // 운영 화면의 보조 화면 창. 안의 화면이 제목(h1)을 갖고, 창은 닫기·초점·Esc 만 맡는다.
  import type { Snippet } from 'svelte';
  import { adm } from './store.svelte';
  let { title, onclose, children }: { title: string; onclose: () => void; children: Snippet } = $props();
  let panel = $state<HTMLDivElement | null>(null);
  let back: HTMLElement | null = null;

  $effect(() => {
    if (!panel) return;
    back = document.activeElement as HTMLElement | null;
    panel.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
      back?.focus?.();
    };
  });

  function keys(e: KeyboardEvent) {
    // 확인 창이 떠 있으면 그쪽이 키를 받는다
    if (adm.confirm) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      onclose();
      return;
    }
    if (e.key !== 'Tab' || !panel) return;
    const f = [...panel.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]')].filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey && i <= 0) {
      e.preventDefault();
      f[f.length - 1].focus();
    } else if (!e.shiftKey && (i === -1 || i === f.length - 1)) {
      e.preventDefault();
      f[0].focus();
    }
  }
</script>

<div class="scrim" role="presentation" onclick={onclose}>
  <div class="panel" role="dialog" aria-modal="true" aria-label={title} tabindex="-1" bind:this={panel} onclick={(e) => e.stopPropagation()} onkeydown={keys}>
    <button class="close" aria-label="{title} 닫기" onclick={onclose}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
    </button>
    {@render children()}
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 120;
    background: var(--scrim-strong);
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding: 6vh 16px 16px;
    overflow-y: auto;
    animation: fade 0.16s ease-out;
  }
  .panel {
    position: relative;
    /* 안의 화면 크기에 맞춘다: 설정 몇 칸은 좁게, 표는 넓게 */
    width: max-content;
    min-width: min(600px, 100%);
    max-width: min(1120px, 100%);
    background: var(--bg);
    border-radius: 16px;
    padding: 20px 24px 24px;
    box-shadow: var(--shadow-modal);
    animation: rise 0.2s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .panel:focus {
    outline: none;
  }
  /* 안쪽 화면의 제목 줄이 닫기 단추와 겹치지 않게 */
  .panel :global(.head) {
    padding-right: 44px;
  }
  .panel :global(.tblwrap) {
    max-height: 62vh;
  }
  .close {
    position: absolute;
    top: 14px;
    right: 14px;
    width: 36px;
    height: 36px;
    display: grid;
    place-items: center;
    border-radius: 10px;
    color: var(--text-sub);
  }
  .close:hover {
    background: var(--soft);
    color: var(--text);
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
  }
  @media (max-width: 900px) {
    .scrim {
      padding: 0;
      align-items: stretch;
    }
    .panel {
      width: 100%;
      border-radius: 0;
      min-height: 100%;
      padding: 16px 14px 28px;
    }
  }
</style>
