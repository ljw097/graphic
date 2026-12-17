// 복식부기 원장. 모든 골드·카드 이동은 여기를 거친다.
// 자산 표기: 'G'(가용 골드), 'G*'(묶인 골드), 'C7'(가용 +7 카드), 'C7*'(묶인 +7 카드), 'I:thermal'(아이템)
// 한 거래(tx) 안에서 자산 종류(골드 / 카드 n)별 합은 항상 0이다. 생성·소멸은 시스템 계정(0번)과 짝을 이룬다.
import fs from 'node:fs';
import path from 'node:path';
import type { Account } from './accounts.ts';
import { GameError } from './util.ts';
import { clock } from './clock.ts';

export type Asset = string;
type Entry = { acc: Account; asset: Asset; delta: number };

function family(asset: Asset) {
  return asset.endsWith('*') ? asset.slice(0, -1) : asset;
}

function field(acc: Account, asset: Asset): { get(): number; set(v: number): void } {
  const res = asset.endsWith('*');
  const base = res ? asset.slice(0, -1) : asset;
  if (base.startsWith('I:')) {
    const id = base.slice(2) as keyof Account['items'];
    if (!(id in acc.items)) throw new Error(`unknown item ${asset}`);
    return { get: () => acc.items[id], set: (v) => (acc.items[id] = v) };
  }
  if (base === 'G') {
    return res
      ? { get: () => acc.goldRes, set: (v) => (acc.goldRes = v) }
      : { get: () => acc.gold, set: (v) => (acc.gold = v) };
  }
  const lv = Number(base.slice(1));
  return res
    ? { get: () => acc.cardsRes[lv], set: (v) => (acc.cardsRes[lv] = v) }
    : { get: () => acc.cards[lv], set: (v) => (acc.cards[lv] = v) };
}

export class Tx {
  entries: Entry[] = [];
  add(acc: Account, asset: Asset, delta: number) {
    if (!Number.isInteger(delta)) throw new Error(`non-integer delta ${delta} ${asset}`);
    if (delta !== 0) this.entries.push({ acc, asset, delta });
    return this;
  }
  /** 같은 계정 안에서 가용 → 묶임 */
  reserve(acc: Account, asset: Asset, amount: number) {
    return this.add(acc, asset, -amount).add(acc, asset + '*', amount);
  }
  release(acc: Account, asset: Asset, amount: number) {
    return this.add(acc, asset + '*', -amount).add(acc, asset, amount);
  }
  move(from: Account, fromAsset: Asset, to: Account, toAsset: Asset, amount: number) {
    return this.add(from, fromAsset, -amount).add(to, toAsset, amount);
  }
}

export class Ledger {
  private seq = 0;
  private out: fs.WriteStream | null = null;
  constructor(
    dataDir: string | null,
    public system: Account,
  ) {
    if (dataDir) {
      fs.mkdirSync(dataDir, { recursive: true });
      this.out = fs.createWriteStream(path.join(dataDir, 'ledger.csv'), { flags: 'a' });
    }
  }
  get txSeq() {
    return this.seq;
  }
  set txSeq(v: number) {
    this.seq = v;
  }

  /** 변경을 검증한 뒤 한 번에 적용한다. 하나라도 0 미만이 되면 아무것도 바꾸지 않는다. */
  commit(reason: string, ref: string | number, tx: Tx): number {
    const sums = new Map<string, number>();
    const after = new Map<string, { acc: Account; asset: Asset; value: number }>();
    for (const e of tx.entries) {
      const f = family(e.asset);
      sums.set(f, (sums.get(f) ?? 0) + e.delta);
      const key = e.acc.id + ':' + e.asset;
      const cur = after.get(key) ?? { acc: e.acc, asset: e.asset, value: field(e.acc, e.asset).get() };
      cur.value += e.delta;
      after.set(key, cur);
    }
    for (const [f, s] of sums) if (s !== 0) throw new Error(`ledger imbalance ${reason} ${f}=${s}`);
    for (const a of after.values()) {
      if (a.acc.id !== this.system.id && a.value < 0) {
        const isGold = a.asset.startsWith('G');
        const isItem = a.asset.startsWith('I:');
        throw new GameError(
          isGold ? 'INSUFFICIENT_GOLD' : isItem ? 'INSUFFICIENT_ITEMS' : 'INSUFFICIENT_CARDS',
          isGold ? '골드가 부족해요' : isItem ? '아이템이 부족해요' : '카드가 부족해요',
        );
      }
    }
    for (const a of after.values()) field(a.acc, a.asset).set(a.value);
    const id = ++this.seq;
    if (this.out) {
      const at = clock.now();
      let s = '';
      for (const e of tx.entries) s += `${id},${e.acc.id},${e.asset},${e.delta},${reason},${ref},${at}\n`;
      this.out.write(s);
    }
    return id;
  }

  /** 잔고를 바꾸지 않는 표시 줄 (예: 재시작 때 무효 구간 표시) */
  marker(reason: string, ref: string) {
    const id = ++this.seq;
    this.out?.write(`${id},${this.system.id},-,0,${reason},${ref.replace(/[,\n]/g, ' ')},${clock.now()}\n`);
    return id;
  }

  /** 쓰기 대기 중인 줄을 모두 내보낸 뒤 닫는다 */
  close(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.out) return resolve();
      this.out.end(() => resolve());
    });
  }
}
