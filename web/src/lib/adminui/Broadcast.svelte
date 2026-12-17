<script lang="ts">
  // 송출 화면: 1920×1080 어두운 테마 한 화면. 창 크기에 맞춰 통째로 줄이고 늘린다.
  import { flip } from 'svelte/animate';
  import { admin } from '$lib/admin';
  import { won, hms, chg } from '$lib/format';
  import Counter from '$lib/components/Counter.svelte';

  let d = $state<any>(null);
  let err = $state('');
  let now = $state(Date.now());
  let scale = $state(1);

  $effect(() => {
    let alive = true;
    const tick = async () => {
      try {
        d = await admin('/broadcast-screen');
        err = '';
      } catch (e) {
        err = e instanceof Error ? e.message : '불러오지 못했어요';
      }
      if (alive) setTimeout(tick, 2000);
    };
    tick();
    const c = setInterval(() => (now = Date.now()), 1000);
    const fit = () => (scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080));
    fit();
    window.addEventListener('resize', fit);
    return () => {
      alive = false;
      clearInterval(c);
      window.removeEventListener('resize', fit);
    };
  });

  const remain = $derived(d ? Math.max(0, d.endsAt - now) : 0);
  const COLORS = ['#ffcf4a', '#ff6b6b', '#4dabf7', '#69db7c', '#da77f2'];

  // 총자산 추이: 상위 5명 선 + 평균 점선
  const W = 1000;
  const H = 440;
  const chart = $derived.by(() => {
    if (!d || !d.history.t.length) return null;
    const ts: number[] = d.history.t;
    const all = [...d.history.avg, ...d.history.lines.flatMap((l: any) => l.points)].filter((v) => v != null);
    const lo = Math.min(...all) * 0.97;
    const hi = Math.max(...all) * 1.03;
    const x = (i: number) => (ts.length < 2 ? W : (i / (ts.length - 1)) * (W - 160));
    const y = (v: number) => H - ((v - lo) / (hi - lo || 1)) * (H - 20) - 10;
    const path = (pts: (number | null)[]) => pts.map((v, i) => (v == null ? '' : `${i && pts[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`)).join('');
    return {
      lines: d.history.lines.map((l: any, i: number) => {
        const last = l.points.length - 1;
        return { ...l, d: path(l.points), c: COLORS[i], lx: x(last), ly: y(l.points[last] ?? lo), v: l.points[last] };
      }),
      avg: path(d.history.avg),
    };
  });
  const maxBar = $derived(d ? Math.max(1, ...d.sell.byLevel) : 1);
  const lv = (x: number | null) => (x == null ? '–' : `+${x.toFixed(1)}강`);
</script>

<div class="stage" style:--s={scale}>
  <div class="screen">
    {#if !d}
      <div class="wait">{err || '불러오는 중…'}</div>
    {:else}
      <header>
        <div class="title">GPU 강화 거래소</div>
        <div class="idx">GPU 지수 <b>{won(d.index)}</b> <span class={d.indexChange >= 0 ? 'up' : 'down'}>{chg(d.indexChange)}</span></div>
        <div class="time" class:hot={remain < 10 * 60_000 && d.phase !== 'closed'}>{d.phase === 'closed' ? '종료' : `남은 시간 ${hms(remain)}`}</div>
      </header>
      <section class="rank">
        <div class="rh"><span>순위</span><span>닉네임</span><span class="r">총자산</span><span class="r">1시간</span><span class="r">평균 매도</span></div>
        {#each d.top as e (e.id)}
          <div class="rr" animate:flip={{ duration: 600 }}>
            <span class="no">{e.rank}</span>
            <span class="nick">{e.nickname}</span>
            <span class="r num"><Counter value={e.total} /> G</span>
            <span class="r num {e.delta1h > 0 ? 'up' : e.delta1h < 0 ? 'down' : ''}">{e.delta1h > 0 ? '▲' : e.delta1h < 0 ? '▼' : ''}{won(Math.abs(e.delta1h))}</span>
            <span class="r num">{lv(e.avgSell)}</span>
          </div>
        {/each}
        <div class="sum">참가자 {d.players}명 · 총자산 합 <b>{won(d.humanTotal)} G</b></div>
      </section>
      <section class="trend">
        <div class="cap">총자산 추이 <small>상위 5명 + 참가자 평균</small></div>
        {#if chart}
          <svg viewBox="0 0 {W} {H}" width={W} height={H}>
            <path d={chart.avg} fill="none" stroke="#888" stroke-width="2" stroke-dasharray="6 6" />
            {#each chart.lines as l (l.id)}
              <path d={l.d} fill="none" stroke={l.c} stroke-width="3" />
              <text x={l.lx + 8} y={l.ly + 5} fill={l.c} font-size="18">{l.nickname} {won(l.v)}</text>
            {/each}
          </svg>
        {:else}<div class="wait sm">개장 뒤 1분마다 기록해요</div>{/if}
      </section>
      <section class="sell">
        <div class="cap">평균 매도 단계 <b class="big">{lv(d.sell.avg)}</b> <small>최근 30분 {lv(d.sell.avg30m)}</small></div>
        <div class="bars">
          {#each d.sell.byLevel as q, l}
            <div class="bar"><i style:transform="scaleY({Math.max(q / maxBar, 0.01)})"></i><span>+{l}</span></div>
          {/each}
        </div>
      </section>
      <footer>
        <div class="ticker">
          {#each [...d.feed, ...d.feed] as f, i (i)}<span>{f.text}</span>{/each}
        </div>
      </footer>
    {/if}
  </div>
</div>

<style>
  .stage {
    position: fixed;
    inset: 0;
    background: #050608;
    overflow: hidden;
  }
  .screen {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 1920px;
    height: 1080px;
    margin: -540px 0 0 -960px;
    transform: scale(var(--s));
    background: #0b0d12;
    color: #f1f3f5;
    display: grid;
    grid-template-columns: 820px 1fr;
    grid-template-rows: 110px 1fr 360px 80px;
    grid-template-areas: 'h h' 'r t' 'r s' 'f f';
    font-variant-numeric: tabular-nums;
  }
  .wait {
    grid-column: 1 / -1;
    grid-row: 1 / -1;
    display: grid;
    place-items: center;
    font-size: 36px;
    color: #888;
  }
  .wait.sm {
    font-size: 22px;
  }
  header {
    grid-area: h;
    display: flex;
    align-items: center;
    gap: 60px;
    padding: 0 48px;
    border-bottom: 1px solid #222;
  }
  .title {
    font-size: 40px;
    font-weight: 800;
    flex: 1;
  }
  .idx {
    font-size: 30px;
  }
  .time {
    font-size: 36px;
    font-weight: 700;
  }
  .time.hot {
    color: #ff5252;
  }
  .up {
    color: #ff6b6b;
  }
  .down {
    color: #4dabf7;
  }
  .rank {
    grid-area: r;
    padding: 24px 40px;
    border-right: 1px solid #222;
    display: flex;
    flex-direction: column;
  }
  .rh,
  .rr {
    display: grid;
    grid-template-columns: 70px 1fr 210px 150px 150px;
    align-items: center;
  }
  .rh {
    font-size: 20px;
    color: #888;
    padding-bottom: 8px;
  }
  .rr {
    height: 68px;
    font-size: 30px;
    border-bottom: 1px solid #1c1f26;
  }
  .no {
    font-weight: 800;
    font-size: 34px;
  }
  .nick {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
  }
  .r {
    text-align: right;
  }
  .sum {
    margin-top: auto;
    font-size: 24px;
    color: #aaa;
  }
  .trend {
    grid-area: t;
    padding: 20px 40px 0;
  }
  .cap {
    font-size: 24px;
    margin-bottom: 10px;
  }
  .cap small {
    color: #888;
    font-size: 18px;
    margin-left: 10px;
  }
  .big {
    font-size: 44px;
    margin: 0 12px;
  }
  .sell {
    grid-area: s;
    padding: 10px 40px;
    border-top: 1px solid #222;
  }
  .bars {
    display: grid;
    grid-template-columns: repeat(21, 1fr);
    gap: 8px;
    height: 250px;
    align-items: end;
  }
  .bar {
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: center;
    gap: 6px;
  }
  .bar i {
    width: 100%;
    background: linear-gradient(#ffcf4a, #f08c00);
    flex: 1;
    border-radius: 4px 4px 0 0;
    transform-origin: bottom;
    transition: transform 0.6s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .bar span {
    font-size: 15px;
    color: #888;
  }
  footer {
    grid-area: f;
    overflow: hidden;
    background: #14171f;
    display: flex;
    align-items: center;
  }
  .ticker {
    display: flex;
    gap: 80px;
    white-space: nowrap;
    font-size: 28px;
    animation: tick 60s linear infinite;
    padding-left: 40px;
  }
  @keyframes tick {
    to {
      transform: translateX(-50%);
    }
  }
</style>
