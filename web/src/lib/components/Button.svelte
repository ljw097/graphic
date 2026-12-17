<script lang="ts">
  // PrimaryButton(높이 52) / GhostButton(높이 44)
  import type { Snippet } from 'svelte';
  import { haptic } from '$lib/haptics';
  let {
    kind = 'accent',
    ghost = false,
    busy = false,
    disabled = false,
    small = false,
    onclick,
    children,
    type = 'button',
    label,
  }: {
    kind?: 'accent' | 'up' | 'down' | 'danger' | 'surface';
    ghost?: boolean;
    busy?: boolean;
    disabled?: boolean;
    small?: boolean;
    onclick?: (e: MouseEvent) => void;
    children: Snippet;
    type?: 'button' | 'submit';
    label?: string;
  } = $props();
</script>

<button
  {type}
  class="btn {kind}"
  class:ghost
  class:small
  class:busy
  disabled={disabled || busy}
  aria-busy={busy}
  aria-label={label}
  onclick={(e) => {
    haptic(10);
    onclick?.(e);
  }}
>
  {#if busy}
    <span class="dots"><i class="calm"></i><i class="calm"></i><i class="calm"></i></span>
  {:else}
    {@render children()}
  {/if}
</button>

<style>
  .btn {
    width: 100%;
    height: 52px;
    border-radius: var(--r-btn);
    font-size: 17px;
    font-weight: 600;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 0 16px;
    transition:
      transform var(--instant),
      opacity var(--quick),
      background var(--quick);
    line-height: 1.2;
    text-align: center;
    white-space: nowrap;
    overflow: hidden;
    min-width: 0;
  }
  @media (max-width: 374px) {
    .btn {
      font-size: 15px;
      padding: 0 10px;
    }
  }
  .btn:active:not(:disabled) {
    transform: scale(0.97);
  }
  .btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .btn.busy:disabled {
    opacity: 1;
  }
  .accent {
    background: var(--accent);
    color: var(--accent-fg);
  }
  .up {
    background: var(--up);
    color: var(--on-color);
  }
  .down {
    background: var(--down);
    color: var(--on-color);
  }
  .danger {
    background: var(--danger);
    color: var(--on-color);
  }
  .surface {
    background: var(--surface);
    color: var(--text);
  }
  .ghost {
    height: 44px;
    background: var(--bg);
    color: var(--text);
    border: 1px solid var(--line);
    font-size: 15px;
  }
  .small {
    height: 36px;
    font-size: 14px;
    border-radius: 10px;
  }
  .dots {
    display: inline-flex;
    gap: 5px;
  }
  .dots i {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: currentColor;
    animation: dot 0.9s infinite ease-in-out;
  }
  .dots i:nth-child(2) {
    animation-delay: 0.15s;
  }
  .dots i:nth-child(3) {
    animation-delay: 0.3s;
  }
  /* 움직임 줄이기: 튀어 오르지 않고 제자리에서 깜빡인다 */
  @media (prefers-reduced-motion: reduce) {
    :global(:root:not([data-reduce='0'])) .dots i {
      animation-name: dot-calm;
    }
  }
  :global(:root[data-reduce='1']) .dots i {
    animation-name: dot-calm;
  }
  @keyframes dot-calm {
    0%,
    100% {
      opacity: 0.25;
    }
    50% {
      opacity: 1;
    }
  }
  @keyframes dot {
    0%,
    100% {
      opacity: 0.25;
      transform: translateY(0);
    }
    50% {
      opacity: 1;
      transform: translateY(-3px);
    }
  }
</style>
