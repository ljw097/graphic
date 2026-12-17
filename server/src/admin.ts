// 운영자 계정·역할·세션, 파일에 남는 감사 로그(해시 사슬), 보정 요청(2인 승인).
// 공용 ADMIN_TOKEN은 운영자 계정이 하나도 없을 때 첫 계정을 만드는 데 쓴다.
// (계정이 생긴 뒤에는 서버 점검 스크립트용으로 '보기만' 허용한다)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GameError } from './util.ts';

export type OpRole = 'observer' | 'staff' | 'operator' | 'chief';
export const OP_ROLES: OpRole[] = ['observer', 'staff', 'operator', 'chief'];
export const ROLE_NAMES: Record<OpRole, string> = { observer: '관찰자', staff: '현장 스태프', operator: '운영자', chief: '책임자' };
export const roleRank = (r: OpRole) => OP_ROLES.indexOf(r);

export interface Operator {
  id: number;
  username: string;
  name: string;
  role: OpRole;
  passHash: string;
  passSalt: string;
  locked: boolean;
  createdAt: number;
  lastLoginAt: number;
}

export interface OpSession {
  token: string;
  opId: number;
  createdAt: number;
  lastActive: number;
  ip: string;
}

export interface AuditEntry {
  seq: number;
  at: number;
  operator: string;
  role: string;
  action: string;
  target: unknown;
  reason?: string;
  before?: unknown;
  after?: unknown;
  ip: string;
  prev: string;
  hash: string;
}

export interface Adjustment {
  id: number;
  status: 'pending' | 'approved' | 'rejected';
  accountId: number;
  nickname: string;
  asset: { kind: 'gold' | 'card' | 'item'; level?: number; item?: 'thermal' | 'cooler' | 'scrap' };
  delta: number;
  reason: string;
  requestedBy: string;
  requestedById: number;
  requestedAt: number;
  decidedBy?: string;
  decidedAt?: number;
  rejectReason?: string;
}

/** 세션 30분, 입력 없이 10분이면 잠금(비밀번호만 다시 물음) */
export const SESSION_TTL = 30 * 60_000;
export const IDLE_LOCK = 10 * 60_000;

const hashPass = (pw: string, salt = crypto.randomBytes(16).toString('hex')) => ({
  hash: crypto.scryptSync(pw, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('hex'),
  salt,
});
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export class AdminStore {
  operators: Operator[] = [];
  sessions = new Map<string, OpSession>();
  audit: AuditEntry[] = [];
  adjustments: Adjustment[] = [];
  opSeq = 0;
  adjSeq = 0;
  private lastHash = '0'.repeat(64);
  private seq = 0;
  private file: string | null;

  constructor(dataDir: string | null) {
    this.file = dataDir ? path.join(dataDir, 'audit.log') : null;
    if (this.file && fs.existsSync(this.file)) {
      // 재시작해도 감사 로그와 해시 사슬이 이어진다
      for (const line of fs.readFileSync(this.file, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          const e = JSON.parse(line) as AuditEntry;
          this.audit.push(e);
          this.lastHash = e.hash;
          this.seq = Math.max(this.seq, e.seq);
        } catch {
          /* 잘린 줄 */
        }
      }
      if (this.audit.length > 5000) this.audit = this.audit.slice(-5000);
    }
  }

  // ── 운영자 ──
  static validPassword(pw: string) {
    if (typeof pw !== 'string' || pw.length < 10) return '비밀번호는 10자 이상이에요';
    if (pw.length > 128) return '비밀번호가 너무 길어요';
    return null;
  }
  createOperator(p: { username: string; name: string; role: OpRole; password: string }) {
    const username = String(p.username ?? '').trim().toLowerCase();
    if (!/^[a-z0-9_.-]{3,20}$/.test(username)) throw new GameError('BAD_USERNAME', '아이디는 영문 소문자·숫자 3~20자예요');
    if (this.operators.some((o) => o.username === username)) throw new GameError('EXISTS', '이미 있는 아이디예요', 409);
    if (!OP_ROLES.includes(p.role)) throw new GameError('BAD_ROLE', '역할이 올바르지 않아요');
    const perr = AdminStore.validPassword(p.password);
    if (perr) throw new GameError('BAD_PASSWORD', perr);
    const name = String(p.name ?? '').trim().slice(0, 20) || username;
    const { hash, salt } = hashPass(p.password);
    const op: Operator = { id: ++this.opSeq, username, name, role: p.role, passHash: hash, passSalt: salt, locked: false, createdAt: Date.now(), lastLoginAt: 0 };
    this.operators.push(op);
    return op;
  }
  setPassword(op: Operator, pw: string) {
    const perr = AdminStore.validPassword(pw);
    if (perr) throw new GameError('BAD_PASSWORD', perr);
    const { hash, salt } = hashPass(pw);
    op.passHash = hash;
    op.passSalt = salt;
    this.revokeOperator(op.id);
  }
  checkPassword(op: Operator, pw: string) {
    const h = hashPass(String(pw ?? ''), op.passSalt).hash;
    return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(op.passHash, 'hex'));
  }
  byId(id: number) {
    return this.operators.find((o) => o.id === id);
  }
  view(op: Operator) {
    const { passHash, passSalt, ...v } = op;
    return { ...v, roleName: ROLE_NAMES[op.role] };
  }

  // ── 세션 ──
  login(username: string, password: string, ip: string) {
    const op = this.operators.find((o) => o.username === String(username ?? '').trim().toLowerCase());
    if (!op || !this.checkPassword(op, password)) throw new GameError('BAD_LOGIN', '아이디나 비밀번호가 맞지 않아요', 401);
    if (op.locked) throw new GameError('OP_LOCKED', '잠긴 계정이에요. 책임자에게 문의해 주세요', 403);
    const token = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    this.sessions.set(sha(token), { token: sha(token), opId: op.id, createdAt: now, lastActive: now, ip });
    op.lastLoginAt = now;
    return { token, op, expiresAt: now + SESSION_TTL };
  }
  /** 세션 확인. 입력 없이 10분이면 'ADMIN_IDLE'(비밀번호만 다시), 30분이 지나면 다시 로그인 */
  session(token: string, touch = true) {
    const s = this.sessions.get(sha(token));
    if (!s) return null;
    const now = Date.now();
    if (now - s.createdAt > SESSION_TTL) {
      this.sessions.delete(s.token);
      throw new GameError('ADMIN_EXPIRED', '세션이 끝났어요. 다시 로그인해 주세요', 401);
    }
    const op = this.byId(s.opId);
    if (!op || op.locked) {
      this.sessions.delete(s.token);
      return null;
    }
    if (now - s.lastActive > IDLE_LOCK) throw new GameError('ADMIN_IDLE', '10분 동안 입력이 없어 잠겼어요. 비밀번호를 다시 넣어 주세요', 401);
    if (touch) s.lastActive = now;
    return { s, op };
  }
  unlock(token: string, password: string) {
    const s = this.sessions.get(sha(token));
    if (!s) throw new GameError('ADMIN_EXPIRED', '다시 로그인해 주세요', 401);
    const op = this.byId(s.opId);
    if (!op || !this.checkPassword(op, password)) throw new GameError('BAD_LOGIN', '비밀번호가 맞지 않아요', 401);
    if (Date.now() - s.createdAt > SESSION_TTL) {
      this.sessions.delete(s.token);
      throw new GameError('ADMIN_EXPIRED', '세션이 끝났어요. 다시 로그인해 주세요', 401);
    }
    s.lastActive = Date.now();
    return op;
  }
  logout(token: string) {
    this.sessions.delete(sha(token));
  }
  revokeOperator(opId: number) {
    for (const [k, s] of this.sessions) if (s.opId === opId) this.sessions.delete(k);
  }
  sweep() {
    const now = Date.now();
    for (const [k, s] of this.sessions) if (now - s.createdAt > SESSION_TTL) this.sessions.delete(k);
  }

  // ── 감사 로그 ──
  log(e: Omit<AuditEntry, 'seq' | 'at' | 'prev' | 'hash'>) {
    const at = Date.now();
    const seq = ++this.seq;
    const body = { seq, at, ...e, prev: this.lastHash };
    const hash = sha(JSON.stringify(body));
    const entry: AuditEntry = { ...body, hash };
    this.lastHash = hash;
    this.audit.push(entry);
    if (this.audit.length > 5000) this.audit.shift();
    if (this.file) {
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        fs.appendFileSync(this.file, JSON.stringify(entry) + '\n');
      } catch (err) {
        console.error('[audit]', err);
      }
    }
    return entry;
  }
  /** 메모리에 있는 구간의 해시 사슬을 다시 계산한다 */
  verifyChain() {
    for (let i = 0; i < this.audit.length; i++) {
      const { hash, ...body } = this.audit[i];
      if (sha(JSON.stringify(body)) !== hash) return { ok: false, brokenAt: body.seq };
      if (i > 0 && body.prev !== this.audit[i - 1].hash) return { ok: false, brokenAt: body.seq };
    }
    return { ok: true, brokenAt: null };
  }

  serialize() {
    return { operators: this.operators, adjustments: this.adjustments, opSeq: this.opSeq, adjSeq: this.adjSeq };
  }
  restore(d: ReturnType<AdminStore['serialize']> | undefined) {
    if (!d) return;
    this.operators = d.operators ?? [];
    this.adjustments = d.adjustments ?? [];
    this.opSeq = d.opSeq ?? this.operators.reduce((m, o) => Math.max(m, o.id), 0);
    this.adjSeq = d.adjSeq ?? this.adjustments.reduce((m, o) => Math.max(m, o.id), 0);
  }
}
