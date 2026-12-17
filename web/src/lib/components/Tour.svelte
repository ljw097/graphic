<script lang="ts">
  // 첫 접속 사용 안내: 화면을 어둡게 덮고 설명하는 실제 요소(상단 바·메뉴)만 밝게 뚫어 보여 준다.
  // 대상은 data-tour 속성으로 찾고, 지금 배치(하단 탭 · 레일 · 사이드바)에서 보이는 것을 고른다.
  // 대상이 없으면 가운데 카드로 보여 준다. 끝내거나 건너뛰면 계정 설정(prefs.tourDone)에 남는다.
  import { goto } from '$app/navigation';
  import { tick } from 'svelte';
  import { app } from '$lib/state.svelte';
  import { prefs } from '$lib/settings.svelte';
  import { macro } from '$lib/macro.svelte';
  import { tour, finishTour } from '$lib/tour.svelte';
  import { gold } from '$lib/format';
  import Button from './Button.svelte';
  import CardGlyph from './CardGlyph.svelte';
  import Icon from './Icon.svelte';

  type Step = { target: string | null; title: string; lines: string[]; glyph?: number; icon?: string };

  const phase = $derived(app.event?.phase ?? 'lobby');
  const lobby = $derived(phase === 'lobby' || phase === 'presim');
  const regenSec = $derived(Math.round((app.rules?.power?.regenMs ?? 45_000) / 1000));
  const feePct = $derived(`${((app.rules?.feeRate ?? 0.0025) * 100).toFixed(2).replace(/0$/, '')}%`);
  const bonus = $derived(app.rules?.hourlyBonus?.amount ?? 500);
  const finePointer = typeof matchMedia !== 'undefined' && matchMedia('(hover: hover) and (pointer: fine)').matches;

  const steps = $derived<Step[]>([
    {
      target: null,
      glyph: 12,
      title: '그래픽카드 강화 거래소에 오신 걸 환영해요',
      lines: ['그래픽카드를 조립하고, 강화하고, 사고팔아 6시간 안에 총자산 1위를 노려요.', '사람 참가자와 AI가 같은 시장에서 거래해요.', '가상 골드(G)만 쓰는 게임이라 현금으로 바꿀 수 없어요. 1분이면 화면을 다 둘러볼 수 있어요.'],
    },
    {
      target: 'clock',
      icon: 'clock',
      title: '남은 시간',
      lines: [lobby ? '지금은 개장까지 남은 시간이에요.' : '이벤트가 끝날 때까지 남은 시간이에요.', '1시간 아래로 남으면 주황색, 마지막 마감 경매 때는 빨간색으로 바뀌어요.'],
    },
    {
      target: 'gold',
      icon: 'home',
      title: '지금 쓸 수 있는 골드',
      lines: ['주문에 묶인 골드는 빠진 금액이에요.', '누르면 언제든 홈으로 돌아가요.'],
    },
    {
      target: 'nav-workshop',
      icon: 'workshop',
      title: '강화: 조립하고 강화해요',
      lines: [
        ...(lobby ? ['개장하면 열려요. 지금은 자물쇠가 걸려 있어요.'] : []),
        `① 버튼을 꾹 눌러 +0 카드를 조립해요. 전력 1칸을 쓰고, 전력은 ${regenSec}초마다 1칸씩 차요.`,
        '② 카드를 골라 강화하면 한 단계 올라가요. 실패하면 카드가 타버려요.',
        '③ 서멀 그리스는 성공 확률을 올리고, 쿨러는 실패해도 타지 않게 막아 줘요.',
        ...(finePointer ? ['키보드: 스페이스 길게 = 조립 · Enter = 강화 · ←→ = 카드 바꾸기'] : []),
      ],
    },
    {
      target: 'nav-market',
      icon: 'market',
      title: '거래: 카드를 사고팔아요',
      lines: [
        '시장가는 지금 나와 있는 가격에 바로, 지정가는 원하는 가격에 예약해 두는 주문이에요.',
        `카드 시세 화면의 호가를 누르면 그 가격으로 주문을 시작해요. 거래마다 ${feePct} 수수료가 붙어요.`,
        ...(lobby ? ['개장 전에는 지정가로 개장 경매에 주문을 낼 수 있어요.'] : []),
      ],
    },
    {
      target: 'nav-vault',
      icon: 'vault',
      title: '보관함: 내 카드와 아이템',
      lines: ['가진 카드·아이템·강화 기록을 봐요.', `매시 정각에는 ${gold(bonus)}와 보너스 상자가 와요. 상자는 눌러서 열어요.`, '+0 카드는 중고 매입상에 팔 수도 있어요.'],
    },
    {
      target: 'nav-home',
      icon: 'rank',
      title: lobby ? '대기실 · 홈' : '홈: 내 성적',
      lines: ['총자산은 골드 + 카드 평가액 + 주문에 묶인 금액이에요.', '순위는 사람 참가자끼리 비교하고 30초마다 바뀌어요. 홈의 순위 카드를 누르면 전체 순위를 봐요.'],
    },
    {
      target: null,
      glyph: 0,
      title: '준비 끝!',
      lines: [lobby ? '개장하면 강화 탭에서 첫 카드를 조립해 보세요.' : '강화 탭에서 첫 카드를 조립해 보세요.', '이 안내는 설정 › 사용 안내 다시 보기에서 언제든 다시 볼 수 있어요.'],
    },
  ]);

  // ── 자동 표시: 입장 뒤 계정 설정까지 받은 다음, 이 계정이 아직 안 봤을 때 한 번 ──
  let autoShown = false;
  $effect(() => {
    if (autoShown || tour.open || prefs.tourDone || !app.sessionReady || !app.authed || app.suspended) return;
    if (!['lobby', 'presim', 'open', 'closing'].includes(phase)) return;
    autoShown = true;
    const t = setTimeout(() => {
      if (!prefs.tourDone && !tour.open) {
        tour.step = 0;
        tour.open = true;
      }
    }, 700);
    return () => clearTimeout(t);
  });

  const step = $derived(steps[Math.min(tour.step, steps.length - 1)]);
  const last = $derived(tour.step >= steps.length - 1);
  const show = $derived(tour.open && !macro.locked);

  // ── 대상 위치 ──
  const PAD = 6;
  let rect = $state<{ top: number; left: number; width: number; height: number } | null>(null);
  let vw = $state(typeof innerWidth === 'number' ? innerWidth : 375);
  let vh = $state(typeof innerHeight === 'number' ? innerHeight : 812);
  let bubble: HTMLDivElement | undefined = $state();
  let bh = $state(0);

  function findTarget(name: string | null): HTMLElement | null {
    if (!name) return null;
    const els = [...document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)];
    return (
      els.find((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      }) ?? null
    );
  }
  function measure() {
    vw = innerWidth;
    vh = innerHeight;
    const el = findTarget(step?.target ?? null);
    if (!el) {
      rect = null;
      return;
    }
    const r = el.getBoundingClientRect();
    rect = { top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 };
  }

  // 단계가 바뀌면 다시 재고, 배치가 늦게 바뀌는 경우(회전·주소창)를 위해 한 번 더
  $effect(() => {
    if (!show) return;
    void tour.step;
    void steps;
    let raf = 0;
    const re = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    re();
    const late = setTimeout(re, 320);
    addEventListener('resize', re);
    addEventListener('scroll', re, { passive: true });
    addEventListener('orientationchange', re);
    visualViewport?.addEventListener('resize', re);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(late);
      removeEventListener('resize', re);
      removeEventListener('scroll', re);
      removeEventListener('orientationchange', re);
      visualViewport?.removeEventListener('resize', re);
    };
  });

  // 말풍선 자리: 대상 아래 → 위 → 오른쪽 → 왼쪽 → 가운데. 왼쪽 메뉴(레일·사이드바)는 오른쪽 옆을 먼저 본다
  const M = 12;
  const EDGE = 16;
  const bw = $derived(Math.min(380, vw - EDGE * 2));
  const pos = $derived.by(() => {
    const h = bh || 260;
    const clampX = (x: number) => Math.max(EDGE, Math.min(vw - bw - EDGE, x));
    const clampY = (y: number) => Math.max(EDGE, Math.min(vh - h - EDGE, y));
    const center = { top: clampY((vh - h) / 2), left: clampX((vw - bw) / 2), side: 'center' };
    const r = rect;
    if (!r) return center;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const below = vh - (r.top + r.height) - M;
    const above = r.top - M;
    const right = vw - (r.left + r.width) - M;
    const left = r.left - M;
    const leftEdge = r.left + r.width < Math.min(260, vw * 0.35) && r.height < vh * 0.6;
    const tries: (() => { top: number; left: number; side: string } | null)[] = [
      () => (right >= bw + EDGE ? { top: clampY(cy - h / 2), left: r.left + r.width + M, side: 'right' } : null),
      () => (below >= h + EDGE ? { top: r.top + r.height + M, left: clampX(cx - bw / 2), side: 'below' } : null),
      () => (above >= h + EDGE ? { top: r.top - M - h, left: clampX(cx - bw / 2), side: 'above' } : null),
      () => (left >= bw + EDGE ? { top: clampY(cy - h / 2), left: r.left - M - bw, side: 'left' } : null),
    ];
    const order = leftEdge ? [0, 1, 2, 3] : [1, 2, 0, 3];
    for (const i of order) {
      const p = tries[i]();
      if (p) return p;
    }
    return center;
  });

  // ── 조작 ──
  function next() {
    if (last) return done();
    tour.step++;
  }
  function prev() {
    if (tour.step > 0) tour.step--;
  }
  function done(go?: string) {
    finishTour();
    if (go) goto(go);
  }

  // 초점: 열릴 때와 단계가 바뀔 때 '다음' 버튼에. Tab은 말풍선 안에서만 돈다
  let prevFocus: Element | null = null;
  $effect(() => {
    if (!show) return;
    prevFocus ??= document.activeElement;
    void tour.step;
    tick().then(() => bubble?.querySelector<HTMLButtonElement>('.primary button')?.focus());
  });
  $effect(() => {
    if (tour.open) return;
    (prevFocus as HTMLElement | null)?.focus?.();
    prevFocus = null;
  });

  function onKey(e: KeyboardEvent) {
    if (!show) return;
    // 아래 화면(작업실의 Enter=강화, 화살표=카드 바꾸기 등)으로 키가 새지 않게 여기서 끊는다
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      done();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      next();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      prev();
    } else if (e.key === 'Tab' && bubble) {
      const els = [...bubble.querySelectorAll<HTMLElement>('button:not([disabled])')];
      if (!els.length) return;
      const first = els[0];
      const lastEl = els[els.length - 1];
      if (!bubble.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        first.focus();
      }
    } else if ((e.key === 'Enter' || e.key === ' ') && !(e.target instanceof HTMLButtonElement && bubble?.contains(e.target))) {
      e.stopPropagation();
    }
  }
</script>

<svelte:window onkeydowncapture={onKey} />

{#if show}
  <div class="tour" role="presentation">
    <!-- 아래 화면을 누르지 못하게 막는 판 (누르면 아무 일도 없다) -->
    <div class="blocker" aria-hidden="true"></div>
    {#if rect}
      <div class="spot" aria-hidden="true" style:top="{rect.top}px" style:left="{rect.left}px" style:width="{rect.width}px" style:height="{rect.height}px"></div>
    {:else}
      <div class="dim" aria-hidden="true"></div>
    {/if}

    <div
      class="bubble side-{pos.side}"
      bind:this={bubble}
      bind:clientHeight={bh}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tour-title"
      aria-describedby="tour-body"
      style:top="{pos.top}px"
      style:left="{pos.left}px"
      style:width="{bw}px"
    >
      {#key tour.step}
        <div class="content">
          <div class="head">
            {#if step.glyph !== undefined}
              <span class="art"><CardGlyph level={step.glyph} width={step.target ? 56 : 88} spin="normal" /></span>
            {:else if step.icon}
              <span class="ico" aria-hidden="true"><Icon name={step.icon} size={20} /></span>
            {/if}
            <div class="ttl">
              <span class="t-micro sub num">{tour.step + 1} / {steps.length}</span>
              <h2 id="tour-title" class="t-headline">{step.title}</h2>
            </div>
          </div>
          <ul id="tour-body" class="t-body lines">
            {#each step.lines as l}<li>{l}</li>{/each}
          </ul>
        </div>
      {/key}

      <div class="dots" aria-hidden="true">
        {#each steps as _, i}<i class:on={i === tour.step} class:past={i < tour.step}></i>{/each}
      </div>

      <div class="actions">
        {#if !last}
          <button class="skip t-caption" onclick={() => done()}>건너뛰기</button>
        {:else}
          <span></span>
        {/if}
        <div class="nav">
          {#if tour.step > 0}<span class="prev"><Button ghost small onclick={prev}>이전</Button></span>{/if}
          <span class="primary"><Button small onclick={next}>{last ? '시작하기' : tour.step === 0 ? '둘러보기' : '다음'}</Button></span>
        </div>
      </div>
      {#if last && phase === 'open'}
        <button class="golink t-caption" onclick={() => done('/workshop')}>바로 강화 탭으로 가기 ›</button>
      {/if}
    </div>
    <div class="sr-only" aria-live="polite">{step.title}</div>
  </div>
{/if}

<style>
  .tour {
    position: fixed;
    inset: 0;
    z-index: 86;
  }
  .blocker {
    position: absolute;
    inset: 0;
  }
  .dim {
    position: absolute;
    inset: 0;
    background: var(--scrim-strong);
    animation: fade var(--standard);
  }
  /* 대상만 뚫어 보이는 스포트라이트: 바깥은 큰 그림자로 덮는다 */
  .spot {
    position: absolute;
    border-radius: 14px;
    box-shadow:
      0 0 0 2px color-mix(in srgb, var(--bg) 80%, transparent),
      0 0 0 200vmax var(--scrim-strong);
    pointer-events: none;
    transition:
      top var(--standard),
      left var(--standard),
      width var(--standard),
      height var(--standard);
    animation: fade var(--standard);
  }
  .bubble {
    position: absolute;
    max-height: calc(100dvh - 32px);
    overflow: auto;
    background: var(--bg);
    color: var(--text);
    border-radius: 20px;
    padding: 18px 18px 14px;
    box-shadow: var(--shadow-modal);
    display: flex;
    flex-direction: column;
    gap: 12px;
    transition:
      top var(--standard),
      left var(--standard);
    outline: none;
  }
  .content {
    display: flex;
    flex-direction: column;
    gap: 10px;
    animation: fade var(--quick);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .side-center .head {
    flex-direction: column;
    text-align: center;
  }
  .art {
    flex: none;
    display: grid;
    place-items: center;
  }
  .ico {
    flex: none;
    width: 40px;
    height: 40px;
    border-radius: 12px;
    display: grid;
    place-items: center;
    background: var(--surface);
  }
  .ttl {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  h2 {
    margin: 0;
  }
  .lines {
    margin: 0;
    padding: 0 0 0 18px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .lines li::marker {
    color: var(--text-sub);
  }
  .dots {
    display: flex;
    justify-content: center;
    gap: 6px;
  }
  .dots i {
    width: 6px;
    height: 6px;
    border-radius: 3px;
    background: var(--line);
    transition:
      width var(--quick),
      background var(--quick);
  }
  .dots i.past {
    background: var(--text-sub);
  }
  .dots i.on {
    width: 18px;
    background: var(--text);
  }
  .actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .skip {
    min-height: 44px;
    padding: 0 4px;
    color: var(--text-sub);
    text-decoration: underline;
  }
  .nav {
    display: flex;
    gap: 8px;
  }
  .prev :global(button) {
    height: 36px;
    min-width: 64px;
  }
  .primary :global(button) {
    min-width: 96px;
  }
  .golink {
    align-self: center;
    min-height: 36px;
    color: var(--text-sub);
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  /* 휴대전화 가로: 높이가 낮아 글을 줄인다 */
  @media (orientation: landscape) and (max-height: 499px) {
    .bubble {
      padding: 12px 14px 10px;
      gap: 8px;
    }
    .lines {
      gap: 2px;
      font-size: 14px;
      line-height: 20px;
    }
  }
</style>
