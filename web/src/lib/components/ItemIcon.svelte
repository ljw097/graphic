<script lang="ts">
  // 아이템 아이콘: 그리스(주사기형 튜브, 하늘색) · 쿨러(팬, 파랑) · 부품 조각(기판 조각, 회색)
  let { id, size = 24, spin = false }: { id: 'thermal' | 'cooler' | 'scrap'; size?: number; spin?: boolean } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class:spin>
  {#if id === 'thermal'}
    <g stroke="var(--i-thermal)">
      <path d="M5 19l3-3M8 16l8-8 3 3-8 8zM16 8l2-2 3 3-2 2" />
      <path d="M11 13l2 2" />
    </g>
    <path d="M9.5 15.5l6-6 1.5 1.5-6 6z" fill="var(--i-thermal)" opacity="0.35" />
  {:else if id === 'cooler'}
    <g stroke="var(--i-cooler)">
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <circle cx="12" cy="12" r="1.6" />
      <path d="M12 10.4c0-3 1-4.6 3-4.6M13.6 12c3 0 4.6 1 4.6 3M12 13.6c0 3-1 4.6-3 4.6M10.4 12c-3 0-4.6-1-4.6-3" />
    </g>
  {:else}
    <g stroke="var(--i-scrap)">
      <path d="M4 7l7-3 9 4-2 9-8 3-6-5z" />
      <path d="M8 9h4v4M14 11h3M10 16v-3" />
    </g>
  {/if}
</svg>

<style>
  .spin {
    animation: spin 1.2s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .spin {
      animation: none;
    }
  }
</style>
