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
    color: var(--c);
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
    background: linear-gradient(90deg, #c9a22722, #f2d16b33);
    color: #b8901d;
  }
  .n {
    display: inline-block;
    animation: odo 0.45s cubic-bezier(0.34, 1.4, 0.4, 1);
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
