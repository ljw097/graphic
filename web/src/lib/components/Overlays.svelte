<script lang="ts">
  // 토스트(동시에 1개) + 전체 소식 띠
  import { app } from '$lib/state.svelte';
  import { gradeColor } from '$lib/format';
  import { prefs } from '$lib/settings.svelte';

  let current = $state<{ text: string; kind: string; level?: number; key: number; dur: number } | null>(null);
  let k = 0;
  let timer: ReturnType<typeof setTimeout>;
  $effect(() => {
    // 강화 연출 중에는 보류했다가 끝난 뒤 표시
    if (current || app.holdFeed || !app.feedQueue.length) return;
    const [next, ...rest] = app.feedQueue;
    app.feedQueue = rest;
    const dur = next.level === 20 ? 10_000 : 4000;
    current = { text: next.text, kind: next.kind, level: next.level, key: ++k, dur };
    clearTimeout(timer);
    timer = setTimeout(() => (current = null), dur);
  });
  void prefs;
</script>

{#if app.toast}
  {#key app.toast.id}
    <div class="toast {app.toast.kind}" role="status" aria-live="polite">{app.toast.text}</div>
  {/key}
{/if}

{#if current}
  {#key current.key}
    <div class="feed {current.kind}" style:--c={current.level ? gradeColor(current.level) : 'var(--text)'} role="status">
      <span class="txt" style:animation-duration="{current.dur}ms">{current.text}</span>
    </div>
  {/key}
{/if}

<style>
  /* 상단 바 바로 아래, 메뉴(레일·사이드바)를 뺀 본문 가운데 (전에는 52px 고정 · 창 가운데라 휴대전화 가로·PC에서 어긋났다) */
  .toast {
    position: fixed;
    top: calc(var(--top-h) + var(--safe-t) + 8px);
    left: calc(50% + var(--nav-w) / 2);
    transform: translateX(-50%);
    z-index: 80;
    max-width: calc(100vw - var(--nav-w) - 40px);
    padding: 10px 16px;
    width: max-content;
    border-radius: 18px;
    background: var(--text);
    color: var(--bg);
    font-size: 14px;
    font-weight: 600;
    text-align: center;
    word-break: keep-all;
    animation:
      drop 0.28s cubic-bezier(0.2, 0.8, 0.2, 1),
      out 0.3s 2.1s forwards;
  }
  .toast.error {
    background: var(--danger);
    color: var(--on-color);
  }
  @keyframes drop {
    from {
      transform: translate(-50%, -20px);
      opacity: 0;
    }
  }
  @keyframes out {
    to {
      opacity: 0;
      transform: translate(-50%, -10px);
    }
  }
  .feed {
    position: fixed;
    top: calc(var(--top-h) + var(--safe-t));
    left: var(--nav-w);
    right: 0;
    height: 32px;
    z-index: 39;
    background: color-mix(in srgb, var(--c) 10%, var(--bg));
    border-bottom: 1px solid color-mix(in srgb, var(--c) 30%, var(--line));
    overflow: hidden;
    display: flex;
    align-items: center;
    font-size: 13px;
    font-weight: 600;
    color: color-mix(in srgb, var(--c) 60%, var(--text));
    /* 띠가 떠 있는 동안에도 아래 버튼(뒤로 등)을 누를 수 있게 */
    pointer-events: none;
  }
  .feed.rumor {
    --c: var(--warn-ink) !important;
  }
  .txt {
    white-space: nowrap;
    padding: 0 var(--pad);
    animation: slidein ease-out forwards;
  }
  @keyframes slidein {
    0% {
      transform: translateX(100vw);
    }
    12% {
      transform: translateX(0);
    }
    92% {
      transform: translateX(0);
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
  }
</style>
