/**
 * The pocket on screen (docs/CITY_PLAN.md §2): a row of icons above the energy bar, one per thing
 * in `game/pocket/Pocket`, and a small card for the thing looked at (what it is, what to do with
 * it, a Drop button where it can be dropped). Empty pocket: nothing is shown.
 */
import type { Pocket } from '../game/pocket/Pocket';
import { keyLabel, keysVersion } from '../game/keybinds';
import { esc } from './esc';

export class PocketHud {
  private root: HTMLDivElement;
  private row: HTMLDivElement;
  private card: HTMLDivElement;
  private shown = '';
  private note = '';

  constructor(private pocket: Pocket, host: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'pb-pocket';
    this.root.innerHTML = '<div class="pk-card"></div><div class="pk-row"></div>';
    host.prepend(this.root);
    this.row = this.root.querySelector('.pk-row')!;
    this.card = this.root.querySelector('.pk-card')!;
    // Clickable with the cursor or a finger, like the hotbar.
    this.root.addEventListener('pointerdown', (e) => {
      const t = e.target as HTMLElement;
      if (e.button !== 0) return;
      const chip = t.closest<HTMLElement>('.pk-item');
      if (chip) { e.preventDefault(); e.stopPropagation(); this.pocket.select(Number(chip.dataset.i)); return; }
      if (t.closest('.pk-drop')) { e.preventDefault(); e.stopPropagation(); this.pocket.dropSelected(); }
    });
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  update(): void {
    const P = this.pocket, cur = P.current;
    const note = cur ? P.noteOf(cur) : '';
    const key = `${P.version}|${keysVersion()}`;
    if (key === this.shown && note === this.note) return;
    if (key !== this.shown) {
      this.row.innerHTML = P.items.map((it, i) => `<div class="pk-item${i === P.selected ? ' sel' : ''}" data-i="${i}" title="${esc(it.name)}">${it.icon}</div>`).join('')
        + (P.items.length ? `<span class="pk-key">${esc(keyLabel('pocket'))}</span>` : '');
      this.root.classList.toggle('on', P.items.length > 0);
      // The hint line sits where the row and the card are: it moves up (style.css).
      document.body.classList.toggle('pocket', P.items.length > 0);
      document.body.classList.toggle('pocket-card', !!cur);
    }
    this.shown = key;
    this.note = note;
    this.card.classList.toggle('on', !!cur);
    if (cur) {
      this.card.innerHTML = `<b>${cur.icon} ${esc(cur.name)}</b><span>${esc(note)}</span>`
        + (cur.drop ? `<button class="pk-drop">Drop <i>${esc(keyLabel('drop'))}</i></button>` : '<em>You keep this on you</em>');
    }
  }
}
