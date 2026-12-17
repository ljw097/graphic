<script lang="ts">
  import { admin, poll, run, ask } from './store.svelte';
  import { clock, won } from '$lib/format';
  import { ROLE_NAMES, type OpRole } from '$lib/admin';
  import LineChart from '$lib/components/LineChart.svelte';
  let { screen }: { screen: 'system' | 'snapshots' | 'operators' } = $props();
  const mb = (b: number | null | undefined) => (b == null ? '–' : `${won(b / 1048576)} MB`);

  let sys = $state<any>(null);
  async function loadSys() {
    sys = await admin('/system');
  }

  let lastSnap = $state(0);
  async function snapNow() {
    const a = await ask({ title: '지금 스냅샷 저장', effect: '참가자에게 보이는 변화는 없어요' });
    if (!a.ok) return;
    const r: any = await run('스냅샷 저장', () => admin('/snapshots', { method: 'POST' }));
    if (r) lastSnap = r.at;
  }
  async function download() {
    const j = await admin('/snapshots/download');
    const blob = new Blob([JSON.stringify(j)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `state-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '')}.json`;
    a.click();
  }

  let ops = $state<any>(null);
  let nf = $state({ username: '', name: '', role: 'staff' as OpRole, password: '' });
  async function loadOps() {
    ops = await admin('/operators');
  }
  async function create() {
    const a = await ask({ title: `운영자 '${nf.name}' 추가 (${ROLE_NAMES[nf.role]})`, effect: '참가자에게 보이는 변화는 없어요' });
    if (!a.ok) return;
    if (await run('운영자 추가', () => admin('/operators', { method: 'POST', body: nf }))) nf = { username: '', name: '', role: 'staff', password: '' };
    loadOps();
  }
  async function patch(o: any, body: any, label: string) {
    const a = await ask({ title: `${o.name}: ${label}`, effect: '참가자에게 보이는 변화는 없어요', danger: body.locked === true });
    if (a.ok) await run(label, () => admin(`/operators/${o.id}`, { method: 'PATCH', body }));
    loadOps();
  }
  async function resetPw(o: any) {
    const pw = prompt(`${o.name}의 새 비밀번호 (10자 이상)`);
    if (pw) await patch(o, { password: pw }, '비밀번호 재설정');
  }

  $effect(() => {
    if (screen === 'system') return poll(loadSys, 10_000);
    if (screen === 'snapshots') return poll(loadSys, 15_000);
    return poll(loadOps, 30_000);
  });
</script>

{#if screen === 'system'}
  <header class="head"><h1>서버 상태</h1></header>
  {#if sys}
    <div class="kpis">
      <div class="kpi"><span>이벤트 루프 지연 p95</span><b class:redt={sys.lagP95 > 100}>{sys.lagP95} ms</b></div>
      <div class="kpi"><span>메모리 (RSS / 힙)</span><b>{mb(sys.memory.rss)} / {mb(sys.memory.heap)}</b></div>
      <div class="kpi"><span>웹소켓 연결</span><b>{won(sys.ws)}</b></div>
      <div class="kpi"><span>마지막 스냅샷</span><b class:redt={sys.snapshotAt && Date.now() - sys.snapshotAt > 120_000}>{sys.snapshotAt ? clock(sys.snapshotAt) : '없음'}</b></div>
      <div class="kpi"><span>장부 파일</span><b>{mb(sys.ledgerSize)}</b></div>
      <div class="kpi"><span>디스크 여유</span><b class:redt={sys.diskFree !== null && sys.diskFree < 500 * 1048576}>{mb(sys.diskFree)}</b></div>
    </div>
    <div class="grid3">
      <div class="card"><div class="sub">지연 p95 (ms)</div><LineChart points={sys.trend.map((x: any) => ({ t: x.t, v: x.lag }))} height={110} /></div>
      <div class="card"><div class="sub">메모리 (MB)</div><LineChart points={sys.trend.map((x: any) => ({ t: x.t, v: Math.round(x.rss / 1048576) }))} height={110} /></div>
      <div class="card"><div class="sub">웹소켓 연결</div><LineChart points={sys.trend.map((x: any) => ({ t: x.t, v: x.ws }))} height={110} /></div>
    </div>
    <div class="sub">가동 {Math.floor(sys.uptime / 3600)}시간 {Math.floor((sys.uptime % 3600) / 60)}분 · 부하 {sys.load.map((x: number) => x.toFixed(2)).join(' / ')}</div>
  {/if}
{:else if screen === 'snapshots'}
  <header class="head"><h1>스냅샷</h1></header>
  <div class="card form">
    <div>마지막 자동 저장: {sys?.snapshotAt ? clock(sys.snapshotAt) : '–'}{lastSnap ? ` · 방금 저장 ${clock(lastSnap)}` : ''}</div>
    <div class="row gap"><button class="btn primary" onclick={snapNow}>지금 저장</button><button class="btn" onclick={download}>내려받기 (state.json)</button></div>
  </div>
{:else}
  <header class="head"><h1>운영자 계정</h1></header>
  {#if ops}
    <table class="tbl">
      <thead><tr><th>이름</th><th>아이디</th><th>역할</th><th>상태</th><th>마지막 로그인</th><th></th></tr></thead>
      <tbody>
        {#each ops.items as o (o.id)}
          <tr>
            <td>{o.name}</td><td class="mono">{o.username}</td>
            <td><select class="inp" value={o.role} onchange={(e) => patch(o, { role: e.currentTarget.value }, `역할을 ${ROLE_NAMES[e.currentTarget.value as OpRole]}(으)로`)}>{#each Object.entries(ROLE_NAMES) as [k, n]}<option value={k}>{n}</option>{/each}</select></td>
            <td>{o.locked ? '잠김' : '사용 중'}</td>
            <td class="sub">{o.lastLoginAt ? clock(o.lastLoginAt) : '–'}</td>
            <td class="row gap"><button class="btn" onclick={() => patch(o, { locked: !o.locked }, o.locked ? '잠금 해제' : '잠그기')}>{o.locked ? '잠금 해제' : '잠그기'}</button><button class="btn" onclick={() => resetPw(o)}>비밀번호</button></td>
          </tr>
        {/each}
      </tbody>
    </table>
    <div class="card form">
      <b>운영자 추가</b>
      <div class="row gap wrap">
        <input class="inp" placeholder="아이디 (영문 소문자·숫자 3~20)" bind:value={nf.username} autocomplete="off" />
        <input class="inp" placeholder="이름 (감사 로그에 남아요)" bind:value={nf.name} />
        <select class="inp" bind:value={nf.role}>{#each Object.entries(ROLE_NAMES) as [k, n]}<option value={k}>{n}</option>{/each}</select>
        <input class="inp" type="password" placeholder="비밀번호 (10자 이상)" bind:value={nf.password} autocomplete="new-password" />
        <button class="btn primary" disabled={!nf.username || !nf.name || nf.password.length < 10} onclick={create}>추가</button>
      </div>
    </div>
    <h3>설정값 (비밀값은 가림)</h3>
    <table class="tbl"><tbody>{#each Object.entries(ops.config) as [k, v]}<tr><td class="mono">{k}</td><td>{String(v)}</td></tr>{/each}</tbody></table>
  {/if}
{/if}

<style>
  .kpis {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
    margin-bottom: 10px;
  }
  .kpi {
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid var(--line);
    display: flex;
    flex-direction: column;
  }
  .kpi span {
    font-size: 12px;
    color: var(--text-sub);
  }
  .kpi b {
    font-size: 17px;
  }
  .grid3 {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
    margin-bottom: 8px;
  }
  .form {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 12px;
  }
  .gap {
    gap: 8px;
  }
  .wrap {
    flex-wrap: wrap;
  }
  .mono {
    font-family: ui-monospace, Menlo, monospace;
  }
  .redt {
    color: var(--danger);
  }
  h3 {
    font-size: 14px;
    margin: 14px 0 4px;
  }
</style>
