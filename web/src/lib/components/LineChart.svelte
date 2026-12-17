<script lang="ts">
  // 선 차트: 상승이면 빨강, 하락이면 파랑 + 아래 연한 채움. 손가락으로 끌면 세로선과 가격.
  import { won, clock } from '$lib/format';
  let {
    points = [],
    height = 180,
    markers = [],
    showAxis = true,
    color = '',
    unit = ' G',
    empty = '아직 거래 기록이 없어요',
  }: { points?: { t: number; v: number }[]; height?: number; markers?: { t: number; side: 'buy' | 'sell' }[]; showAxis?: boolean; color?: string; unit?: string; empty?: string } = $props();
  let width = $state(320);
  let hover = $state<number | null>(null);
  const pad = $derived({ l: 4, r: 4, t: 10, b: showAxis ? 18 : 4 });

  const view = $derived.by(() => {
    const pts = points.filter((p) => p.v > 0);
    if (pts.length < 2) return null;
    const t0 = pts[0].t;
    const t1 = pts[pts.length - 1].t;
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of pts) {
      lo = Math.min(lo, p.v);
      hi = Math.max(hi, p.v);
    }
    const span = hi - lo || hi * 0.02 || 1;
    lo -= span * 0.08;
    hi += span * 0.08;
    const x = (t: number) => pad.l + ((t - t0) / (t1 - t0 || 1)) * (width - pad.l - pad.r);
    const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (height - pad.t - pad.b);
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
    const area = `${d}L${x(t1)},${height - pad.b}L${x(t0)},${height - pad.b}Z`;
    const rising = pts[pts.length - 1].v >= pts[0].v;
    return { pts, x, y, d, area, lo, hi, t0, t1, rising };
  });
  const c = $derived(color || (view?.rising ? 'var(--up)' : 'var(--down)'));

  function scrub(e: PointerEvent) {
    if (!view) return;
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const t = view.t0 + ((e.clientX - r.left - pad.l) / (width - pad.l - pad.r)) * (view.t1 - view.t0);
    let best = 0;
    for (let i = 0; i < view.pts.length; i++) if (Math.abs(view.pts[i].t - t) < Math.abs(view.pts[best].t - t)) best = i;
    hover = best;
  }
  const hp = $derived(hover !== null && view ? view.pts[hover] : null);
</script>

<div class="chart" bind:clientWidth={width} style:height="{height}px">
  {#if view}
    <svg
      {width}
      {height}
      role="img"
      aria-label="가격 차트"
      onpointerdown={scrub}
      onpointermove={(e) => (e.pointerType === 'mouse' || e.buttons) && scrub(e)}
      onpointerleave={() => (hover = null)}
      onpointerup={(e) => e.pointerType !== 'mouse' && (hover = null)}
      style="touch-action: pan-y"
    >
      <defs>
        <linearGradient id="fill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stop-color={c} stop-opacity="0.18" />
          <stop offset="1" stop-color={c} stop-opacity="0" />
        </linearGradient>
      </defs>
      <path d={view.area} fill="url(#fill)" />
      <path d={view.d} fill="none" stroke={c} stroke-width="1.75" stroke-linejoin="round" class="line" />
      {#each markers as m}
        {@const near = view.pts.reduce((a, b) => (Math.abs(b.t - m.t) < Math.abs(a.t - m.t) ? b : a))}
        {#if m.t >= view.t0 && m.t <= view.t1}
          <circle cx={view.x(near.t)} cy={view.y(near.v)} r="3.5" fill={m.side === 'buy' ? 'var(--up)' : 'var(--down)'} stroke="var(--bg)" stroke-width="1.5" />
        {/if}
      {/each}
      <circle cx={view.x(view.pts[view.pts.length - 1].t)} cy={view.y(view.pts[view.pts.length - 1].v)} r="3" fill={c} class="end" />
      {#if showAxis}
        <text x={pad.l} y={height - 4} class="ax">{clock(view.t0).slice(0, 5)}</text>
        <text x={width - pad.r} y={height - 4} class="ax" text-anchor="end">{clock(view.t1).slice(0, 5)}</text>
        <text x={width - pad.r} y={pad.t + 2} class="ax" text-anchor="end">{won(view.hi)}</text>
      {/if}
      {#if hp}
        <line x1={view.x(hp.t)} x2={view.x(hp.t)} y1={pad.t} y2={height - pad.b} stroke="var(--text-sub)" stroke-dasharray="3 3" />
        <circle cx={view.x(hp.t)} cy={view.y(hp.v)} r="4" fill={c} />
      {/if}
    </svg>
    {#if hp}
      <div class="tip num" style:left="{Math.min(width - 110, Math.max(0, view.x(hp.t) - 55))}px">{won(hp.v)}{unit} · {clock(hp.t).slice(0, 5)}</div>
    {/if}
  {:else}
    <div class="empty t-caption sub">{empty}</div>
  {/if}
</div>

<style>
  .chart {
    position: relative;
    width: 100%;
  }
  svg {
    display: block;
    user-select: none;
  }
  .line {
    transition: d 0.18s;
  }
  .ax {
    font-size: 11px;
    fill: var(--text-sub);
    font-variant-numeric: tabular-nums;
  }
  .tip {
    position: absolute;
    top: -6px;
    width: 110px;
    text-align: center;
    font-size: 12px;
    font-weight: 600;
    background: var(--text);
    color: var(--bg);
    border-radius: 8px;
    padding: 2px 6px;
    pointer-events: none;
  }
  .empty {
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--surface);
    border-radius: 12px;
  }
</style>
