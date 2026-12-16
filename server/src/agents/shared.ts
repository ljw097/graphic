export { ENHANCE_COST, ENHANCE_P, LEVELS, THEO, roundToTick, stepTick, tickSize } from '../rules.ts';
import { powerNow, type Account } from '../accounts.ts';
export const powerSafe = (acc: Account, now: number) => powerNow(acc, now).power >= 1;
