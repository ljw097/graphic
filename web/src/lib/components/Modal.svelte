<script lang="ts">
  // 가운데 확인 창: 되돌릴 수 없는 동작 직전에 한 번 더 확인받는다.
  // Esc·바깥 누르기·취소 버튼은 모두 '그만두기'로 처리한다.
  import type { Snippet } from 'svelte';
  import { fade, scale } from 'svelte/transition';
  import Button from './Button.svelte';
  let {
    open = $bindable(false),
    title,
    tone = 'warn',
    confirmText = '계속할게요',
    cancelText = '그만둘래요',
    confirmKind = 'accent',
    busy = false,
    onconfirm,
    oncancel,
    children,
    icon,
    actions,
  }: {
    open?: boolean;
    title: string;
    tone?: 'warn' | 'danger' | 'info';
    confirmText?: string;
    cancelText?: string;
    confirmKind?: 'accent' | 'up' | 'down' | 'danger' | 'surface';
    busy?: boolean;
    onconfirm?: () => void;
    oncancel?: () => void;
    children: Snippet;
    /** 제목 앞 아이콘 (없으면 ! · i 동그라미) */
    icon?: Snippet;
    /** 아래 버튼 줄을 직접 그릴 때 (선택 창 등) */
    actions?: Snippet;
  } = $props();

  let box: HTMLDivElement | undefined = $state();
  let prevFocus: Element | null = null;

  function cancel() {
    if (busy) return;
    open = false;
    oncancel?.();
  }

  $effect(() => {
    if (!open) return;
    prevFocus = document.activeElement;
    // 실수로 확인되지 않게 '그만두기'에 먼저 초점을 둔다
    queueMicrotask(() => (box?.querySelector<HTMLButtonElement>('.actions .cancel button') ?? box?.querySelector<HTMLButtonElement>('.actions button:not([disabled])'))?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        cancel();
      } else if (e.key === 'Tab' && box) {
        const els = [...box.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [href]')];
        if (!els.length) return;
        const first = els[0];
        const last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    addEventListener('keydown', onKey, true);
    return () => {
      removeEventListener('keydown', onKey, true);
      (prevFocus as HTMLElement | null)?.focus?.();
    };
  });
</script>

{#if open}
  <div class="scrim" transition:fade={{ duration: 150 }} onclick={cancel} aria-hidden="true"></div>
  <div class="wrap" role="presentation">
    <div class="modal {tone}" bind:this={box} role="alertdialog" aria-modal="true" aria-labelledby="modal-title" transition:scale={{ duration: 160, start: 0.94 }}>
      <div class="head">
        {#if icon}<span class="cicon" aria-hidden="true">{@render icon()}</span>{:else}<span class="icon" aria-hidden="true">{tone === 'info' ? 'i' : '!'}</span>{/if}
        <h2 id="modal-title" class="t-headline">{title}</h2>
      </div>
      <div class="body t-body">{@render children()}</div>
      {#if actions}
        <div class="actions custom">{@render actions()}</div>
      {:else}
        <div class="actions">
          <span class="cancel"><Button ghost onclick={cancel} disabled={busy}>{cancelText}</Button></span>
          <Button kind={confirmKind} {busy} onclick={() => onconfirm?.()}>{confirmText}</Button>
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: var(--scrim-strong);
    z-index: 80;
  }
  .wrap {
    position: fixed;
    inset: 0;
    z-index: 81;
    display: grid;
    place-items: center;
    padding: 20px;
    pointer-events: none;
  }
  .modal {
    pointer-events: auto;
    width: min(400px, 100%);
    max-height: calc(100dvh - 40px);
    overflow: auto;
    background: var(--bg);
    border-radius: 20px;
    padding: 20px;
    box-shadow: var(--shadow-modal);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 12px;
  }
  h2 {
    margin: 0;
  }
  .icon {
    flex: none;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font-weight: 800;
    color: var(--on-warn);
    background: var(--warn);
  }
  .danger .icon {
    background: var(--danger);
    color: var(--on-color);
  }
  .info .icon {
    background: var(--accent);
    color: var(--accent-fg);
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .actions {
    display: grid;
    grid-template-columns: 1fr 1.4fr;
    gap: 8px;
    margin-top: 18px;
  }
  .actions.custom {
    display: flex;
    flex-direction: column;
  }
  .cicon {
    flex: none;
    display: grid;
    place-items: center;
  }
  .actions > :global(*),
  .cancel :global(button) {
    width: 100%;
  }
</style>
