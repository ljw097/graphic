<script lang="ts">
  import { admin, poll, run, ask, allowed, go } from './store.svelte';
  import { clock } from '$lib/format';
  import { ALERT_TYPES, downloadText, csvCell } from '$lib/admin';
  let { screen }: { screen: 'alerts' | 'sessions' | 'audit' } = $props();

  // ── 경보 ──
  let alerts = $state<any[]>([]);
  let filter = $state<'open' | 'all'>('open');
  let sel = $state<any>(null);
  let note = $state('');
  const ICON: Record<string, string> = { macro: '⌨', wash: '⇄', integrity: '≠', ai_replace_cap: '⚙' };
  async function loadAlerts() {
    alerts = (await admin('/surveillance/alerts')).items;
    if (sel) sel = alerts.find((a) => a.id === sel.id) ?? null;
  }
  const shown = $derived(filter === 'open' ? alerts.filter((a) => a.status === 'open') : alerts);
  async function decide(status: 'closed' | 'actioned') {
    const a = await ask({ title: status === 'closed' ? '정상으로 판단' : '조치함으로 닫기', effect: '참가자에게 보이는 변화는 없어요 (처리 메모는 감사 로그에 남아요)' });
    if (!a.ok) return;
    if (await run('경보 처리', () => admin(`/surveillance/alerts/${sel.id}`, { method: 'PATCH', body: { status, note } }))) note = '';
    loadAlerts();
  }
  const evRows = (e: any) => (e && typeof e === 'object' ? Object.entries(e) : [['내용', String(e ?? '')]]);

  // ── 세션 ──
  let ses = $state<any>(null);
  let venue = $state('');
  async function loadSes() {
    ses = await admin('/sessions' + (venue ? `?venue=${encodeURIComponent(venue)}` : ''));
  }
  async function revoke(a: any) {
    const r = await ask({ title: `${a.nickname} 님 강제 로그아웃`, effect: '참가자 화면이 로그인 화면으로 돌아가요' });
    if (r.ok) await run('강제 로그아웃', () => admin(`/sessions/${a.id}/revoke`, { method: 'POST' }));
  }

  // ── 감사 로그 ──
  let audit = $state<any>(null);
  let aq = $state('');
  async function loadAudit() {
    audit = await admin('/audit-logs');
  }
  const auditRows = $derived(
    audit ? audit.items.filter((x: any) => !aq || JSON.stringify(x).toLowerCase().includes(aq.toLowerCase())) : [],
  );
  const fmt = (v: unknown) => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  function exportAudit() {
    const rows = ['seq,at,operator,role,action,target,reason,before,after,ip,hash'];
    for (const x of audit.items) rows.push([x.seq, new Date(x.at).toISOString(), x.operator, x.role, x.action, x.target, x.reason, x.before, x.after, x.ip, x.hash].map(csvCell).join(','));
    downloadText('audit.csv', rows.join('\n'));
  }

  $effect(() => {
    if (screen === 'alerts') return poll(loadAlerts, 10_000);
    if (screen === 'sessions') return poll(loadSes, 15_000);
    return poll(loadAudit, 10_000);
  });
</script>

{#if screen === 'alerts'}
  <header class="head"><h1>경보 처리함</h1>
    <div class="acts"><select class="inp" bind:value={filter} aria-label="보기"><option value="open">처리 안 한 것</option><option value="all">전체</option></select></div>
  </header>
  <div class="split" class:has={!!sel}>
    <ul class="alist">
      {#each shown as a (a.id)}
        <li><button class:on={sel?.id === a.id} onclick={() => { sel = a; note = ''; }}>
          <span class="ic">{ICON[a.type] ?? '!'}</span>
          <span class="grow"><b>{ALERT_TYPES[a.type] ?? a.type}</b><br /><span class="sub">{clock(a.at)} · 계정 {a.accounts.length}개</span></span>
          <span class="badge" class:bad={a.status === 'open'}>{a.status === 'open' ? '열림' : a.status === 'actioned' ? '조치함' : '정상'}</span>
        </button></li>
      {:else}<li class="sub">없음</li>{/each}
    </ul>
    {#if sel}
      <div class="card adet">
        <button class="btn back" onclick={() => (sel = null)}>‹ 목록</button>
        <h2>{ALERT_TYPES[sel.type] ?? sel.type} <span class="sub">#{sel.id} · {clock(sel.at)}</span></h2>
        <table class="tbl"><tbody>{#each evRows(sel.evidence) as [k, v]}<tr><td class="sub">{k}</td><td>{fmt(v)}</td></tr>{/each}</tbody></table>
        <div><b>관련 계정</b></div>
        <div class="row gap wrap">
          {#each sel.accounts as id, i}<button class="link" onclick={() => go('accounts', { account: id })}>{sel.nicknames[i]} #{id}</button>{/each}
          {#if sel.accounts.length === 2}<button class="link" onclick={() => go('trades')}>두 계정 사이 체결 보기 ›</button>{/if}
        </div>
        {#if sel.note}<div class="sub">처리: {sel.by} · {sel.note}</div>{/if}
        {#if sel.status === 'open'}
          {#if allowed('operator')}
            <textarea class="inp ta" bind:value={note} maxlength="200" placeholder="처리 메모 (선택)" aria-label="처리 메모"></textarea>
            <div class="row gap"><button class="btn" onclick={() => decide('closed')}>정상으로 판단</button><button class="btn red" onclick={() => decide('actioned')}>조치함</button></div>
          {:else}
            <div class="sub">처리는 운영자 이상만 할 수 있어요</div>
          {/if}
        {/if}
      </div>
    {/if}
  </div>
{:else if screen === 'sessions'}
  <header class="head"><h1>접속·세션</h1>
    <div class="acts"><input class="inp" placeholder="행사장 IP (비우면 자동)" bind:value={venue} onchange={loadSes} aria-label="행사장 IP" /></div>
  </header>
  {#if ses}
    <div class="sub">행사장 공유기: {ses.venueIp || '찾지 못함'} (목록 맨 아래, 의심에서 제외)</div>
    <table class="tbl">
      <thead><tr><th>묶음</th><th class="r">계정 수</th><th>계정</th></tr></thead>
      <tbody>
        {#each ses.items as g (g.kind + g.key)}
          <tr class:venue={g.venue}>
            <td>{g.kind === 'ip' ? 'IP' : '기기'} <span class="mono">{g.key}</span>{g.venue ? ' · 행사장' : ''}</td>
            <td class="r num">{g.accounts.length}</td>
            <td>
              {#each g.accounts.slice(0, 12) as a}
                <span class="chipx"><button class="link" onclick={() => go('accounts', { account: a.id })}>{a.nickname}</button>{#if !g.venue}<button class="x" title="강제 로그아웃" aria-label="{a.nickname} 강제 로그아웃" onclick={() => revoke(a)}>⏏</button>{/if}</span>
              {/each}
              {#if g.accounts.length > 12}<span class="sub">외 {g.accounts.length - 12}명</span>{/if}
            </td>
          </tr>
        {:else}<tr><td colspan="3" class="sub">여러 계정이 겹친 묶음이 없어요</td></tr>{/each}
      </tbody>
    </table>
  {/if}
{:else}
  <header class="head"><h1>감사 로그</h1>
    <div class="acts"><input class="inp" placeholder="거르기" bind:value={aq} aria-label="거르기" />{#if audit}<button class="btn" onclick={exportAudit}>CSV 내보내기</button>{/if}</div>
  </header>
  {#if audit}
    <div class="banner" class:ok={audit.chain.ok} class:red={!audit.chain.ok}>해시 사슬 {audit.chain.ok ? '정상' : `끊김 (#${audit.chain.brokenAt ?? '?'})`} · {audit.chain.count ?? audit.items.length}건</div>
    <div class="tblwrap">
      <table class="tbl">
        <thead><tr><th>시각</th><th>운영자</th><th>역할</th><th>동작</th><th>대상</th><th>사유</th><th>변경 전 → 후</th></tr></thead>
        <tbody>
          {#each auditRows.slice(0, 500) as x (x.seq)}
            <tr><td class="sub">{clock(x.at)}</td><td>{x.operator}</td><td class="sub">{x.role}</td><td>{x.action}</td><td class="mono">{fmt(x.target)}</td><td>{x.reason ?? ''}</td><td class="mono sub">{x.before !== undefined || x.after !== undefined ? `${fmt(x.before)} → ${fmt(x.after)}` : ''}</td></tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
{/if}

<style>
  .split {
    display: grid;
    grid-template-columns: 340px minmax(0, 1fr);
    gap: 12px;
    align-items: start;
  }
  @media (max-width: 767px) {
    .split {
      grid-template-columns: 1fr;
    }
    .split.has .alist {
      display: none;
    }
  }
  .alist {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: calc(100vh - 180px);
    overflow: auto;
  }
  .alist button {
    width: 100%;
    display: flex;
    gap: 10px;
    align-items: center;
    text-align: left;
    padding: 10px;
    border-bottom: 1px solid var(--line);
    font-size: 13px;
  }
  .alist button.on {
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }
  .ic {
    width: 28px;
    height: 28px;
    border-radius: 8px;
    display: grid;
    place-items: center;
    background: var(--line);
  }
  .grow {
    flex: 1;
  }
  .adet {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .adet h2 {
    font-size: 17px;
    margin: 0;
  }
  .back {
    align-self: flex-start;
  }
  @media (min-width: 768px) {
    .back {
      display: none;
    }
  }
  .ta {
    min-height: 70px;
    padding: 8px;
  }
  .gap {
    gap: 8px;
  }
  .wrap {
    flex-wrap: wrap;
  }
  .venue td {
    opacity: 0.55;
  }
  .chipx {
    display: inline-flex;
    gap: 2px;
    margin-right: 8px;
  }
  .x {
    color: var(--danger);
    min-width: 28px;
    min-height: 28px;
    border-radius: 6px;
  }
  .x:hover {
    background: color-mix(in srgb, var(--danger) 12%, transparent);
  }
  .mono {
    font-family: ui-monospace, Menlo, monospace;
    font-size: 12px;
    word-break: break-all;
  }
</style>
