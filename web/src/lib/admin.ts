// 운영자 화면용 관리자 API 클라이언트. 토큰은 이 탭의 sessionStorage에만 둔다(탭을 닫으면 지워짐).
const KEY = 'adminToken';

export class AdminError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export function getToken() {
  try {
    return sessionStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}
export function setToken(t: string) {
  try {
    if (t) sessionStorage.setItem(KEY, t);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* 저장 못 해도 메모리 토큰으로 계속 */
  }
}

export async function admin<T = any>(path: string, opts: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const token = opts.token ?? getToken();
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  let r: Response;
  try {
    r = await fetch('/admin/v1' + path, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      credentials: 'same-origin',
    });
  } catch {
    throw new AdminError('NETWORK', '서버에 연결할 수 없어요', 0);
  }
  let j: any = null;
  try {
    j = await r.json();
  } catch {
    /* 빈 응답 */
  }
  if (!r.ok) {
    const err = new AdminError(j?.code ?? 'ERROR', j?.message ?? `요청이 실패했어요 (${r.status})`, r.status);
    onAdminError?.(err);
    throw err;
  }
  return j as T;
}

/** 잠김(ADMIN_IDLE)·만료(FORBIDDEN)를 화면 한 곳에서 받는다 */
let onAdminError: ((e: AdminError) => void) | null = null;
export function setAdminErrorHandler(fn: ((e: AdminError) => void) | null) {
  onAdminError = fn;
}

export type OpRole = 'observer' | 'staff' | 'operator' | 'chief';
export const ROLE_RANK: Record<OpRole, number> = { observer: 0, staff: 1, operator: 2, chief: 3 };
export const ROLE_NAMES: Record<OpRole, string> = { observer: '관찰자', staff: '현장 스태프', operator: '운영자', chief: '책임자' };
export const can = (role: OpRole | undefined, min: OpRole) => !!role && ROLE_RANK[role] >= ROLE_RANK[min];

export type ScreenId =
  | 'dash' | 'broadcast'
  | 'accounts' | 'sanctions'
  | 'levels' | 'trades' | 'vi' | 'dealer'
  | 'itemstats' | 'shop'
  | 'aiperf' | 'aiknobs' | 'rumors'
  | 'notice' | 'time' | 'settle'
  | 'alerts' | 'sessions' | 'audit'
  | 'adjust' | 'approvals'
  | 'system' | 'snapshots' | 'operators';

/** 9개 묶음 · 화면 · 최소 역할 */
export const MENU: { group: string; items: [ScreenId, string, OpRole][] }[] = [
  { group: '대시보드', items: [['dash', '실시간 현황', 'observer'], ['broadcast', '송출 화면', 'observer']] },
  { group: '참가자', items: [['accounts', '참가자 목록·상세', 'staff'], ['sanctions', '제재 기록', 'staff']] },
  { group: '시장', items: [['levels', '종목 현황', 'operator'], ['trades', '체결·주문 조회', 'staff'], ['vi', 'VI·가격 제한', 'operator'], ['dealer', '중고 매입상', 'operator']] },
  { group: '아이템', items: [['itemstats', '아이템 현황', 'operator'], ['shop', '상점 운영', 'operator']] },
  { group: 'AI', items: [['aiperf', '성향별 성과', 'operator'], ['aiknobs', '조절·비상 정지', 'operator'], ['rumors', '시장 소문', 'operator']] },
  { group: '이벤트', items: [['notice', '공지·소식', 'staff'], ['time', '이벤트 시간', 'operator'], ['settle', '마감 정산', 'chief']] },
  { group: '보안', items: [['alerts', '경보 처리함', 'staff'], ['sessions', '접속·세션', 'operator'], ['audit', '감사 로그', 'observer']] },
  { group: '보정', items: [['adjust', '지급·회수 요청', 'chief'], ['approvals', '승인 대기열', 'chief']] },
  { group: '시스템', items: [['system', '서버 상태', 'operator'], ['snapshots', '스냅샷', 'chief'], ['operators', '운영자 계정', 'chief']] },
];

export function downloadText(name: string, text: string, type = 'text/csv') {
  const blob = new Blob(['\ufeff' + text], { type: type + ';charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const ALERT_TYPES: Record<string, string> = {
  macro: '매크로 의심',
  wash: '자전거래 의심',
  integrity: '정합성 오류',
  ai_replace_cap: 'AI 교체 상한 도달',
};

export const RUMOR_KINDS = [
  ['collectors', '하이엔드 카드 수집가들이 몰려온대요'],
  ['dump0', '중고 +0 카드가 쏟아진대요'],
  ['mining', '채굴 붐이 다시 온대요'],
  ['defect', '오버클럭 카드 불량 의혹'],
  ['whale', '큰손이 +n 카드를 사 모은대요'],
] as const;

export const PHASE_NAMES: Record<string, string> = {
  presim: '사전 시뮬레이션',
  lobby: '로비(개장 전)',
  open: '정규 거래',
  closing: '마감 경매',
  closed: '종료',
};
