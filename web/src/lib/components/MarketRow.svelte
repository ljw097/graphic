<script lang="ts">
  import type { Ticker } from '$lib/state.svelte';
  import { mss, chg } from '$lib/format';
  import { serverNow, app } from '$lib/state.svelte';
  import LevelBadge from './LevelBadge.svelte';
  import Price from './Price.svelte';
  import Spark from './Spark.svelte';

  let { t, held = 0, closing = false, href = '' }: { t: Ticker; held?: number; closing?: boolean; href?: string } = $props();
  const now = $derived((app.now, serverNow()));
  const vi = $derived(t.viUntil > now ? t.viUntil - now : 0);
</script>

<a class="mrow" href={href || `/market/${t.level}`}>
  <span class="lv"><LevelBadge level={t.level} /> <span class="t-caption sub">카드</span></span>
  <span class="px">
    {#if closing && t.expected}
      <span class="num t-caption sub">예상</span> <Price price={t.expected} />
    {:else}
      <Price price={t.price} muted={t.noTrade} flash={t.flash} flashKey={t.flashAt} />
    {/if}
    <span class="meta t-micro">
      {#if t.halted}<span class="pill">점검 중</span>
      {:else if vi}<span class="pill">VI {mss(vi)}</span>
      {:else if t.atHigh}<span class="pill">상한가</span>
      {:else if t.atLow}<span class="pill">하한가</span>
      {:else if t.noTrade}<span class="sub">거래 없음</span>
      {:else}<span class="num {t.changePct > 0 ? 'up' : t.changePct < 0 ? 'down' : 'sub'}">{chg(t.changePct)}</span>{/if}
    </span>
  </span>
  <Spark data={t.spark} />
  <span class="held num t-caption" aria-label={held ? `보유 ${held}장` : undefined}>{held || ''}</span>
</a>

<style>
  .mrow {
    display: grid;
    grid-template-columns: 84px 1fr 64px 28px;
    align-items: center;
    gap: 8px;
    min-height: 60px;
    border-bottom: 1px solid var(--line);
  }
  .lv {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .px {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    font-weight: 600;
  }
  .meta {
    margin-top: 2px;
  }
  .pill {
    background: color-mix(in srgb, var(--warn) 14%, transparent);
    color: var(--warn-ink);
    border-radius: 999px;
    padding: 1px 6px;
    font-weight: 600;
  }
  @media (hover: hover) {
    .mrow:hover {
      background: color-mix(in srgb, var(--surface) 70%, transparent);
    }
  }
  .held {
    text-align: right;
    color: var(--text-sub);
  }
</style>
