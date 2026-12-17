// 앱 안에서 이동한 기록이 있을 때만 뒤로 가고, 없으면(바로 열었거나 새로 고침) 정해 둔 화면으로 간다.
// history.length는 앱 밖 기록까지 세서, 바로 들어온 화면에서 '뒤로'를 누르면 앱 밖으로 나가 버렸다.
import { goto } from '$app/navigation';

let inApp = 0;
/** 레이아웃의 afterNavigate에서 부른다 */
export function noteNavigation(from: unknown) {
  if (from) inApp++;
}
export function goBack(fallback: string) {
  if (inApp > 0) history.back();
  else goto(fallback, { replaceState: true });
}
