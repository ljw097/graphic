// 입장 코드 + 닉네임 + 6자리 PIN, 짧은 액세스 토큰(Ed25519 서명) + 교체되는 리프레시 토큰
import crypto from 'node:crypto';
import { GameError } from './util.ts';

const ACCESS_TTL = 15 * 60_000;
const REFRESH_TTL = 12 * 3_600_000;
const SESSIONS_PER_ACCOUNT = 2;
/**
 * 교체된 리프레시 토큰을 그대로 받아 주는 시간. 탭 두 개가 동시에 갱신하거나,
 * 갱신 응답이 와이파이에서 유실돼 같은 토큰으로 다시 요청하는 정상 상황을 탈취로 오인하지 않게 한다.
 */
export const REFRESH_GRACE_MS = 60_000;

export interface RefreshFamily {
  id: string;
  accountId: number;
  current: string; // 현재 유효한 토큰의 해시
  used: string[]; // 이미 쓴 토큰 해시 (재사용 탐지)
  /** 최근에 교체된 토큰 해시와 교체 시각 (유예 시간 안이면 받아 준다) */
  recent?: { h: string; at: number }[];
  createdAt: number;
  expiresAt: number;
  readOnly?: boolean;
}

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export class Auth {
  private keys = crypto.generateKeyPairSync('ed25519');
  families = new Map<string, RefreshFamily>();
  private byToken = new Map<string, string>(); // tokenHash -> familyId
  tickets = new Map<string, { accountId: number; exp: number }>();
  /**
   * 정지로 폐기한 리프레시 토큰 해시 → 계정. 갱신 요청이 오면 '다시 입장' 대신 정지 안내(403)를 돌려주려고 기억한다.
   */
  tombstones = new Map<string, { accountId: number; at: number }>();

  // ── PIN ──
  static validPin(pin: string) {
    if (!/^\d{6}$/.test(pin)) return '6자리 숫자로 정해 주세요';
    if (/^(\d)\1{5}$/.test(pin)) return '같은 숫자만 반복할 수 없어요';
    const asc = '0123456789012345';
    const desc = '9876543210987654';
    if (asc.includes(pin) || desc.includes(pin)) return '연속된 숫자는 쓸 수 없어요';
    return null;
  }
  static hashPin(pin: string, salt = crypto.randomBytes(16).toString('hex')) {
    const hash = crypto.scryptSync(pin, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('hex');
    return { hash, salt };
  }
  static checkPin(pin: string, hash: string, salt: string) {
    const h = Auth.hashPin(pin, salt).hash;
    return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(hash, 'hex'));
  }

  // ── 액세스 토큰 ──
  issueAccess(accountId: number, role: string, readOnly = false) {
    const payload = { sub: accountId, role, ro: readOnly, exp: Date.now() + ACCESS_TTL };
    const body = b64(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' })) + '.' + b64(JSON.stringify(payload));
    const sig = crypto.sign(null, Buffer.from(body), this.keys.privateKey);
    return { token: body + '.' + b64(sig), expiresAt: payload.exp };
  }
  verifyAccess(token: string): { sub: number; role: string; ro: boolean } | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const ok = crypto.verify(null, Buffer.from(parts[0] + '.' + parts[1]), this.keys.publicKey, Buffer.from(parts[2], 'base64url'));
    if (!ok) return null;
    try {
      const p = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
      if (typeof p.exp !== 'number' || p.exp < Date.now()) return null;
      return p;
    } catch {
      return null;
    }
  }

  // ── 리프레시 토큰 ──
  newFamily(accountId: number, readOnly = false) {
    const mine = [...this.families.values()].filter((f) => f.accountId === accountId).sort((a, b) => a.createdAt - b.createdAt);
    while (mine.length >= SESSIONS_PER_ACCOUNT) this.revoke(mine.shift()!.id);
    const token = crypto.randomBytes(32).toString('base64url');
    const f: RefreshFamily = {
      id: crypto.randomUUID(),
      accountId,
      current: sha(token),
      used: [],
      createdAt: Date.now(),
      expiresAt: Date.now() + REFRESH_TTL,
      readOnly,
    };
    this.families.set(f.id, f);
    this.byToken.set(f.current, f.id);
    return { token, family: f };
  }

  rotate(token: string) {
    const h = sha(token);
    const fid = this.byToken.get(h);
    const f = fid ? this.families.get(fid) : undefined;
    if (!f) throw new GameError('UNAUTHORIZED', '다시 입장해 주세요', 401);
    const now = Date.now();
    if (f.current !== h) {
      const graced = (f.recent ?? []).some((x) => x.h === h && now - x.at <= REFRESH_GRACE_MS);
      if (!graced) {
        // 유예 시간이 지난 옛 토큰이 다시 옴 → 탈취 의심, 계열 전체 폐기
        this.revoke(f.id);
        throw new GameError('UNAUTHORIZED', '보안을 위해 다시 입장해 주세요', 401);
      }
    }
    if (f.expiresAt < now) {
      this.revoke(f.id);
      throw new GameError('UNAUTHORIZED', '세션이 만료됐어요', 401);
    }
    const next = crypto.randomBytes(32).toString('base64url');
    f.used.push(f.current);
    if (f.used.length > 50) f.used.shift();
    f.recent = [...(f.recent ?? []).filter((x) => now - x.at <= REFRESH_GRACE_MS), { h: f.current, at: now }];
    f.current = sha(next);
    this.byToken.set(f.current, f.id);
    return { token: next, family: f };
  }

  revoke(familyId: string) {
    const f = this.families.get(familyId);
    if (!f) return;
    this.byToken.delete(f.current);
    for (const u of f.used) this.byToken.delete(u);
    this.families.delete(familyId);
  }
  revokeAccount(accountId: number, remember = false) {
    for (const f of [...this.families.values()]) {
      if (f.accountId !== accountId) continue;
      if (remember) {
        const at = Date.now();
        for (const h of [f.current, ...f.used, ...(f.recent ?? []).map((x) => x.h)]) this.tombstones.set(h, { accountId, at });
      }
      this.revoke(f.id);
    }
  }
  /** 정지로 폐기된 토큰이면 그 계정 번호 */
  tombstoneOf(token: string) {
    return this.tombstones.get(sha(token))?.accountId;
  }
  familyOf(token: string) {
    const fid = this.byToken.get(sha(token));
    return fid ? this.families.get(fid) : undefined;
  }

  // ── 웹소켓 1회용 티켓 ──
  ticket(accountId: number) {
    const t = crypto.randomBytes(24).toString('base64url');
    this.tickets.set(t, { accountId, exp: Date.now() + 30_000 });
    return t;
  }
  useTicket(t: string) {
    const v = this.tickets.get(t);
    this.tickets.delete(t);
    if (!v || v.exp < Date.now()) return null;
    return v.accountId;
  }
  sweep() {
    const now = Date.now();
    for (const [k, v] of this.tickets) if (v.exp < now) this.tickets.delete(k);
    for (const f of [...this.families.values()]) if (f.expiresAt < now) this.revoke(f.id);
    for (const [k, v] of this.tombstones) if (now - v.at > REFRESH_TTL) this.tombstones.delete(k);
  }
  /** 계정의 리프레시 세션 수 (운영자 화면: 접속·세션) */
  sessionsOf(accountId: number) {
    return [...this.families.values()].filter((f) => f.accountId === accountId).map((f) => ({ id: f.id, createdAt: f.createdAt, expiresAt: f.expiresAt }));
  }

  serialize() {
    return [...this.families.values()];
  }
  restore(list: RefreshFamily[]) {
    for (const f of list) {
      this.families.set(f.id, f);
      this.byToken.set(f.current, f.id);
      for (const u of f.used) this.byToken.set(u, f.id);
    }
  }
}

const BANNED = ['운영', '관리자', 'admin', 'staff', '스태프', 'gm', 'system', '시스템', '씨발', '시발', 'ㅅㅂ', '병신', 'fuck', 'shit', '좆', '개새'];
export function validNickname(n: string): string | null {
  if (typeof n !== 'string') return '닉네임을 입력해 주세요';
  const s = n.normalize('NFC').trim();
  if ([...s].length < 2 || [...s].length > 12) return '닉네임은 2~12자예요';
  if (!/^[0-9A-Za-z가-힣_]+$/.test(s)) return '한글, 영문, 숫자, _만 쓸 수 있어요';
  const low = s.toLowerCase();
  if (BANNED.some((b) => low.includes(b))) return '쓸 수 없는 닉네임이에요';
  if (/^ai[-_ ]/i.test(s)) return '쓸 수 없는 닉네임이에요';
  return null;
}
