<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '$lib/api';
  import { toast } from '$lib/state.svelte';
  import { gold, won, pct, dir, gradeColor, gradeInk } from '$lib/format';
  import { goldDust, confetti } from '$lib/fx';
  import { sprite } from '$lib/pixel/sprites.svelte';
  import { gradeOf } from '$lib/format';
  import { fx } from '$lib/settings.svelte';
  import CardGlyph from '$lib/components/CardGlyph.svelte';
  import Button from '$lib/components/Button.svelte';
  import Icon from '$lib/components/Icon.svelte';

  let r = $state<any>(null);
  let top = $state<any[]>([]);
  let shownRank = $state(0);
  let err = $state('');

  onMount(async () => {
    try {
      const [me, t] = await Promise.all([api('/result/me'), api('/result/top')]);
      r = me;
      top = t.top;
      countDown(me.of, me.rank ?? me.of);
      if (fx.particles) {
        goldDust(50);
        if (me.rank && me.rank <= 10) setTimeout(() => confetti(60, ['#F2D16B', '#C9A227', '#ffffff']), 900);
      }
    } catch (e: any) {
      err = e?.message ?? '결과를 불러오지 못했어요';
    }
  });
  function countDown(from: number, to: number) {
    if (!fx.particles) {
      shownRank = to;
      return;
    }
    const st = performance.now();
    const dur = 1400;
    const step = (n: number) => {
      const k = Math.min(1, (n - st) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      shownRank = Math.round(from + (to - from) * e);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  const maxLv = $derived(r?.stats?.maxLevel ?? 0);
  const enhTries = $derived((r?.stats?.enhanceOk ?? 0) + (r?.stats?.enhanceBurn ?? 0));

  /** 결과 이미지(1080×1350)를 기기에서 바로 그린다 */
  async function makeImage(): Promise<Blob | null> {
    const W = 1080,
      H = 1350;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d')!;
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#141418');
    bg.addColorStop(1, '#22202a');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#F2D16B';
    g.font = '700 44px Pretendard, sans-serif';
    g.textAlign = 'center';
    g.fillText('그래픽카드 강화 거래소', W / 2, 120);
    g.fillStyle = '#ffffff';
    g.font = '800 72px Pretendard, sans-serif';
    g.fillText(r.nickname, W / 2, 230);
    // 최고 단계 카드
    const sp = sprite(gradeOf(maxLv).id);
    const img = new Image();
    img.src = sp.src;
    await img.decode().catch(() => {});
    g.imageSmoothingEnabled = false;
    const cw = 600,
      ch = Math.round((sp.frameH / sp.frameW) * cw);
    if (img.naturalWidth) g.drawImage(img, 0, 0, sp.frameW, sp.frameH, (W - cw) / 2, 300, cw, ch);
    g.fillStyle = gradeColor(maxLv);
    g.font = '700 48px Pretendard, sans-serif';
    g.fillText(`최고 +${maxLv}`, W / 2, 300 + ch + 80);
    g.fillStyle = '#ffffff';
    g.font = '800 120px Pretendard, sans-serif';
    g.fillText(r.rank ? `${r.rank}위` : '-', W / 2, 300 + ch + 230);
    g.fillStyle = '#9a9aa5';
    g.font = '500 40px Pretendard, sans-serif';
    g.fillText(`${r.of}명 중`, W / 2, 300 + ch + 290);
    g.fillStyle = '#ffffff';
    g.font = '700 56px Pretendard, sans-serif';
    g.fillText(`최종 자산 ${won(r.total)} G (${pct(r.change)})`, W / 2, 300 + ch + 400);
    g.fillStyle = '#9a9aa5';
    g.font = '500 34px Pretendard, sans-serif';
    g.fillText(`강화 ${enhTries}번 · 성공 ${r.stats.enhanceOk}번 · 거래 ${r.stats.trades}번`, W / 2, 300 + ch + 470);
    g.font = '400 28px Pretendard, sans-serif';
    g.fillText('가상 골드만 사용하는 게임입니다', W / 2, H - 50);
    return new Promise((res) => c.toBlob((b) => res(b), 'image/png'));
  }
  async function share() {
    const b = await makeImage();
    if (!b) return;
    const file = new File([b], 'result.png', { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: '그래픽카드 강화 거래소 결과' });
        return;
      } catch {
        /* 취소 */
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = 'result.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('결과 이미지를 저장했어요', 'success');
  }
</script>

<div class="page stack res">
  <h1 class="sr-only">최종 결과</h1>
  {#if err}
    <div class="card t-body">{err}</div>
  {:else if r}
    <div class="t-caption sub center">이벤트가 끝났어요</div>
    <div class="center"><CardGlyph level={maxLv} width={200} /></div>
    <div class="center rank">
      <span class="t-display num big">{shownRank || '–'}<small>위</small></span>
      <span class="t-caption sub">사람 참가자 {r.of}명 중</span>
    </div>
    <div class="card between t-body">
      <span class="sub">최종 자산</span>
      <span><b class="num">{gold(r.total)}</b> <span class="num t-caption {dir(r.change)}">{pct(r.change)}</span></span>
    </div>
    <div class="sgrid">
      <div class="card scell"><span class="t-micro sub">최고로 만든 카드</span><b class="num" style:color={gradeInk(maxLv)}>+{maxLv}</b></div>
      <div class="card scell"><span class="t-micro sub">강화</span><b class="num">{won(enhTries)}번</b><span class="t-micro sub num">성공 {r.stats.enhanceOk} · 타버림 {r.stats.enhanceBurn - (r.stats.cooled ?? 0)}</span></div>
      {#if r.stats.cooled}<div class="card scell"><span class="t-micro sub">쿨러로 지킨 카드</span><b class="num">{won(r.stats.cooled)}장</b></div>{/if}
      <div class="card scell"><span class="t-micro sub">조립한 +0 카드</span><b class="num">{won(r.stats.assembled)}장</b></div>
      <div class="card scell"><span class="t-micro sub">체결</span><b class="num">{won(r.stats.trades)}번</b></div>
      <div class="card scell"><span class="t-micro sub">한 번에 가장 큰 수익</span><b class="num {dir(r.stats.bestProfit ?? 0)}">{gold(r.stats.bestProfit ?? 0)}</b></div>
      <div class="card scell"><span class="t-micro sub">매입상에 판 카드</span><b class="num">{won(r.stats.dealer ?? 0)}장</b></div>
    </div>

    {#if top.length}
      <div class="card">
        <div class="t-caption sub">1~3위</div>
        {#each top as t, i}
          <div class="between t-body"><span>{['🥇', '🥈', '🥉'][i]} {t.nickname}</span><span class="num">{gold(t.total)}</span></div>
        {/each}
      </div>
    {/if}

    <Button onclick={share}><Icon name="share" size={18} /> 결과 이미지 저장·공유</Button>
    <div class="row links">
      <a class="t-caption link" href="/rank">전체 순위</a>
      <a class="t-caption link" href="/verify">강화 결과 검증하기</a>
      <a class="t-caption link" href="/vault">내 강화 기록</a>
    </div>
    <div class="t-micro sub center">서버 시드: <code class="seed">{r.seed}</code></div>
  {:else}
    <div class="center t-caption sub" style="padding:80px 0">결과를 정리하는 중…</div>
  {/if}
</div>

<style>
  .center {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
  }
  .rank .big {
    font-size: 64px;
    font-weight: 800;
    line-height: 1.1;
  }
  .rank small {
    font-size: 24px;
    margin-left: 4px;
  }
  .sgrid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 8px;
  }
  @media (min-width: 640px) {
    .sgrid {
      grid-template-columns: repeat(3, 1fr);
    }
  }
  .scell {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .scell b {
    font-size: 20px;
  }
  .stats {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .links {
    justify-content: center;
    gap: 16px;
  }
  .link {
    color: var(--accent);
  }
  .seed {
    word-break: break-all;
  }
</style>
