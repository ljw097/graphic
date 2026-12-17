<script lang="ts">
  // 가격 + 등락률. 새 체결가가 오면 배경이 300ms 번쩍인다 (1초에 1번 이하).
  import { won, dir, chg } from '$lib/format';
  import { prefs, reduced } from '$lib/settings.svelte';
  let {
    price,
    change = null,
    flashKey = 0,
    flash = '',
    muted = false,
    unit = true,
  }: { price: number; change?: number | null; flashKey?: number; flash?: string; muted?: boolean; unit?: boolean } = $props();
  const canFlash = $derived(prefs.flash && !reduced());
</script>

<span class="price" class:muted>
  {#key flashKey}
    <span class="p num" class:fu={canFlash && flash === 'up'} class:fd={canFlash && flash === 'down'}>{won(price)}{unit ? ' G' : ''}</span>
  {/key}
  {#if change !== null}
    <span class="c num {dir(change)}">{chg(change)}</span>
  {/if}
</span>

<style>
  .price {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 8px;
    min-width: 0;
  }
  .p,
  .c {
    white-space: nowrap;
  }
  .p {
    border-radius: 4px;
    padding: 0 2px;
    margin: 0 -2px;
  }
  .fu {
    animation: fu 0.3s ease-out;
  }
  .fd {
    animation: fd 0.3s ease-out;
  }
  @keyframes fu {
    from {
      background: color-mix(in srgb, var(--up) 12%, transparent);
    }
  }
  @keyframes fd {
    from {
      background: color-mix(in srgb, var(--down) 12%, transparent);
    }
  }
  .c {
    font-size: 13px;
    font-weight: 600;
    color: var(--text-sub);
  }
  .c.up {
    color: var(--up);
  }
  .c.down {
    color: var(--down);
  }
  .muted .p {
    color: var(--text-sub);
  }
</style>
