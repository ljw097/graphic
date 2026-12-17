<script lang="ts">
  // 개인 계정 로그인. 운영자 계정이 하나도 없으면 ADMIN_TOKEN으로 첫 책임자 계정을 만든다.
  import { admin, setToken } from '$lib/admin';
  let { onok }: { onok: () => void } = $props();
  let mode = $state<'login' | 'boot'>('login');
  let username = $state('');
  let password = $state('');
  let token = $state('');
  let name = $state('');
  let err = $state('');
  let busy = $state(false);
  async function login() {
    err = '';
    busy = true;
    try {
      const r = await admin('/auth/login', { method: 'POST', body: { username: username.trim(), password }, token: '' });
      setToken(r.token);
      onok();
    } catch (e) {
      err = e instanceof Error ? e.message : '로그인하지 못했어요';
    } finally {
      busy = false;
    }
  }
  async function boot() {
    err = '';
    busy = true;
    try {
      const me = await admin('/auth/me', { token });
      if (!me.bootstrap) throw new Error('이미 운영자 계정이 있어요. 개인 계정으로 로그인하세요');
      await admin('/operators', { method: 'POST', body: { username: username.trim(), name: name.trim(), role: 'chief', password }, token });
      const r = await admin('/auth/login', { method: 'POST', body: { username: username.trim(), password }, token: '' });
      setToken(r.token);
      onok();
    } catch (e) {
      err = e instanceof Error ? e.message : '만들지 못했어요';
    } finally {
      busy = false;
    }
  }
</script>

<div class="login">
  <form class="box" onsubmit={(e) => { e.preventDefault(); mode === 'login' ? login() : boot(); }}>
    <div class="lhead"><span class="logo" aria-hidden="true">GPU</span><div><h1>운영 콘솔</h1><div class="sub">{mode === 'login' ? '운영자 로그인' : '첫 책임자 계정 만들기'}</div></div></div>
    {#if mode === 'boot'}
      <p class="sub">서버의 ADMIN_TOKEN으로 첫 책임자 계정을 만들어요. 그 뒤로는 개인 계정으로만 들어와요.</p>
      <input class="inp" type="password" placeholder="ADMIN_TOKEN" bind:value={token} autocomplete="off" aria-label="ADMIN_TOKEN" />
      <input class="inp" placeholder="이름 (감사 로그에 남아요)" bind:value={name} aria-label="이름" />
    {/if}
    <input class="inp" placeholder="아이디" bind:value={username} autocomplete="username" aria-label="아이디" />
    <input class="inp" type="password" placeholder={mode === 'boot' ? '비밀번호 (10자 이상)' : '비밀번호'} bind:value={password} autocomplete={mode === 'boot' ? 'new-password' : 'current-password'} aria-label="비밀번호" />
    {#if err}<div class="redt">{err}</div>{/if}
    <button class="btn primary big" disabled={busy || !username || !password || (mode === 'boot' && (!token || !name))}>{mode === 'login' ? '로그인' : '책임자 계정 만들기'}</button>
    <button type="button" class="link" onclick={() => { mode = mode === 'login' ? 'boot' : 'login'; err = ''; }}>{mode === 'login' ? '처음 설치했나요? 첫 계정 만들기' : '개인 계정으로 로그인'}</button>
  </form>
</div>

<style>
  .login {
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 16px;
    background:
      radial-gradient(900px 500px at 15% -10%, rgba(109, 124, 255, 0.35), transparent 60%),
      radial-gradient(700px 500px at 110% 110%, rgba(123, 79, 214, 0.3), transparent 60%),
      #121629;
  }
  .box {
    width: min(400px, 100%);
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 28px;
    border-radius: 18px;
    background: var(--surface);
    border: 1px solid var(--line);
    box-shadow: 0 30px 80px rgba(0, 0, 0, 0.35);
  }
  .lhead {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 8px;
  }
  .logo {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 12px;
    font-size: 13px;
    font-weight: 800;
    color: #fff;
    background: linear-gradient(135deg, #6d7cff, #4c5bd4 55%, #7b4fd6);
  }
  h1 {
    margin: 0;
    font-size: 20px;
  }
  .inp {
    height: 44px !important;
  }
  .big {
    height: 46px;
  }
  .redt {
    color: var(--danger);
    font-size: 13px;
  }
</style>
