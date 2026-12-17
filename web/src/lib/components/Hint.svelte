<script lang="ts">
  // 글자 옆 작은 ?: 누르면 쉬운 말 용어 사전의 한 줄 설명
  let { text }: { text: string } = $props();
  let open = $state(false);
  // 말풍선이 화면 밖으로 잘리지 않게: 오른쪽 자리가 모자라면 오른쪽 끝에 맞춘다
  let alignRight = $state(false);
  let btn: HTMLButtonElement | undefined = $state();
  function toggle(e: MouseEvent) {
    e.stopPropagation();
    if (!open && btn) alignRight = btn.getBoundingClientRect().left + 248 > innerWidth - 12;
    open = !open;
  }
</script>

<svelte:window onkeydown={(e) => open && e.key === 'Escape' && (open = false)} />

<span class="hint">
  <button class="q" bind:this={btn} aria-label="도움말" aria-expanded={open} onclick={toggle}>?</button>
  {#if open}
    <span class="bubble t-caption" class:right={alignRight} role="tooltip">{text}</span>
    <button class="close" aria-hidden="true" tabindex="-1" onclick={() => (open = false)}></button>
  {/if}
</span>

<style>
  .hint {
    position: relative;
    display: inline-flex;
    vertical-align: middle;
  }
  .q {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    border: 1px solid var(--line);
    color: var(--text-sub);
    font-size: 11px;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-left: 4px;
  }
  .q::before {
    content: '';
    position: absolute;
    inset: -13px;
  }
  .bubble {
    position: absolute;
    top: 24px;
    left: -8px;
    z-index: 30;
    width: max-content;
    max-width: min(240px, calc(100vw - 32px));
    background: var(--text);
    color: var(--bg);
    padding: 8px 10px;
    border-radius: 10px;
    font-weight: 400;
    white-space: normal;
  }
  .bubble.right {
    left: auto;
    right: -8px;
  }
  .close {
    position: fixed;
    inset: 0;
    z-index: 29;
  }
</style>
