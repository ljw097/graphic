import { api, refreshSession, hasToken } from './api';
import { app, loadSummary, loadTickers } from './state.svelte';
import { mergeRemote } from './settings.svelte';
import { connect } from './live';

/** 세션을 되살리고(리프레시 쿠키) 기본 데이터를 받은 뒤 실시간 연결을 연다 */
export async function bootSession() {
  app.sessionReady = false;
  if (!hasToken()) {
    // 갱신이 잠깐 막힌 경우(속도 제한·연결 끊김)는 세션이 살아 있을 수 있으므로 몇 번 더 시도한다
    let rr = await refreshSession();
    for (let i = 0; rr === 'retry' && i < 5; i++) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
      rr = await refreshSession();
    }
    if (rr !== 'ok') {
      app.authed = false;
      return false;
    }
  }
  app.authed = true;
  const me = await api('/me');
  app.me = { id: me.id, nickname: me.nickname };
  const s = await api('/me/settings').catch(() => null);
  mergeRemote(s?.prefs);
  await Promise.allSettled([loadSummary(), loadTickers()]);
  connect();
  app.sessionReady = true;
  return true;
}
