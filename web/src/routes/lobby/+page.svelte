<script lang="ts">
  import { app, serverNow, holding } from '$lib/state.svelte';
  import { hms, gold } from '$lib/format';
  import { goto } from '$app/navigation';
  import { reduced } from '$lib/settings.svelte';
  import CardGlyph from '$lib/components/CardGlyph.svelte';
  import MarketRow from '$lib/components/MarketRow.svelte';
  import Button from '$lib/components/Button.svelte';
  import Icon from '$lib/components/Icon.svelte';
  import { startTour } from '$lib/tour.svelte';

  const now = $derived((app.now, serverNow()));
  const left = $derived(app.event ? app.event.t0 - now : 0);
  let slide = $state(0);
  let countdown = $state<number | null>(null);
  let installPrompt: any = $state(null);
  const ios = typeof navigator !== 'undefined' && /iphone|ipad/i.test(navigator.userAgent);
  let showInstall = $state(typeof localStorage !== 'undefined' && !localStorage.getItem('installHint'));

  $effect(() => {
    const h = (e: Event) => {
      e.preventDefault();
      installPrompt = e;
    };
    addEventListener('beforeinstallprompt', h);
    return () => removeEventListener('beforeinstallprompt', h);
  });

  // T0: 3·2·1 → 개장!
  $effect(() => {
    if (left <= 3500 && left > 0 && countdown === null) countdown = Math.ceil(left / 1000);
    if (countdown !== null && left > 0) countdown = Math.max(1, Math.ceil(left / 1000));
    if (left <= 0 && countdown !== null) {
      countdown = 0;
      setTimeout(() => goto('/'), reduced() ? 100 : 900);
    }
  });

  // 설명 카드: 손가락으로 넘기기
  let sx = 0;
  function swipeStart(e: PointerEvent) {
    sx = e.clientX;
  }
  function swipeEnd(e: PointerEvent) {
    const dx = e.clientX - sx;
    if (Math.abs(dx) < 40) return;
    slide = Math.max(0, Math.min(tutorial.length - 1, slide + (dx < 0 ? 1 : -1)));
  }
  const tutorial = [
    { title: '조립', text: '꾹 눌러 +0 그래픽카드를 조립해요', level: 0, anim: 'build' },
    { title: '강화', text: '강화하면 한 단계 올라가지만, 실패하면 카드가 타버려요', level: 7, anim: 'enhance' },
    { title: '매매', text: '싸게 매수해서 비싸게 매도하면 순위가 올라요', level: 12, anim: 'trade' },
  ];
</script>

<div class="lobby page">
  <h1 class="sr-only">개장 대기</h1>
  <div class="head">
    <div class="t-caption sub">개장까지</div>
    <div class="t-display num">{hms(left)}</div>
    <div class="t-caption sub">{app.me?.nickname} 님 · 시작 자금 {gold(app.bal?.gold ?? 0)} + +0 카드 {holding(0)}장</div>
  </div>

  <div class="tut" style:--i={slide} onpointerdown={swipeStart} onpointerup={swipeEnd} role="region" aria-label="게임 방법 요약">
    <div class="track">
      {#each tutorial as t, i}
        <div class="tcard card surface" aria-hidden={i !== slide}>
          <div class="stage {t.anim}">
            <CardGlyph level={t.level} width={128} spin="normal" />
            {#if t.anim === 'trade'}<span class="arrows"><span class="up">▲</span><span class="down">▼</span></span>{/if}
          </div>
          <div class="t-headline">{i + 1}. {t.title}</div>
          <div class="t-caption sub">{t.text}</div>
        </div>
      {/each}
    </div>
    <div class="dots">
      {#each tutorial as _, i}<button class:on={i === slide} aria-label="{i + 1}번째 설명" onclick={() => (slide = i)}></button>{/each}
    </div>
    <button class="tourlink t-caption" onclick={startTour}>화면 사용 안내 처음부터 보기 ›</button>
  </div>

  {#if showInstall}
    <div class="card install t-caption">
      <div>
        <b>홈 화면에 추가</b>하면 앱처럼 쓸 수 있어요.
        {#if ios}<br />Safari 아래 <Icon name="share" size={14} /> 공유 → '홈 화면에 추가'를 누르세요.{/if}
      </div>
      <div class="row">
        {#if installPrompt}<button class="chip on" onclick={() => installPrompt.prompt()}>설치</button>{/if}
        <button class="chip" onclick={() => { showInstall = false; localStorage.setItem('installHint', '1'); }}>닫기</button>
      </div>
    </div>
  {/if}

  <div class="locks row t-caption sub">
    <Icon name="lock" size={16} /> 조립·강화는 개장 후에 열려요. 지금은 시세를 보고 개장 경매에 지정가 주문을 낼 수 있어요.
  </div>

  <Button onclick={() => goto('/market')}>개장 주문 넣기</Button>

  <div class="t-headline" style="margin-top:8px">지금 시세 <span class="t-caption sub">AI가 이미 거래 중</span></div>
  <div>
    {#if app.tickers.length}<div class="mrow-head t-micro sub" aria-hidden="true"><span>단계</span><span class="r">가격 · 기준가 대비</span><span class="r">흐름</span><span class="r">보유</span></div>{/if}
    {#each app.tickers as t (t.level)}
      <MarketRow {t} held={holding(t.level)} />
    {/each}
  </div>
</div>

{#if countdown !== null}
  <div class="count" aria-live="assertive">
    {#key countdown}<span class="n">{countdown === 0 ? '개장!' : countdown}</span>{/key}
  </div>
{/if}

<style>
  .lobby {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding-top: 16px;
    max-width: 640px;
    margin: 0 auto;
  }
  .head {
    text-align: center;
  }
  .tut {
    overflow: hidden;
    touch-action: pan-y;
  }
  .tourlink {
    display: block;
    margin: 8px auto 0;
    min-height: 44px;
    padding: 0 12px;
    color: var(--text-sub);
    text-decoration: underline;
  }
  .track {
    display: flex;
    transform: translateX(calc(var(--i) * -100%));
    transition: transform var(--standard);
  }
  .tcard {
    flex: 0 0 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 6px;
  }
  .stage {
    height: 100px;
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
  }
  .stage.build :global(.glyph) {
    animation: build 3s infinite;
  }
  @keyframes build {
    0% {
      transform: translateY(20px) scale(0.6);
      opacity: 0;
    }
    30%,
    85% {
      transform: none;
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
  }
  .stage.enhance :global(.glyph) {
    animation: enh 3s infinite;
  }
  @keyframes enh {
    0%,
    20% {
      filter: none;
    }
    40% {
      transform: scale(1.1);
      filter: brightness(1.4);
    }
    55% {
      transform: scale(1);
      filter: drop-shadow(0 0 10px var(--g-rare_g));
    }
    75% {
      filter: grayscale(1) brightness(0.5);
    }
    100% {
      filter: none;
    }
  }
  .arrows {
    position: absolute;
    right: -24px;
    display: flex;
    flex-direction: column;
    font-size: 18px;
    animation: bob 1.5s infinite alternate;
  }
  @keyframes bob {
    to {
      transform: translateY(-6px);
    }
  }
  .dots {
    display: flex;
    justify-content: center;
    margin-top: 10px;
  }
  /* 점은 6px이지만 누르는 영역은 24×44px */
  .dots button {
    width: 24px;
    height: 44px;
    margin: -19px 0;
    display: grid;
    place-items: center;
  }
  .dots button::before {
    content: '';
    width: 6px;
    height: 6px;
    border-radius: 3px;
    background: var(--line);
    /* 고정 크기 버튼 안에서만 늘어나 주변 배치는 움직이지 않는다 */
    transition:
      width var(--quick),
      background var(--quick);
  }
  .dots button.on::before {
    width: 18px;
    background: var(--text);
  }
  .install {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
  }
  .locks {
    align-items: flex-start;
  }
  .count {
    position: fixed;
    inset: 0;
    z-index: 90;
    display: flex;
    align-items: center;
    justify-content: center;
    background: color-mix(in srgb, var(--bg) 70%, transparent);
    pointer-events: none;
  }
  .n {
    font-size: 96px;
    font-weight: 800;
    animation: pop 0.8s ease-out forwards;
  }
  @keyframes pop {
    from {
      transform: scale(0.4);
      opacity: 0;
    }
    40% {
      transform: scale(1.1);
      opacity: 1;
    }
    to {
      transform: scale(1.4);
      opacity: 0;
    }
  }
</style>
