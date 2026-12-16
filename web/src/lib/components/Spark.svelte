<script lang="ts">
  let { data = [], width = 64, height = 24, color = '' }: { data?: number[]; width?: number; height?: number; color?: string } = $props();
  const pts = $derived.by(() => {
    const d = data.filter((x) => x > 0);
    if (d.length < 2) return null;
    const lo = Math.min(...d);
    const hi = Math.max(...d);
    const span = hi - lo || hi * 0.01 || 1;
    return d.map((v, i) => [(i / (d.length - 1)) * (width - 4) + 2, height - 3 - ((v - lo) / span) * (height - 6)] as const);
  });
  const trend = $derived(pts ? (data[data.length - 1] >= data.find((x) => x > 0)! ? 'var(--up)' : 'var(--down)') : 'var(--line)');
</script>

<svg {width} {height} viewBox="0 0 {width} {height}" aria-hidden="true">
  {#if pts}
    <polyline points={pts.map((p) => p.join(',')).join(' ')} fill="none" stroke={color || trend} stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" />
    <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="2" fill={color || trend} />
  {:else}
    <line x1="2" x2={width - 2} y1={height / 2} y2={height / 2} stroke="var(--line)" stroke-dasharray="2 3" />
  {/if}
</svg>
