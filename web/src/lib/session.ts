import { api, refresh, hasToken } from './api';
import { app, loadSummary, loadTickers } from './state.svelte';
import { mergeRemote } from './settings.svelte';
import { connect } from './live';

/** 세션을 되살리고(리프레시 쿠키) 기본 데이터를 받은 뒤 실시간 연결을 연다 */
export async function bootSession() {
  const ok = hasToken() || (await refresh());
  app.authed = ok;
  if (!ok) return false;
  const me = await api('/me');
  app.me = { id: me.id, nickname: me.nickname };
  const s = await api('/me/settings').catch(() => null);
  mergeRemote(s?.prefs);
  await Promise.allSettled([loadSummary(), loadTickers()]);
  connect();
  return true;
}
