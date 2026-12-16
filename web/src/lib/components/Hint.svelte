<script lang="ts">
  // 글자 옆 작은 ?: 누르면 쉬운 말 용어 사전의 한 줄 설명
  let { text }: { text: string } = $props();
  let open = $state(false);
</script>

<span class="hint">
  <button class="q" aria-label="도움말" aria-expanded={open} onclick={(e) => { e.stopPropagation(); open = !open; }}>?</button>
  {#if open}
    <span class="bubble t-caption" role="tooltip">{text}</span>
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
    max-width: 240px;
    background: var(--text);
    color: var(--bg);
    padding: 8px 10px;
    border-radius: 10px;
    font-weight: 400;
    white-space: normal;
  }
  .close {
    position: fixed;
    inset: 0;
    z-index: 29;
  }
</style>
