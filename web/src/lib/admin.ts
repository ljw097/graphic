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

/**
 * 위쪽 메뉴 6개. 각 메뉴는 본 화면 하나와, 위쪽 버튼으로 여는 창(모달)들로 이뤄진다.
 * [화면 id, 이름, 최소 역할]
 */
export type PageDef = { id: ScreenId; name: string; role: OpRole; modals: [ScreenId, string, OpRole][]; link?: [string, string, OpRole] };
export const PAGES: PageDef[] = [
  {
    id: 'dash',
    name: '현황',
    role: 'observer',
    modals: [['notice', '공지 보내기', 'staff'], ['time', '이벤트 시간', 'operator'], ['settle', '마감 정산', 'chief']],
    link: ['/admin/broadcast', '송출 화면', 'observer'],
  },
  { id: 'accounts', name: '참가자', role: 'staff', modals: [['sanctions', '제재 기록', 'staff'], ['adjust', '지급·회수', 'chief'], ['approvals', '승인 대기', 'chief']] },
  {
    id: 'levels',
    name: '시장',
    role: 'operator',
    modals: [['trades', '체결 조회', 'staff'], ['vi', 'VI 설정', 'operator'], ['dealer', '중고 매입상', 'operator'], ['itemstats', '아이템 현황', 'operator'], ['shop', '상점 운영', 'operator']],
  },
  { id: 'aiperf', name: 'AI', role: 'operator', modals: [['aiknobs', '조절·비상 정지', 'operator'], ['rumors', '시장 소문', 'operator']] },
  { id: 'alerts', name: '보안', role: 'staff', modals: [['sessions', '접속·세션', 'operator'], ['audit', '감사 로그', 'observer']] },
  { id: 'system', name: '시스템', role: 'operator', modals: [['snapshots', '스냅샷', 'chief'], ['operators', '운영자 계정', 'chief']] },
];
/** 창(모달)으로 여는 화면 → 그 창이 뜨는 본 화면 */
export const MODAL_HOST: Partial<Record<ScreenId, ScreenId>> = Object.fromEntries(PAGES.flatMap((p) => p.modals.map((m) => [m[0], p.id])));
/** 화면 id → [이름, 최소 역할] (본 화면과 창 모두) */
export const SCREENS: Partial<Record<ScreenId, [string, OpRole]>> = Object.fromEntries(
  PAGES.flatMap((p) => [[p.id, [p.name, p.role]], ...p.modals.map((m) => [m[0], [m[1], m[2]]])]),
);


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
