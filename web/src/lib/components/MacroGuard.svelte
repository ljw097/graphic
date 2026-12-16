<script lang="ts">
  // 매크로 차단 확인 창: 잠기면 화면을 막고, 무작위 자리에 놓인 숫자를 1부터 순서대로 누르게 한다.
  // 자리가 매번 바뀌어서 좌표를 기록해 반복하는 매크로로는 풀 수 없다.
  import { fade, scale } from 'svelte/transition';
  import { macro, unlock } from '$lib/macro.svelte';
  import { haptic } from '$lib/haptics';

  const N = 4;
  let now = $state(Date.now());
  let tiles = $state<{ n: number; x: number; y: number }[]>([]);
  let next = $state(1);
  let wrong = $state(0);
  let box: HTMLDivElement | undefined = $state();

  const waitMs = $derived(Math.max(0, macro.readyAt - now));

  function shuffle() {
    // 겹치지 않게 칸을 나눠 무작위로 놓는다 (3×3 칸 중 4칸, 칸 안에서도 조금씩 흔든다)
    const cells = [0, 1, 2, 3, 4, 5, 6, 7, 8].sort(() => Math.random() - 0.5).slice(0, N);
    const nums = Array.from({ length: N }, (_, i) => i + 1).sort(() => Math.random() - 0.5);
    tiles = cells.map((c, i) => ({
      n: nums[i],
      x: (c % 3) * 30 + 3 + Math.random() * 10,
      y: Math.floor(c / 3) * 30 + 3 + Math.random() * 10,
    }));
    next = 1;
  }

  function press(e: MouseEvent, n: number) {
    // 스크립트가 만든 클릭은 받지 않는다
    if (!e.isTrusted) return;
    if (n !== next) {
      wrong++;
      haptic([30, 40, 30]);
      shuffle();
      return;
    }
    haptic(10);
    if (next === N) {
      unlock();
      return;
    }
    next++;
  }

  $effect(() => {
    if (!macro.locked) return;
    shuffle();
    wrong = 0;
    const iv = setInterval(() => (now = Date.now()), 250);
    return () => clearInterval(iv);
  });

  $effect(() => {
    if (macro.locked && waitMs === 0) box?.querySelector<HTMLButtonElement>('button')?.focus();
  });
</script>

{#if macro.locked}
  <div class="scrim" transition:fade={{ duration: 150 }} aria-hidden="true"></div>
  <div class="wrap" role="presentation">
    <div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="mg-title" aria-describedby="mg-desc" transition:scale={{ duration: 160, start: 0.94 }}>
      <h2 id="mg-title" class="t-headline">사람인지 확인할게요</h2>
      <p id="mg-desc" class="t-body sub">
        {macro.reason || '반복 입력이 감지됐어요'}. 확인이 끝날 때까지 조립·강화·주문이 멈춰요.
      </p>
      {#if waitMs > 0}
        <div class="wait t-title num" role="timer">{Math.ceil(waitMs / 1000)}초 뒤에 확인할 수 있어요</div>
        <p class="t-caption sub">짧은 시간에 여러 번 감지돼서 잠깐 기다려야 해요.</p>
      {:else}
        <p class="t-body">숫자를 <b>1부터 {N}까지</b> 순서대로 눌러 주세요.</p>
        {#key wrong}
        <div class="pad" bind:this={box} class:shake={wrong > 0}>
            {#each tiles as t (t.n)}
              <button
                class="tile num"
                class:done={t.n < next}
                style:left="{t.x}%"
                style:top="{t.y}%"
                disabled={t.n < next}
                aria-label="{t.n}번"
                onclick={(e) => press(e, t.n)}>{t.n}</button
              >
            {/each}
        </div>
        {/key}
        {#if wrong}<p class="t-caption danger" role="status">순서가 달라요. 자리를 바꿨으니 다시 1부터 눌러 주세요.</p>{/if}
      {/if}
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: var(--scrim-strong);
    z-index: 90;
  }
  .wrap {
    position: fixed;
    inset: 0;
    z-index: 91;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }
  .dlg {
    width: min(360px, 100%);
    background: var(--bg);
    border-radius: 20px;
    padding: 22px 20px 20px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
  }
  .dlg p {
    margin: 0;
    word-break: keep-all;
  }
  .wait {
    text-align: center;
    padding: 24px 0 8px;
  }
  .pad {
    position: relative;
    width: 100%;
    aspect-ratio: 1;
    border-radius: 14px;
    background: var(--surface);
  }
  .pad.shake {
    animation: shake 0.3s;
  }
  @keyframes shake {
    25% {
      transform: translateX(-6px);
    }
    75% {
      transform: translateX(6px);
    }
  }
  .tile {
    position: absolute;
    width: 18%;
    aspect-ratio: 1;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--bg);
    font-size: 22px;
    font-weight: 700;
    color: var(--text);
    cursor: pointer;
  }
  .tile.done {
    background: var(--accent);
    color: var(--on-color);
    border-color: transparent;
  }
</style>
