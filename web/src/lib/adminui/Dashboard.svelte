<script lang="ts">
  import { adm, admin, poll, go } from './store.svelte';
  import { gold, won, pct, clock, chg } from '$lib/format';
  import { ALERT_TYPES } from '$lib/admin';
  import LineChart from '$lib/components/LineChart.svelte';

  let alerts = $state<any[]>([]);
  $effect(() =>
    poll(async () => {
      // 대시보드 숫자는 상태 바가 5초마다 받아 둔다
      const a = await admin('/surveillance/alerts').catch(() => null);
      if (a) alerts = a.items.filter((x: any) => x.status === 'open').slice(0, 10);
    }, 5000),
  );
  const d = $derived(adm.dash);
  const trend = $derived((d?.trend ?? []) as any[]);
</script>

<header class="head"><h1>실시간 현황</h1></header>
{#if d}
  {#if d.integrity?.length}
    <div class="banner red">정합성 오류 {d.integrity.length}건 · {d.integrity[0]}</div>
  {/if}
  {#if d.alerts}
    <button class="banner warn" onclick={() => go('alerts')}>처리 안 한 경보 {d.alerts}건 · 경보 처리함 열기 ›</button>
  {/if}
  <div class="cols">
    <div class="main">
      <div class="kpis">
        <button class="kpi" onclick={() => go('accounts')}><span>참가자 / 접속</span><b>{d.players} / {d.online}</b></button>
        <button class="kpi" onclick={() => go('system')}><span>통화량</span><b>{gold(d.moneySupply)}</b></button>
        <button class="kpi" onclick={() => go('levels')}><span>수수료 소멸</span><b>{gold(d.fees)}</b></button>
        <button class="kpi" onclick={() => go('itemstats')}><span>상점 소멸</span><b>{gold(d.shopGold)}</b></button>
        <button class="kpi" onclick={() => go('aiperf')}><span>AI 거래 비중</span><b>{pct(d.aiShare)}</b></button>
        <button class="kpi" onclick={() => go('levels')}><span>GPU 지수</span><b>{d.index.toFixed(1)} <small class={d.indexChange >= 0 ? 'up' : 'down'}>{chg(d.indexChange)}</small></b></button>
        <button class="kpi" onclick={() => go('alerts')}><span>처리 안 한 경보</span><b class:redt={d.alerts > 0}>{d.alerts}</b></button>
        <button class="kpi" onclick={() => go('aiknobs')}><span>AI 활동 / 교체</span><b>{d.agents.agents} / {d.agents.replacements}</b></button>
        <button class="kpi" onclick={() => go('aiperf')}><span>AI 예비 자금</span><b>{gold(d.agents.pool)}</b></button>
        <button class="kpi" onclick={() => go('rumors')}><span>시장 심리</span><b>{(d.sentiment ?? 0).toFixed(2)}</b></button>
      </div>
      <div class="charts">
        <div class="card"><div class="sub">통화량 (1분)</div><LineChart points={trend.map((x) => ({ t: x.t, v: x.money }))} height={120} /></div>
        <div class="card"><div class="sub">수수료+상점 소멸 누적</div><LineChart points={trend.map((x) => ({ t: x.t, v: x.fees + (x.shop ?? 0) }))} height={120} /></div>
        <div class="card"><div class="sub">접속자</div><LineChart points={trend.map((x) => ({ t: x.t, v: x.online }))} height={120} /></div>
        <div class="card"><div class="sub">AI 거래 비중 (%)</div><LineChart points={trend.map((x) => ({ t: x.t, v: Math.round(x.aiShare * 1000) / 10 }))} height={120} /></div>
      </div>
      {#if d.rumors?.length}
        <div class="card"><b>진행 중인 소문</b>{#each d.rumors as r}<div class="sub">{r.text ?? r.kind} · {clock(r.endsAt)}까지</div>{/each}</div>
      {/if}
    </div>
    <aside class="side">
      <div class="card">
        <b>경보</b>
        {#each alerts as a (a.id)}
          <button class="feed" onclick={() => go('alerts')}><span>{ALERT_TYPES[a.type] ?? a.type}</span><span class="sub">{a.nicknames.join(', ')} · {clock(a.at)}</span></button>
        {:else}<div class="sub">없음</div>{/each}
      </div>
      <div class="card">
        <b>최근 소식</b>
        {#each d.broadcasts.slice(0, 15) as b}
          <div class="feed"><span>{b.text}</span><span class="sub">{clock(b.at)}</span></div>
        {/each}
      </div>
    </aside>
  </div>
{:else}
  <div class="sub">불러오는 중…</div>
{/if}

<style>
  .cols {
    display: grid;
    grid-template-columns: 1fr 300px;
    gap: 16px;
  }
  @media (max-width: 1100px) {
    .cols {
      grid-template-columns: 1fr;
    }
  }
  .main {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }
  .kpis {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 10px;
  }
  @media (max-width: 900px) {
    .kpis {
      grid-template-columns: repeat(2, 1fr);
    }
  }
  .kpi {
    position: relative;
    text-align: left;
    padding: 12px 14px 12px 16px;
    border-radius: 12px;
    background: var(--surface);
    border: 1px solid var(--line);
    box-shadow: var(--shadow);
    display: flex;
    flex-direction: column;
    gap: 4px;
    overflow: hidden;
    transition: transform 0.12s, border-color 0.12s;
  }
  .kpi::before {
    content: '';
    position: absolute;
    left: 0;
    top: 10px;
    bottom: 10px;
    width: 3px;
    border-radius: 0 3px 3px 0;
    background: var(--accent);
    opacity: 0.55;
  }
  .kpi:hover {
    transform: translateY(-1px);
    border-color: color-mix(in srgb, var(--accent) 40%, var(--line));
  }
  .kpi span {
    font-size: 12px;
    color: var(--text-sub);
  }
  .kpi b {
    font-size: 19px;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }
  .charts {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
  @media (max-width: 700px) {
    .charts {
      grid-template-columns: 1fr;
    }
  }
  .side {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .feed {
    display: flex;
    flex-direction: column;
    text-align: left;
    padding: 6px 0;
    border-bottom: 1px solid var(--line);
    font-size: 13px;
    width: 100%;
  }
  .redt {
    color: var(--danger);
  }
</style>
