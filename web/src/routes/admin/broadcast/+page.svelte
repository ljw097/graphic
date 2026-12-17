<script lang="ts">
  // 행사장 대형 화면. 운영자 화면에서 로그인한 뒤 새 탭으로 연다(관찰자 이상).
  import { onMount } from 'svelte';
  import { getToken } from '$lib/admin';
  import Broadcast from '$lib/adminui/Broadcast.svelte';
  import Login from '$lib/adminui/Login.svelte';
  let ok = $state(false);
  let ready = $state(false);
  onMount(() => {
    ok = !!getToken();
    ready = true;
  });
  function full() {
    document.documentElement.requestFullscreen?.().catch(() => {});
  }
</script>

<svelte:head><title>송출 화면</title></svelte:head>
{#if ready}
  {#if ok}
    <Broadcast />
    <button class="fs" onclick={full}>전체 화면</button>
  {:else}
    <Login onok={() => (ok = true)} />
  {/if}
{/if}

<style>
  .fs {
    position: fixed;
    right: 12px;
    bottom: 12px;
    z-index: 10;
    padding: 6px 12px;
    border-radius: 8px;
    color: #aaa;
    background: rgba(255, 255, 255, 0.06);
    opacity: 0;
    transition: opacity 0.2s;
  }
  .fs:hover,
  .fs:focus {
    opacity: 1;
  }
</style>
