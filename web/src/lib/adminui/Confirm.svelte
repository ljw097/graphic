<script lang="ts">
  // 위험한 동작 확인 창: ① 확인 ② 문구 직접 입력. 항상 '참가자에게 보이는 결과'를 한 줄로 보여준다.
  import { adm } from './store.svelte';
  let typed = $state('');
  let reason = $state('');
  const c = $derived(adm.confirm);
  $effect(() => {
    if (c) {
      typed = '';
      reason = '';
    }
  });
  const needReason = $derived(c?.reason === true);
  const ok = $derived(!!c && (!c.phrase || typed.trim() === c.phrase) && (!needReason || reason.trim().length > 0));
  function close(yes: boolean) {
    const r = adm.confirm;
    adm.confirm = null;
    r?.resolve({ ok: yes, reason: reason.trim() });
  }
</script>

{#if c}
  <div class="scrim" role="presentation" onclick={() => close(false)} onkeydown={(e) => e.key === 'Escape' && close(false)}>
    <div class="dlg" class:danger={c.danger} role="dialog" aria-modal="true" aria-label={c.title} tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
      <h2>{c.title}</h2>
      <p class="effect"><b>참가자에게 보이는 결과</b> · {c.effect}</p>
      {#if c.reason}
        <label class="fld">
          <span>사유{needReason ? ' (필수)' : ' (선택)'}{c.reasonMax ? ` · ${c.reasonMax}자까지` : ''}</span>
          <!-- svelte-ignore a11y_autofocus -->
          <input class="inp" maxlength={c.reasonMax ?? 120} bind:value={reason} autofocus={!c.phrase} />
          {#if c.reasonMax}<small class="sub">{reason.length}/{c.reasonMax} · 참가자 화면에 그대로 보여요</small>{/if}
        </label>
      {/if}
      {#if c.phrase}
        <label class="fld">
          <span>확인하려면 <b>{c.phrase}</b> 를 그대로 입력하세요</span>
          <!-- svelte-ignore a11y_autofocus -->
          <input class="inp" bind:value={typed} autofocus onkeydown={(e) => e.key === 'Enter' && ok && close(true)} />
        </label>
      {/if}
      <div class="btns">
        <button class="btn" onclick={() => close(false)}>취소</button>
        <button class="btn" class:primary={!c.danger} class:red={c.danger} disabled={!ok} onclick={() => close(true)}>{c.confirmText ?? '확인'}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.45);
    display: grid;
    place-items: center;
    z-index: 200;
  }
  .dlg {
    width: min(460px, calc(100vw - 32px));
    background: var(--surface);
    color: var(--text);
    border-radius: 16px;
    padding: 22px;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.3);
    display: flex;
    flex-direction: column;
    gap: 12px;
    border-top: 4px solid var(--accent);
  }
  .dlg.danger {
    border-top-color: var(--danger);
  }
  h2 {
    margin: 0;
    font-size: 17px;
  }
  .effect {
    margin: 0;
    font-size: 13px;
    padding: 8px 10px;
    border-radius: 8px;
    background: color-mix(in srgb, var(--warn) 12%, transparent);
  }
  .fld {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 13px;
  }
  .btns {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
