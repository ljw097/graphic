<script lang="ts">
  // 봉 차트 + 아래 거래량 막대
  // 서버는 체결이 있던 구간의 봉만 보내므로, 빈 구간은 직전 종가로 채워 시간축이 일정하게 흐르게 한다.
  import { won, clock } from '$lib/format';
  type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };
  let {
    candles = [],
    height = 220,
    intervalMs = 60_000,
    now = 0,
    markers = [],
  }: { candles?: Candle[]; height?: number; intervalMs?: number; now?: number; markers?: { t: number; side: 'buy' | 'sell' }[] } = $props();

  let width = $state(320);
  let hover = $state<number | null>(null);
  const volH = 36;
  const axisH = 16;
  const labelW = 48;

  /** 빈 구간을 거래량 0, 시가=고가=저가=종가=직전 종가인 봉으로 채운다 */
  const filled = $derived.by(() => {
    if (!candles.length) return [] as (Candle & { empty?: boolean })[];
    const last = Math.max(candles[candles.length - 1].t, now ? Math.floor(now / intervalMs) * intervalMs : 0);
    const out: (Candle & { empty?: boolean })[] = [];
    let j = 0;
    let prev = candles[0].o;
    for (let t = candles[0].t; t <= last && out.length < 5000; t += intervalMs) {
      const c = candles[j];
      if (c && c.t === t) {
        out.push(c);
        prev = c.c;
        j++;
      } else {
        out.push({ t, o: prev, h: prev, l: prev, c: prev, v: 0, empty: true });
      }
    }
    return out;
  });

  const view = $derived.by(() => {
    const plotW = Math.max(60, width - labelW);
    const maxN = Math.max(10, Math.floor(plotW / 3));
    const cs = filled.slice(-maxN);
    if (!cs.length) return null;
    const n = Math.max(cs.length, 20);
    let lo = Infinity;
    let hi = -Infinity;
    let vmax = 1;
    for (const c of cs) {
      if (c.empty) continue;
      lo = Math.min(lo, c.l);
      hi = Math.max(hi, c.h);
      vmax = Math.max(vmax, c.v);
    }
    if (!isFinite(lo)) lo = hi = cs[cs.length - 1].c;
    const span = hi - lo || hi * 0.02 || 1;
    lo -= span * 0.06;
    hi += span * 0.06;
    const bw = plotW / n;
    const off = n - cs.length;
    const ph = height - volH - axisH - 8;
    const y = (v: number) => 6 + (1 - (v - lo) / (hi - lo)) * ph;
    const xc = (i: number) => (i + off) * bw + bw / 2;
    const lastC = cs[cs.length - 1].c;
    const first = cs.find((c) => !c.empty) ?? cs[0];
    return { cs, bw, y, xc, vmax, hi, lo, ph, plotW, off, lastC, rising: lastC >= first.o };
  });

  /** 내 체결을 해당 봉 위치에 표시 */
  const marks = $derived.by(() => {
    if (!view) return [];
    const t0 = view.cs[0].t;
    const res: { i: number; side: 'buy' | 'sell' }[] = [];
    for (const m of markers) {
      const i = Math.floor((m.t - t0) / intervalMs);
      if (i >= 0 && i < view.cs.length) res.push({ i, side: m.side });
    }
    return res;
  });

  function scrub(e: PointerEvent) {
    if (!view) return;
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const i = Math.floor((e.clientX - r.left) / view.bw) - view.off;
    hover = i >= 0 && i < view.cs.length ? i : null;
  }
  const hc = $derived(hover !== null && view ? view.cs[hover] : null);
  const fmtT = (t: number) => clock(t).slice(0, intervalMs < 60_000 ? 8 : 5);
</script>

<div class="chart" bind:clientWidth={width} style:height="{height}px">
  {#if view}
    <svg
      {width}
      {height}
      role="img"
      aria-label="봉 차트"
      onpointerdown={scrub}
      onpointermove={(e) => (e.pointerType === 'mouse' || e.buttons) && scrub(e)}
      onpointerleave={() => (hover = null)}
      onpointerup={(e) => e.pointerType !== 'mouse' && (hover = null)}
      style="touch-action: pan-y"
    >
      <!-- 가격 눈금 -->
      {#each [0, 0.5, 1] as f}
        {@const v = view.lo + (view.hi - view.lo) * (1 - f)}
        <line x1="0" x2={view.plotW} y1={view.y(v)} y2={view.y(v)} class="grid" />
        {#if Math.abs(view.y(v) - view.y(view.lastC)) > 16}
          <text x={width - 2} y={view.y(v) + 4} text-anchor="end" class="ax">{won(v)}</text>
        {/if}
      {/each}

      {#if hc}
        <line x1={view.xc(hover!)} x2={view.xc(hover!)} y1="0" y2={height - axisH} class="cross" />
      {/if}

      {#each view.cs as c, i}
        {@const x = view.xc(i)}
        {@const up = c.c >= c.o}
        {@const col = up ? 'var(--up)' : 'var(--down)'}
        {@const bodyW = Math.max(1, view.bw * 0.7)}
        {#if c.empty}
          <line x1={x - bodyW / 2} x2={x + bodyW / 2} y1={view.y(c.c)} y2={view.y(c.c)} class="flat" />
        {:else}
          <line x1={x} x2={x} y1={view.y(c.h)} y2={view.y(c.l)} stroke={col} />
          <rect x={x - bodyW / 2} width={bodyW} y={view.y(Math.max(c.o, c.c))} height={Math.max(1, Math.abs(view.y(c.o) - view.y(c.c)))} fill={col} />
          <rect x={x - bodyW / 2} width={bodyW} y={height - axisH - (c.v / view.vmax) * volH} height={(c.v / view.vmax) * volH} fill={col} opacity="0.3" />
        {/if}
      {/each}

      {#each marks as m}
        {@const c = view.cs[m.i]}
        {@const x = view.xc(m.i)}
        {#if m.side === 'buy'}
          <path d="M{x},{view.y(c.l) + 4}l-4,7h8z" fill="var(--up)" stroke="var(--bg)" stroke-width="1" />
        {:else}
          <path d="M{x},{view.y(c.h) - 4}l-4,-7h8z" fill="var(--down)" stroke="var(--bg)" stroke-width="1" />
        {/if}
      {/each}

      <!-- 현재가 -->
      <line x1="0" x2={view.plotW} y1={view.y(view.lastC)} y2={view.y(view.lastC)} class="last" stroke={view.rising ? 'var(--up)' : 'var(--down)'} />
      <rect x={view.plotW + 2} y={view.y(view.lastC) - 8} width={labelW - 2} height="16" rx="4" fill={view.rising ? 'var(--up)' : 'var(--down)'} />
      <text x={width - 4} y={view.y(view.lastC) + 4} text-anchor="end" class="ax now">{won(view.lastC)}</text>

      <!-- 시간축 -->
      <text x="2" y={height - 3} class="ax">{fmtT(view.cs[0].t)}</text>
      <text x={view.plotW} y={height - 3} text-anchor="end" class="ax">{fmtT(view.cs[view.cs.length - 1].t)}</text>
    </svg>
    {#if hc}
      <div class="tip num t-micro">
        {fmtT(hc.t)}
        {#if hc.empty}· 거래 없음 · {won(hc.c)}{:else}· 시 {won(hc.o)} 고 {won(hc.h)} 저 {won(hc.l)} 종 {won(hc.c)} · {hc.v}장{/if}
      </div>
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
    user-select: none;
  }
  .ax {
    font-size: 11px;
    fill: var(--text-sub);
    font-variant-numeric: tabular-nums;
  }
  .ax.now {
    fill: var(--on-color);
    font-weight: 600;
  }
  .grid {
    stroke: var(--line);
    stroke-dasharray: 2 3;
  }
  .flat {
    stroke: var(--text-sub);
    opacity: 0.4;
  }
  .last {
    stroke-dasharray: 3 3;
    opacity: 0.8;
  }
  .cross {
    stroke: var(--text-sub);
    opacity: 0.5;
  }
  .tip {
    position: absolute;
    left: 0;
    top: -4px;
    background: var(--surface);
    padding: 2px 6px;
    border-radius: 6px;
    pointer-events: none;
  }
  .empty {
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--surface);
    border-radius: 12px;
  }
</style>
