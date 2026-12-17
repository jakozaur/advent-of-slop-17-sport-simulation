// Personal bests and settings in localStorage. Every access is guarded: private windows and blocked storage
// must not break the game.
import type { HillId } from './sim/hill.ts';

export interface HillSave {
  /** Longest standing jump, metres. */
  pb: number;
  /** Best points for one jump. */
  pbPts: number;
  /** Best two round total in a cup. */
  cupBest: number;
  /** Best cup placing, 0 when none. */
  bestRank: number;
  /** The hill record, once somebody has beaten the one the hill came with. */
  record: number;
  /** Who holds it. Missing in older saves, where only the player could. */
  recordBy?: string;
}

export interface Save {
  muted: boolean;
  jumps: number;
  hills: Partial<Record<HillId, HillSave>>;
}

const KEY = 'halny.v1';

export function loadSave(): Save {
  const empty: Save = { muted: false, jumps: 0, hills: {} };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return empty;
    const data = JSON.parse(raw) as Partial<Save>;
    return {
      muted: data.muted === true,
      jumps: typeof data.jumps === 'number' ? data.jumps : 0,
      hills: typeof data.hills === 'object' && data.hills !== null ? data.hills : {},
    };
  } catch {
    return empty;
  }
}

export function storeSave(save: Save): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(save));
  } catch {
    // Storage is full or blocked: the session still works, it just will not be remembered.
  }
}

export function hillSave(save: Save, id: HillId): HillSave {
  let h = save.hills[id];
  if (!h) {
    h = { pb: 0, pbPts: 0, cupBest: 0, bestRank: 0, record: 0 };
    save.hills[id] = h;
  }
  return h;
}
