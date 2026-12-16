<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { api, setToken, ApiError } from '$lib/api';
  import { app } from '$lib/state.svelte';
  import { bootSession } from '$lib/session';
  import CardGlyph from '$lib/components/CardGlyph.svelte';
  import Button from '$lib/components/Button.svelte';

  let code = $state('');
  let nickname = $state('');
  let pin = $state('');
  let status = $state<'' | 'ok' | 'exists' | 'bad'>('');
  let reason = $state('');
  let error = $state('');
  let busy = $state(false);
  let timer: ReturnType<typeof setTimeout>;

  onMount(() => {
    const c = page.url.searchParams.get('code');
    if (c) code = c.toUpperCase();
  });

  function onNick() {
    clearTimeout(timer);
    status = '';
    if (!nickname.trim()) return;
    timer = setTimeout(async () => {
      try {
        const r = await api(`/auth/nickname?q=${encodeURIComponent(nickname.trim())}`, { auth: false });
        status = r.ok ? 'ok' : r.exists ? 'exists' : 'bad';
        reason = r.reason ?? '';
      } catch {
        status = '';
      }
    }, 300);
  }

  async function submit(e: Event) {
    e.preventDefault();
    error = '';
    busy = true;
    try {
      const r = await api('/auth/enter', { method: 'POST', body: { code, nickname: nickname.trim(), pin }, auth: false, key: true });
      setToken(r.accessToken, r.expiresAt);
      await bootSession();
      // 이동은 레이아웃의 라우팅 규칙이 처리
    } catch (err) {
      error = err instanceof ApiError ? err.message : '입장하지 못했어요';
      if (err instanceof ApiError && err.details?.left !== undefined) error += ` (남은 기회 ${err.details.left}번)`;
    } finally {
      busy = false;
    }
  }
  const returning = $derived(status === 'exists');
  void app;
</script>

<div class="wrap">
  <form class="login" onsubmit={submit}>
    <div class="logo">
      <CardGlyph level={20} width={96} />
      <h1 class="t-title">그래픽카드 강화 거래소</h1>
      <p class="t-caption sub">그래픽카드를 조립하고 강화하고 매매해서 총자산 1위에 도전하세요</p>
    </div>

    <label class="field">
      <span class="t-caption sub">입장 코드</span>
      <input class="num" bind:value={code} maxlength="9" autocomplete="off" autocapitalize="characters" placeholder="현장 QR 또는 안내 코드" required />
    </label>
    <label class="field">
      <span class="t-caption sub">닉네임</span>
      <input bind:value={nickname} oninput={onNick} maxlength="12" autocomplete="nickname" placeholder="2~12자" required />
      {#if status === 'ok'}<span class="t-caption success">사용 가능</span>{/if}
      {#if status === 'exists'}<span class="t-caption" style="color:var(--warn-ink)">이미 있어요 · 내 닉네임이면 PIN으로 다시 들어오세요</span>{/if}
      {#if status === 'bad'}<span class="t-caption danger">{reason}</span>{/if}
    </label>
    <label class="field">
      <span class="t-caption sub">PIN 6자리 {returning ? '' : '(다른 기기에서 다시 들어올 때 써요)'}</span>
      <input class="num pin" bind:value={pin} inputmode="numeric" pattern={'[0-9]{6}'} maxlength="6" type="password" autocomplete={returning ? 'current-password' : 'new-password'} placeholder="●●●●●●" required />
    </label>

    {#if error}<p class="t-caption danger" role="alert">{error}</p>{/if}
    <Button type="submit" {busy}>{returning ? '다시 들어오기' : '입장하기'}</Button>
  </form>
</div>

<style>
  .wrap {
    min-height: 100dvh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px var(--pad) calc(24px + var(--safe-b));
  }
  .login {
    width: 100%;
    max-width: 380px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .logo {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 8px;
    margin-bottom: 12px;
  }
  h1 {
    margin: 4px 0 0;
  }
  p {
    margin: 0;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  input {
    height: 48px;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--bg);
    padding: 0 14px;
    font-size: 17px;
  }
  input:focus {
    outline: none;
    border-color: var(--text);
  }
  .pin {
    letter-spacing: 0.3em;
  }
</style>
