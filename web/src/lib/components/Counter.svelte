<script lang="ts">
  // 숫자가 굴러가는 카운터 (count 토큰 600ms ease-out)
  import { won } from '$lib/format';
  import { reduced } from '$lib/settings.svelte';
  let { value, suffix = '', duration = 600 }: { value: number; suffix?: string; duration?: number } = $props();
  let shown = $state(0);
  let from = 0;
  let start = 0;
  let raf = 0;
  let first = true;
  $effect(() => {
    const to = value;
    if (first || reduced() || !isFinite(to)) {
      first = false;
      shown = to;
      return;
    }
    from = shown;
    start = performance.now();
    cancelAnimationFrame(raf);
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / duration);
      const e = 1 - Math.pow(1 - k, 3);
      shown = from + (to - from) * e;
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  });
</script>

<span class="num">{won(shown)}{suffix}</span>
