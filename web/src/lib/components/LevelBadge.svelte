<script lang="ts">
  import { gradeColor } from '$lib/format';
  let { level, size = 'md' }: { level: number; size?: 'sm' | 'md' | 'lg' } = $props();
  const c = $derived(gradeColor(level));
</script>

<span class="badge {size}" class:myth={level === 20} style:--c={c}>
  {#key level}<span class="n">+{level}</span>{/key}
</span>

<style>
  .badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 34px;
    height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    /* 등급색을 본문색 쪽으로 당겨 두 테마 모두 4.5:1 이상 */
    color: color-mix(in srgb, var(--c) 60%, var(--text));
    background: color-mix(in srgb, var(--c) 12%, transparent);
    font-weight: 700;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    overflow: hidden;
  }
  .sm {
    height: 18px;
    min-width: 28px;
    font-size: 11px;
    padding: 0 6px;
  }
  .lg {
    height: 30px;
    min-width: 48px;
    font-size: 17px;
    padding: 0 12px;
  }
  .myth {
    background: linear-gradient(90deg, color-mix(in srgb, var(--g-myth) 14%, transparent), color-mix(in srgb, var(--g-myth-2) 20%, transparent));
  }
  .n {
    display: inline-block;
    animation: odo 0.45s cubic-bezier(0.22, 1, 0.36, 1);
  }
  @keyframes odo {
    from {
      transform: translateY(100%);
      opacity: 0;
    }
    to {
      transform: none;
      opacity: 1;
    }
  }
</style>
