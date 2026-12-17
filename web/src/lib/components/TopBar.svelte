<script lang="ts">
  // 상단 바: 남은 시간 칩 + 골드 칩. 스크롤해도 고정.
  import { app, serverNow } from '$lib/state.svelte';
  import { hms, won } from '$lib/format';
  import { goto } from '$app/navigation';
  import Counter from './Counter.svelte';
  import Icon from './Icon.svelte';

  let { scrolled = false }: { scrolled?: boolean } = $props();
  const ev = $derived(app.event);
  const now = $derived((app.now, serverNow()));
  const clock = $derived.by(() => {
    if (!ev) return { text: '--:--:--', tone: '' };
    if (ev.phase === 'lobby' || ev.phase === 'presim') return { text: `개장까지 ${hms(ev.t0 - now)}`, tone: '' };
    if (ev.phase === 'closed') return { text: '종료', tone: '' };
    const left = ev.endsAt - now;
    // 랜덤 엔드: 명목 마감이 지나도 0~30초 안에 실제로 마감된다
    if (ev.phase === 'closing') return { text: left > 0 ? hms(left) : '곧 마감돼요', tone: 'red' };
    return { text: hms(left), tone: left < 3_600_000 ? 'orange' : '' };
  });
  let prevGold = 0;
  let tint = $state('');
  let tintTimer: ReturnType<typeof setTimeout>;
  $effect(() => {
    const g = app.bal?.gold ?? 0;
    if (prevGold && g !== prevGold) {
      tint = g > prevGold ? 'up' : 'down';
      clearTimeout(tintTimer);
      tintTimer = setTimeout(() => (tint = ''), 400);
    }
    prevGold = g;
  });
</script>

<header class="top" class:scrolled>
  <div class="inner">
  <div class="clock num {clock.tone}" class:off={!app.connected} data-tour="clock">
    <Icon name="clock" size={14} />
    <span>{clock.text}</span>
    {#if !app.connected}<span class="offline" title="연결이 끊겼어요"><Icon name="offline" size={14} /></span>{/if}
  </div>
  {#if app.bal?.test}<span class="testchip" title="테스트 계정: 순위에서 빠져요">테스트</span>{/if}
  <button class="gold num {tint}" onclick={() => goto(app.event?.phase === 'lobby' ? '/lobby' : '/')} aria-label="보유 골드, 홈으로" data-tour="gold">
    <Counter value={app.bal?.gold ?? 0} /> G
    {#if app.goldDelta}
      {#key app.goldDelta.id}<span class="delta">+{won(app.goldDelta.amount)} G</span>{/key}
    {/if}
  </button>
  </div>
</header>

<style>
  .top {
    position: sticky;
    top: 0;
    z-index: 40;
    height: calc(var(--top-h) + var(--safe-t));
    padding: var(--safe-t) var(--pad) 0;
    background: var(--bg);
    border-bottom: 1px solid transparent;
    transition: border-color var(--quick);
  }
  /* 상단 바 내용은 본문과 같은 열에 정렬 (D10) */
  .inner {
    height: 100%;
    max-width: var(--col-max);
    margin: 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .top.scrolled {
    border-color: var(--line);
  }
  .clock {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
    height: 28px;
    padding: 0 10px;
    border-radius: 999px;
    background: var(--surface);
  }
  .clock.orange {
    color: var(--warn-ink);
  }
  .clock.red {
    color: var(--danger);
    animation: blink 1.6s infinite ease-in-out;
  }
  .clock.off {
    color: var(--text-sub);
    filter: grayscale(1);
  }
  @keyframes blink {
    50% {
      opacity: 0.55;
    }
  }
  .gold {
    position: relative;
    height: 30px;
    padding: 0 12px;
    border-radius: 999px;
    background: var(--surface);
    font-weight: 800;
    font-size: 16px;
    transition: color 0.4s;
  }
  .gold.up {
    color: var(--up);
  }
  .gold.down {
    color: var(--down);
  }
  .delta {
    position: absolute;
    right: 0;
    top: 0;
    font-size: 13px;
    color: var(--success);
    animation: floatUp 0.7s ease-out forwards;
    pointer-events: none;
    white-space: nowrap;
  }
  @keyframes floatUp {
    from {
      transform: translateY(0);
      opacity: 1;
    }
    to {
      transform: translateY(-22px);
      opacity: 0;
    }
  }
  .testchip {
    margin-left: auto;
    margin-right: 8px;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 700;
    color: #fff;
    background: #7048e8;
  }
</style>
