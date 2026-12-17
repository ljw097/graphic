<script lang="ts">
  // 공정성 확인: 공개된 비밀 씨앗으로 강화 결과를 기기에서 직접 다시 계산한다.
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { api, ApiError } from '$lib/api';
  import Button from '$lib/components/Button.svelte';
  import Icon from '$lib/components/Icon.svelte';

  let seedHash = $state<string | null>(null);
  let seed = $state('');
  let message = $state('');
  let p = $state<number | null>(null);
  let serverRoll = $state<number | null>(null);
  let serverResult = $state('');
  let basis = $state<null | { p: number; bonus: number; cooler: boolean }>(null);
  let out = $state<null | { roll: number; hashOk: boolean | null; match: boolean | null; ok: boolean | null }>(null);
  let err = $state('');

  const hexBytes = (h: string) => new Uint8Array((h.match(/../g) ?? []).map((x) => parseInt(x, 16)));
  const toHex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

  onMount(async () => {
    const f = await api('/fairness/seed', { auth: false }).catch(() => null);
    seedHash = f?.seedHash ?? null;
    if (f?.seed) seed = f.seed;
    const roll = page.url.searchParams.get('roll');
    if (roll) {
      try {
        const v = await api(`/fairness/verify/${encodeURIComponent(roll)}`);
        seed = v.seed;
        message = v.message;
        // 그리스를 넣었으면 기본 확률이 아니라 적용 확률로 판정한다
        p = v.pApplied ?? v.p;
        basis = { p: v.p, bonus: v.thermalBonus ?? 0, cooler: !!v.cooler };
        serverRoll = v.roll;
        serverResult = v.result;
        await run();
      } catch (e) {
        err = e instanceof ApiError ? e.message : '기록을 불러오지 못했어요';
      }
    }
  });

  async function run() {
    err = '';
    if (!/^[0-9a-f]{64}$/i.test(seed.trim())) {
      err = '서버 시드는 16진수 64자리예요';
      return;
    }
    const key = await crypto.subtle.importKey('raw', hexBytes(seed.trim()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message.trim())));
    let v = 0;
    for (let i = 0; i < 6; i++) v = v * 256 + sig[i];
    const roll = v / 2 ** 48;
    let hashOk: boolean | null = null;
    if (seedHash) hashOk = toHex(await crypto.subtle.digest('SHA-256', hexBytes(seed.trim()))) === seedHash.toLowerCase();
    out = {
      roll,
      hashOk,
      match: serverRoll === null ? null : Math.abs(serverRoll - roll) < 1e-12,
      ok: p === null ? null : roll < p,
    };
  }
</script>

<div class="page stack">
  <header class="row">
    <button onclick={() => history.back()} aria-label="뒤로"><Icon name="back" /></button>
    <h1 class="t-title">공정성 확인</h1>
  </header>
  <div class="card t-caption">
    강화 결과는 <b>HMAC-SHA256(서버 시드, "계정번호:시도번호")</b>의 앞 6바이트를 2<sup>48</sup>로 나눈 값으로 정해져요. 이 값이 성공 확률보다 작으면 성공이에요. 서버 시드의 해시(SHA-256)는 개장 전에 공개되고, 서버 시드는 이벤트가 끝난 뒤 공개돼요. 그래서 운영자가 중간에 결과를 바꿀 수 없어요.
  </div>
  <div class="card t-micro">
    <div class="sub">공개된 시드 해시</div>
    <code class="mono">{seedHash ?? '아직 공개 전이에요'}</code>
  </div>

  <label class="field"><span class="t-caption sub">서버 시드 (이벤트 종료 후 공개)</span><input class="inp mono" bind:value={seed} placeholder="64자리 16진수" /></label>
  <label class="field"><span class="t-caption sub">메시지 (계정번호:시도번호)</span><input class="inp mono" bind:value={message} placeholder="예: 1025:3" /></label>
  <label class="field"><span class="t-caption sub">성공 확률 (선택)</span><input class="inp mono" inputmode="decimal" value={p ?? ''} oninput={(e) => (p = e.currentTarget.value ? Number(e.currentTarget.value) : null)} placeholder="예: 0.55" /></label>
  <Button onclick={run} disabled={!seed || !message}>이 기기에서 계산하기</Button>
  {#if err}<div class="t-caption danger">{err}</div>{/if}

  {#if basis}
    <div class="card t-body res">
      <div class="between"><span class="sub">기본 확률</span><span class="num">{(basis.p * 100).toFixed(0)}%</span></div>
      {#if basis.bonus > 0}<div class="between"><span class="sub">+ 서멀 그리스</span><span class="num">+{(basis.bonus * 100).toFixed(0)}%p</span></div>{/if}
      <div class="between"><span class="sub">= 적용 확률</span><b class="num">{((p ?? basis.p) * 100).toFixed(0)}%</b></div>
      {#if basis.cooler}<div class="t-caption sub">쿨러를 넣었어요. 실패하면 타지 않고 한 단계 내려가요 (판정 값에는 영향 없음).</div>{/if}
    </div>
  {/if}
  {#if out}
    <div class="card t-body res">
      <div class="between"><span class="sub">계산한 값</span><code class="mono">{out.roll.toFixed(12)}</code></div>
      {#if out.hashOk !== null}<div class="between"><span class="sub">시드 해시 일치</span><b class={out.hashOk ? 'success' : 'danger'}>{out.hashOk ? '일치해요' : '달라요'}</b></div>{/if}
      {#if out.match !== null}<div class="between"><span class="sub">서버 기록 값과 일치</span><b class={out.match ? 'success' : 'danger'}>{out.match ? '일치해요' : '달라요'}</b></div>{/if}
      {#if out.ok !== null}<div class="between"><span class="sub">판정</span><b>{out.ok ? '성공' : '실패'}{serverResult ? ` (기록: ${serverResult === 'success' ? '성공' : serverResult === 'cooled' ? '쿨러로 지킴' : '타버림'})` : ''}</b></div>{/if}
    </div>
  {/if}
</div>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .inp {
    height: 48px;
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 0 14px;
    background: var(--bg);
    color: var(--text);
    font-size: 14px;
  }
  .mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    word-break: break-all;
  }
  .res {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
</style>
