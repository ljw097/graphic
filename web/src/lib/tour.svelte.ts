// 첫 접속 사용 안내(튜토리얼) 상태. '봤음'은 계정 설정(prefs.tourDone)에 저장해 서버와 동기화한다.
import { prefs, savePrefs } from './settings.svelte';

export const tour = $state({ open: false, step: 0 });

/** 처음부터 다시 보기 (설정·로비의 '사용 안내') */
export function startTour() {
  tour.step = 0;
  tour.open = true;
}
/** 끝내거나 건너뛰면 이 계정에서는 다시 자동으로 뜨지 않는다 */
export function finishTour() {
  tour.open = false;
  if (!prefs.tourDone) {
    prefs.tourDone = true;
    savePrefs();
  }
}
