<script lang="ts">
  // 정지 안내: 모든 화면 위에 덮는다(닫기 없음). 30초마다 이벤트 정보만 다시 불러 마감 여부를 갱신한다.
  import { app, loadEvent } from '$lib/state.svelte';
  import { clearSuspended, clearToken } from '$lib/api';
  import Icon from './Icon.svelte';

  const s = $derived(app.suspended!);
  const at = $derived(s.at ? new Date(s.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : '');
  $effect(() => {
    const t = setInterval(() => loadEvent().catch(() => {}), 30_000);
    return () => clearInterval(t);
  });
  function reenter() {
    clearSuspended();
    clearToken();
    app.suspended = null;
    app.authed = false;
    location.href = '/login';
  }
</script>

<div class="sus" role="alertdialog" aria-modal="true" aria-labelledby="sus-title">
  <div class="box">
    <div class="ic"><Icon name="lock" size={40} /></div>
    <h1 id="sus-title" class="t-title">이용이 정지됐어요</h1>
    {#if s.reason}<p class="reason t-headline">{s.reason}</p>{/if}
    {#if at}<p class="t-caption sub">정지 시각 {at}</p>{/if}
    <p class="t-body">현장 스태프에게 문의해 주세요.</p>
    {#if app.event?.phase === 'closed'}<p class="t-caption sub">이벤트가 끝났어요. 다시 입장하면 결과를 볼 수 있어요.</p>{/if}
    <button class="btn" onclick={reenter}>다시 입장하기</button>
  </div>
</div>

<style>
  .sus {
    position: fixed;
    inset: 0;
    z-index: 200;
    background: var(--bg);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    text-align: center;
  }
  .box {
    max-width: 360px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    align-items: center;
  }
  .ic {
    width: 72px;
    height: 72px;
    border-radius: 50%;
    background: var(--surface);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--danger);
  }
  h1,
  p {
    margin: 0;
  }
  .reason {
    padding: 10px 14px;
    border-radius: 12px;
    background: var(--surface);
    word-break: keep-all;
  }
  .btn {
    margin-top: 12px;
    height: 48px;
    padding: 0 24px;
    border-radius: var(--r-btn);
    background: var(--accent);
    color: var(--accent-fg);
    font-weight: 700;
  }
</style>
