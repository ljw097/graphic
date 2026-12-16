import { prefs } from './settings.svelte';

/** 안드로이드 Chrome에서만 동작. iOS Safari는 진동 API가 없다. */
export function haptic(pattern: number | number[]) {
  if (!prefs.haptics) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* 무시 */
  }
}
