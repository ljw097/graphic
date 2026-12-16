<script lang="ts">
  // 봉 차트 + 아래 거래량 막대 (전문가 보기)
  import { won, clock } from '$lib/format';
  let { candles = [], height = 220 }: { candles?: { t: number; o: number; h: number; l: number; c: number; v: number }[]; height?: number } = $props();
  let width = $state(320);
  let hover = $state<number | null>(null);
  const volH = 40;
  const view = $derived.by(() => {
    const n = Math.max(10, Math.floor(width / 7));
    const cs = candles.slice(-n);
    if (!cs.length) return null;
    let lo = Infinity;
    let hi = -Infinity;
    let vmax = 1;
    for (const c of cs) {
      lo = Math.min(lo, c.l);
      hi = Math.max(hi, c.h);
      vmax = Math.max(vmax, c.v);
    }
    const span = hi - lo || hi * 0.02 || 1;
    lo -= span * 0.05;
    hi += span * 0.05;
    const bw = width / n;
    const ph = height - volH - 16;
    const y = (v: number) => 6 + (1 - (v - lo) / (hi - lo)) * ph;
    return { cs, bw, y, vmax, hi, lo, ph, off: n - cs.length };
  });
  const hc = $derived(hover !== null && view ? view.cs[hover] : null);
</script>

<div class="chart" bind:clientWidth={width}>
  {#if view}
    <svg
      {width}
      {height}
      role="img"
      aria-label="봉 차트"
      onpointermove={(e) => {
        const r = (e.currentTarget as SVGElement).getBoundingClientRect();
        const i = Math.floor((e.clientX - r.left) / view.bw) - view.off;
        hover = i >= 0 && i < view.cs.length ? i : null;
      }}
      onpointerleave={() => (hover = null)}
    >
      {#each view.cs as c, i}
        {@const x = (i + view.off) * view.bw}
        {@const up = c.c >= c.o}
        <line x1={x + view.bw / 2} x2={x + view.bw / 2} y1={view.y(c.h)} y2={view.y(c.l)} stroke={up ? 'var(--up)' : 'var(--down)'} />
        <rect x={x + 1} width={Math.max(1, view.bw - 2)} y={view.y(Math.max(c.o, c.c))} height={Math.max(1, Math.abs(view.y(c.o) - view.y(c.c)))} fill={up ? 'var(--up)' : 'var(--down)'} />
        <rect x={x + 1} width={Math.max(1, view.bw - 2)} y={height - (c.v / view.vmax) * volH} height={(c.v / view.vmax) * volH} fill="var(--line)" />
      {/each}
      <text x={width - 2} y="14" text-anchor="end" class="ax">{won(view.hi)}</text>
      <text x={width - 2} y={view.ph + 4} text-anchor="end" class="ax">{won(view.lo)}</text>
    </svg>
    {#if hc}
      <div class="tip num t-micro">{clock(hc.t).slice(0, 5)} · 시 {won(hc.o)} 고 {won(hc.h)} 저 {won(hc.l)} 종 {won(hc.c)} · {hc.v}장</div>
    {/if}
  {:else}
    <div class="empty t-caption sub" style:height="{height}px">아직 거래 기록이 없어요</div>
  {/if}
</div>

<style>
  .chart {
    position: relative;
    width: 100%;
  }
  svg {
    display: block;
  }
  .ax {
    font-size: 11px;
    fill: var(--text-sub);
  }
  .tip {
    position: absolute;
    left: 0;
    top: -4px;
    background: var(--surface);
    padding: 2px 6px;
    border-radius: 6px;
  }
  .empty {
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--surface);
    border-radius: 12px;
  }
</style>
