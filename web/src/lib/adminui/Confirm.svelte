<script lang="ts">
  // 위험한 동작 확인 창: ① 확인 ② 문구 직접 입력. 항상 '참가자에게 보이는 결과'를 한 줄로 보여준다.
  import { adm } from './store.svelte';
  let typed = $state('');
  let reason = $state('');
  let dlg = $state<HTMLDivElement | null>(null);
  let back: HTMLElement | null = null;
  const c = $derived(adm.confirm);
  $effect(() => {
    if (c) {
      typed = '';
      reason = '';
    }
  });
  // 열리면 창 안으로 초점(입력칸 → 없으면 위험한 동작은 '취소', 아니면 확인), 닫히면 누른 버튼으로 돌려준다
  $effect(() => {
    if (!c || !dlg) return;
    back = document.activeElement as HTMLElement | null;
    const first = dlg.querySelector<HTMLElement>('input') ?? dlg.querySelector<HTMLElement>(c.danger ? '.cancel' : '.go:not(:disabled)') ?? dlg;
    first.focus();
    return () => back?.focus?.();
  });
  function keys(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      close(false);
      return;
    }
    if (e.key !== 'Tab' || !dlg) return;
    const f = [...dlg.querySelectorAll<HTMLElement>('input, button:not(:disabled)')];
    if (!f.length) return;
    const i = f.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey && i <= 0) {
      e.preventDefault();
      f[f.length - 1].focus();
    } else if (!e.shiftKey && i === f.length - 1) {
      e.preventDefault();
      f[0].focus();
    }
  }
  const needReason = $derived(c?.reason === true);
  const ok = $derived(!!c && (!c.phrase || typed.trim() === c.phrase) && (!needReason || reason.trim().length > 0));
  function close(yes: boolean) {
    const r = adm.confirm;
    adm.confirm = null;
    r?.resolve({ ok: yes, reason: reason.trim() });
  }
</script>

{#if c}
  <div class="scrim" role="presentation" onclick={() => close(false)}>
    <div class="dlg" class:danger={c.danger} role={c.danger ? 'alertdialog' : 'dialog'} aria-modal="true" aria-labelledby="cf-title" aria-describedby="cf-effect" tabindex="-1" bind:this={dlg} onclick={(e) => e.stopPropagation()} onkeydown={keys}>
      <h2 id="cf-title">{c.title}</h2>
      <p class="effect" id="cf-effect"><b>참가자에게 보이는 결과</b> · {c.effect}</p>
      {#if c.reason}
        <label class="fld">
          <span>사유{needReason ? ' (필수)' : ' (선택)'}{c.reasonMax ? ` · ${c.reasonMax}자까지` : ''}</span>
          <input class="inp" maxlength={c.reasonMax ?? 120} bind:value={reason} />
          {#if c.reasonMax}<small class="sub">{reason.length}/{c.reasonMax} · 참가자 화면에 그대로 보여요</small>{/if}
        </label>
      {/if}
      {#if c.phrase}
        <label class="fld">
          <span>확인하려면 <b>{c.phrase}</b> 를 그대로 입력하세요</span>
          <input class="inp" bind:value={typed} onkeydown={(e) => e.key === 'Enter' && ok && close(true)} />
        </label>
      {/if}
      <div class="btns">
        <button class="btn cancel" onclick={() => close(false)}>취소</button>
        <button class="btn go" class:primary={!c.danger} class:red={c.danger} disabled={!ok} onclick={() => close(true)}>{c.confirmText ?? '확인'}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: var(--scrim-strong);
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
    box-shadow: var(--shadow-modal);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .dlg:focus {
    outline: none;
  }
  .dlg.danger h2 {
    color: color-mix(in srgb, var(--danger) 85%, var(--text));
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
