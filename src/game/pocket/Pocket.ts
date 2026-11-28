/**
 * The pocket (docs/CITY_PLAN.md §2): the small things the hero has on them, as a list. Nothing in
 * it is drawn on the hero's body; `ui/PocketHud` shows it as a row of icons.
 *
 * Pure: no DOM, no three.js (in selftest.ts). A system that hands the hero something calls `put`
 * and, when the thing is gone (given back, used up, its story over), `take`. The pocket does not
 * own the things yet: each belongs to the system that put it there, which also says what dropping
 * it means (`drop`, absent for things that cannot be dropped).
 */

export interface PocketItem {
  /** Unique while it is in the pocket (`loot:12`, `wallet`, `shard`). */
  id: string;
  /** One emoji (the HUD icon). */
  icon: string;
  name: string;
  /** What to do with it: one line, plain text. A function when it changes (where it goes back). */
  note: string | (() => string);
  /** Take it out and leave it where the hero stands. Absent: it cannot be dropped. */
  drop?: () => void;
}

export class Pocket {
  readonly items: PocketItem[] = [];
  /** The thing looked at (its card is open), or -1. */
  selected = -1;
  /** Raised on every change of the list or the selection (the HUD redraws on it). */
  version = 0;

  has(id: string): boolean { return this.items.some((i) => i.id === id); }

  /** Put a thing in (or replace the one with the same id). */
  put(item: PocketItem): void {
    const k = this.items.findIndex((i) => i.id === item.id);
    if (k >= 0) this.items[k] = item; else this.items.push(item);
    this.version++;
  }

  /** The thing is gone from the pocket (not dropped: its `drop` is not called). True when it was there. */
  take(id: string): boolean {
    const k = this.items.findIndex((i) => i.id === id);
    if (k < 0) return false;
    this.items.splice(k, 1);
    if (this.selected === k) this.selected = -1;
    else if (this.selected > k) this.selected--;
    this.version++;
    return true;
  }

  /** Look at a thing (-1 or the same again: close the card). */
  select(i: number): void {
    this.selected = i === this.selected || i < 0 || i >= this.items.length ? -1 : i;
    this.version++;
  }

  /** The Pocket key: the first thing, then the next, then closed again. */
  cycle(): void { this.select(this.selected + 1 < this.items.length ? this.selected + 1 : -1); }

  get current(): PocketItem | null { return this.items[this.selected] ?? null; }

  noteOf(item: PocketItem): string { return typeof item.note === 'function' ? item.note() : item.note; }

  /** Drop the thing looked at. True when something was dropped. */
  dropSelected(): boolean {
    const it = this.current;
    if (!it?.drop) return false;
    const drop = it.drop;
    this.take(it.id);
    drop();
    return true;
  }
}
