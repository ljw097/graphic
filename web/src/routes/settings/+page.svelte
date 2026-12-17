<script lang="ts">
  import { goto } from '$app/navigation';
  import { api, ApiError, clearToken } from '$lib/api';
  import { app, toast } from '$lib/state.svelte';
  import { prefs, savePrefs, FULL_FX_FROM, type Prefs } from '$lib/settings.svelte';
  import { won } from '$lib/format';
  import { disconnect } from '$lib/live';
  import * as sfx from '$lib/sound';
  import { haptic } from '$lib/haptics';
  import { sparks } from '$lib/fx';
  import Button from '$lib/components/Button.svelte';
  import Sheet from '$lib/components/Sheet.svelte';
  import CardGlyph from '$lib/components/CardGlyph.svelte';
  import Modal from '$lib/components/Modal.svelte';
  import { startTour } from '$lib/tour.svelte';

  function set<K extends keyof Prefs>(k: K, v: Prefs[K]) {
    prefs[k] = v;
    savePrefs();
  }
  let previewEl: HTMLDivElement | undefined = $state();
  function preview() {
    const r = previewEl?.getBoundingClientRect();
    if (r) sparks(r.left + r.width / 2, r.top + r.height / 2, 10, 120, 60);
    sfx.ding(false);
    haptic([20, 40, 20]);
  }

  let pinOpen = $state(false);
  let oldPin = $state('');
  let newPin = $state('');
  let pinBusy = $state(false);
  async function changePin() {
    pinBusy = true;
    try {
      await api('/me/pin', { method: 'PUT', body: { oldPin, newPin }, key: true });
      toast('PIN을 바꿨어요', 'success');
      pinOpen = false;
      oldPin = newPin = '';
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '바꾸지 못했어요', 'error');
    } finally {
      pinBusy = false;
    }
  }

  // PIN은 숫자 6자리만 (전에는 글자 6개면 버튼이 켜져 서버에서야 거절됐다)
  const pinOk = (v: string) => /^[0-9]{6}$/.test(v);
  const pinErr = $derived(newPin.length > 0 && !pinOk(newPin) ? '새 PIN은 숫자 6자리로 정해 주세요' : newPin && newPin === oldPin ? '지금 PIN과 다르게 정해 주세요' : '');

  let rulesOpen = $state(false);
  let logoutOpen = $state(false);
  async function logout() {
    logoutOpen = false;
    await api('/auth/logout', { method: 'POST', auth: false }).catch(() => {});
    clearToken();
    disconnect();
    app.authed = false;
    app.me = null;
    goto('/login');
  }
</script>

{#snippet toggle(k: 'particles' | 'shake' | 'flash' | 'sound' | 'haptics' | 'expert' | 'saver' | 'marketHint', label: string, desc = '')}
  <label class="opt">
    <span class="txt"><span class="t-body">{label}</span>{#if desc}<span class="t-micro sub">{desc}</span>{/if}</span>
    <input type="checkbox" role="switch" class="sw" checked={prefs[k]} onchange={(e) => set(k, e.currentTarget.checked)} />
  </label>
{/snippet}

{#snippet seg<T extends string>(cur: T, opts: [T, string][], onpick: (v: T) => void)}
  <div class="seg small">
    {#each opts as [v, name]}<button class:on={cur === v} onclick={() => onpick(v)}>{name}</button>{/each}
  </div>
{/snippet}

<div class="page stack">
  <h1 class="t-title">설정</h1>
  <div class="card t-body between">
    <span>{app.me?.nickname ?? ''}</span>
    <button class="t-caption sub" onclick={() => (pinOpen = true)}>PIN 바꾸기</button>
  </div>

  <h2 class="t-caption sub">화면 효과</h2>
  <section class="card group">
    <div class="opt col">
      <span class="t-body">강화 연출</span>
      {@render seg(prefs.enhanceFx, [['full', '전체 (1.8초)'], ['fast', '짧게 (0.6초)'], ['off', '끄기']], (v) => set('enhanceFx', v))}
      {#if prefs.enhanceFx === 'fast'}<span class="t-micro sub">+{FULL_FX_FROM} 이상 강화는 짧게여도 전체 연출로 보여 줘요</span>{/if}
    </div>
    {@render toggle('particles', '불꽃·조각 효과')}
    {@render toggle('shake', '화면 흔들림')}
    {@render toggle('flash', '번쩍임', '빛에 민감하다면 꺼 두세요')}
    <div class="opt col">
      <span class="t-body">움직임 줄이기</span>
      {@render seg(prefs.reduce, [['auto', '기기 설정 따름'], ['on', '켜기'], ['off', '끄기']], (v) => set('reduce', v))}
    </div>
    <div class="row prev">
      <div bind:this={previewEl}><CardGlyph level={12} width={80} /></div>
      <Button ghost small onclick={preview}>효과 미리 보기</Button>
    </div>
  </section>

  <h2 class="t-caption sub">알림·소리</h2>
  <section class="card group">
    <div class="opt col">
      <span class="t-body">다른 참가자 소식 알림</span>
      {@render seg(prefs.broadcast, [['all', '모두'], ['18', '+18 이상만'], ['off', '끄기']], (v) => set('broadcast', v))}
    </div>
    {@render toggle('sound', '효과음')}
    {#if prefs.sound}
      <label class="opt">
        <span class="t-body">소리 크기</span>
        <input type="range" min="0" max="1" step="0.05" value={prefs.volume} onchange={(e) => (set('volume', Number(e.currentTarget.value)), sfx.click())} />
      </label>
    {/if}
    {@render toggle('haptics', '진동', '안드로이드에서만 동작해요')}
  </section>

  <h2 class="t-caption sub">화면</h2>
  <section class="card group">
    <div class="opt col">
      <span class="t-body">테마</span>
      {@render seg(prefs.theme, [['auto', '기기 설정'], ['light', '밝게'], ['dark', '어둡게']], (v) => set('theme', v))}
    </div>
    <div class="opt col">
      <span class="t-body">상승·하락 색</span>
      {@render seg(prefs.updown, [['red', '상승 빨강 · 하락 파랑'], ['green', '상승 초록 · 하락 빨강']], (v) => set('updown', v))}
    </div>
    {@render toggle('expert', '전문가 보기', '더 자세한 숫자를 보여 줘요')}
    {@render toggle('saver', '데이터 절약', '실시간 갱신을 조금 느리게 받아요')}
    {@render toggle('marketHint', '거래 화면 안내 보기')}
  </section>

  <h2 class="t-caption sub">정보</h2>
  <section class="card group">
    <button class="opt" onclick={() => (rulesOpen = true)}><span class="t-body">강화 확률·비용표</span><span class="sub">›</span></button>
    <button class="opt" onclick={startTour}><span class="txt"><span class="t-body">사용 안내 다시 보기</span><span class="t-micro sub">처음 들어왔을 때 본 화면 안내를 다시 봐요</span></span><span class="sub">›</span></button>
    <a class="opt" href="/verify"><span class="t-body">공정성 확인</span><span class="sub">›</span></a>
    <div class="opt col">
      <span class="t-body">강화 결과 서버 시드 해시</span>
      <code class="t-micro sub hash">{app.event?.seedHash ?? '로비가 끝나면 공개돼요'}</code>
    </div>
  </section>

  <Button ghost kind="danger" onclick={() => (logoutOpen = true)}>로그아웃</Button>
  <div class="t-micro sub center">가상 골드만 사용하는 게임이에요. 현금으로 바꿀 수 없어요.</div>
</div>

<Sheet bind:open={pinOpen} title="PIN 바꾸기">
  <div class="stack">
    <input class="inp num" type="password" inputmode="numeric" maxlength="6" placeholder="지금 PIN" aria-label="지금 PIN" bind:value={oldPin} autocomplete="current-password" />
    <input class="inp num" type="password" inputmode="numeric" maxlength="6" placeholder="새 PIN (숫자 6자리)" aria-label="새 PIN (숫자 6자리)" bind:value={newPin} autocomplete="new-password" />
    {#if pinErr}<span class="t-caption danger" role="alert">{pinErr}</span>{/if}
    <Button busy={pinBusy} disabled={!pinOk(oldPin) || !pinOk(newPin) || !!pinErr} onclick={changePin}>바꾸기</Button>
  </div>
</Sheet>

<Modal bind:open={logoutOpen} title="로그아웃할까요?" tone="info" confirmText="로그아웃" cancelText="그만둘래요" onconfirm={logout}>
  <p class="t-body" style="margin:0">닉네임과 PIN으로 언제든 다시 들어올 수 있어요. 내 골드·카드·주문은 그대로예요.</p>
  <p class="t-caption sub" style="margin:0">PIN이 기억나지 않으면 다시 들어올 때 현장 스태프에게 초기화를 부탁해야 해요.</p>
</Modal>

<Sheet bind:open={rulesOpen} title="강화 확률·비용">
  <table class="rules num t-caption">
    <thead><tr><th>강화</th><th>성공</th><th>비용</th><th>이론 가치</th></tr></thead>
    <tbody>
      {#each app.rules?.enhance ?? [] as r}
        <tr><td>+{r.from}→+{r.to}</td><td>{(r.p * 100).toFixed(0)}%</td><td>{won(r.cost)} G</td><td class="sub">{won(r.theo)} G</td></tr>
      {/each}
    </tbody>
  </table>
  <p class="t-micro sub">실패하면 카드는 타서 사라져요. 거래 수수료는 0.25% (최소 1 G)예요.</p>
</Sheet>

<style>
  /* PC·태블릿 가로: 설정 이름과 스위치가 너무 멀어지지 않게 읽는 폭으로 */
  .page {
    max-width: 760px;
    margin: 0 auto;
    width: 100%;
  }
  .group {
    display: flex;
    flex-direction: column;
    padding: 4px 16px;
  }
  .opt {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 52px;
    padding: 8px 0;
    border-bottom: 1px solid var(--line);
    text-align: left;
    width: 100%;
  }
  .group > :last-child {
    border-bottom: 0;
  }
  .opt.col {
    flex-direction: column;
    align-items: stretch;
  }
  .txt {
    display: flex;
    flex-direction: column;
  }
  .sw {
    appearance: none;
    width: 44px;
    height: 26px;
    border-radius: 13px;
    background: var(--line);
    position: relative;
    flex: none;
    transition: background var(--quick);
    cursor: pointer;
  }
  .sw::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--knob);
    transition: transform var(--quick);
    box-shadow: var(--shadow-knob);
  }
  .sw:checked {
    background: var(--accent);
  }
  .sw:checked::after {
    transform: translateX(18px);
    background: var(--accent-fg);
  }
  .seg.small button {
    height: 32px;
    font-size: 13px;
  }
  .prev {
    padding: 10px 0;
    gap: 16px;
  }
  .hash {
    word-break: break-all;
  }
  .center {
    text-align: center;
  }
  .inp {
    height: 52px;
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 0 16px;
    font-size: 18px;
    background: var(--bg);
    color: var(--text);
  }
  .rules {
    width: 100%;
    border-collapse: collapse;
  }
  .rules th {
    text-align: left;
    color: var(--text-sub);
    font-weight: 500;
  }
  .rules td,
  .rules th {
    padding: 5px 0;
    border-bottom: 1px solid var(--line);
  }
</style>
