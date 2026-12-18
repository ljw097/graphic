<script lang="ts">
  // 도트 그래픽카드 그림. 팬은 스프라이트 프레임을 넘겨 돌린다.
  import { gradeOf, gradeColor } from '$lib/format';
  import { sprite, version } from '$lib/pixel/sprites.svelte';

  let {
    level = 0,
    width = 160,
    spin = 'slow',
    burned = false,
    heat = 0,
    shake = false,
    glow = true,
  }: {
    level?: number;
    width?: number;
    spin?: 'stop' | 'slow' | 'normal' | 'fast' | 'max';
    burned?: boolean;
    heat?: number;
    shake?: boolean;
    glow?: boolean;
  } = $props();

  const grade = $derived(gradeOf(level).id);
  const sp = $derived((version.v, sprite(grade, burned, level)));
  const scale = $derived(width / sp.frameW);
  const height = $derived(Math.round(sp.frameH * scale));
  const color = $derived(gradeColor(level));
  const speed = $derived(
    burned || spin === 'stop' ? 0 : { slow: 1.2, normal: 0.6, fast: 0.25, max: 0.12 }[spin] * (level >= 15 && spin === 'slow' ? 0.5 : 1),
  );
</script>

<div
  class="glyph"
  class:glow={glow && level >= 10 && !burned}
  class:sheen={level >= 15 && !burned}
  class:shake
  style:--w="{width}px"
  style:--h="{height}px"
  style:--c={color}
  style:--heat={heat}
  role="img"
  aria-label={burned ? '타버린 카드' : `+${level} 그래픽카드`}
>
  <div
    class="sprite"
    class:smooth={scale < 1}
    style:background-image="url({sp.src})"
    style:background-size="{sp.frameW * sp.frames * scale}px {height}px"
    style:--frames={sp.frames}
    style:--fw="{-sp.frameW * sp.frames * scale}px"
    style:animation-duration="{speed || 1}s"
    style:animation-play-state={speed && sp.frames > 1 ? 'running' : 'paused'}
  ></div>
  {#if heat > 0}<div class="heat"></div>{/if}
</div>

<style>
  .glyph {
    position: relative;
    width: var(--w);
    height: var(--h);
    flex: none;
  }
  .sprite {
    width: 100%;
    height: 100%;
    image-rendering: pixelated;
    image-rendering: crisp-edges;
    background-repeat: no-repeat;
    animation-name: fan;
    animation-timing-function: steps(var(--frames));
    animation-iteration-count: infinite;
  }
  /* 원본보다 작게 그릴 때는 픽셀을 건너뛰지 않게 부드럽게 줄인다 */
  .smooth {
    image-rendering: auto;
  }
  @keyframes fan {
    from {
      background-position: 0 0;
    }
    to {
      background-position: var(--fw) 0;
    }
  }
  .glow .sprite {
    filter: drop-shadow(0 0 8px color-mix(in srgb, var(--c) 55%, transparent));
  }
  .sheen::after {
    content: '';
    position: absolute;
    inset: 0;
    pointer-events: none;
    background: linear-gradient(105deg, transparent 35%, rgba(255, 255, 255, 0.35) 50%, transparent 65%);
    background-size: 250% 100%;
    mix-blend-mode: overlay;
    animation: sheen 3s infinite;
  }
  @keyframes sheen {
    0% {
      background-position: 150% 0;
    }
    40%,
    100% {
      background-position: -100% 0;
    }
  }
  .heat {
    position: absolute;
    inset: -20% 0 30% 0;
    pointer-events: none;
    background: radial-gradient(ellipse at 50% 80%, rgba(255, 120, 40, calc(var(--heat) * 0.35)), transparent 70%);
    filter: blur(6px);
    animation: haze 0.5s infinite alternate ease-in-out;
  }
  @keyframes haze {
    from {
      transform: translateY(0) scaleX(1);
    }
    to {
      transform: translateY(-4px) scaleX(1.04);
    }
  }
  .shake {
    animation: jitter 0.08s infinite;
  }
  @keyframes jitter {
    0% {
      transform: translate(1px, 0);
    }
    50% {
      transform: translate(-1px, 1px);
    }
    100% {
      transform: translate(0, -1px);
    }
  }
</style>
