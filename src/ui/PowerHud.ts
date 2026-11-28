/**
 * Power HUD: hotbar (8 slots with icon, key, a sweep while the energy for a power is short, selection), energy bar,
 * super-jump charge, karma balance, a small mode chip, and toasts for awards and events.
 */
import type { AbilitySystem } from '../game/abilities/AbilitySystem';
import { ABILITY, ABILITIES, HOTBAR_SLOTS } from '../game/abilities/defs';
import { keyLabel, keysVersion } from '../game/keybinds';
import { isTouch } from './touch';

export type ToastKind = 'karma' | 'info' | 'warn' | 'core' | 'deny';

export class PowerHud {
  private root: HTMLDivElement;
  private slots: HTMLDivElement[] = [];
  private energyFill: HTMLDivElement;
  private energyText: HTMLSpanElement;
  private chargeFill: HTMLDivElement;
  private karmaEl: HTMLDivElement;
  private toasts: HTMLDivElement;
  private chip: HTMLDivElement;
  /** New hero: "choose your first powers", until the first purchase. */
  private nudge: HTMLDivElement;
  private nudgeKey = '';
  /** Open the powers screen (the nudge is clickable). */
  openPowers?: () => void;
  private shown = '';
  private lastE = '';
  private lastTrend = '';
  private lastDeny = '';
  private lastDenyT = 0;

  constructor(private abilities: AbilitySystem) {
    const sandbox = abilities.progress.sandbox;
    this.root = document.createElement('div');
    this.root.id = 'powerbar';
    this.root.innerHTML = `
      <div class="pb-top">
        <div class="pb-energy" title="Energy"><div class="pb-efill"></div><div class="pb-charge"></div><span class="pb-etext"></span></div>
        <div class="pb-karma" title="Karma — earned by good deeds, spent on powers (P)"></div>
      </div>
      <div class="pb-slots"></div>`;
    document.body.appendChild(this.root);
    const q = <T extends Element>(s: string) => this.root.querySelector(s) as T;
    this.energyFill = q('.pb-efill');
    this.energyText = q('.pb-etext');
    this.chargeFill = q('.pb-charge');
    this.karmaEl = q('.pb-karma');
    this.karmaEl.style.display = sandbox ? 'none' : '';
    const bar = q<HTMLDivElement>('.pb-slots');
    for (let i = 0; i < HOTBAR_SLOTS; i++) {
      const s = document.createElement('div');
      s.className = 'pslot';
      // Clickable with the cursor or a finger: tap powers fire, held powers run while it is down.
      s.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); this.abilities.click(i); });
      s.addEventListener('contextmenu', (e) => e.preventDefault());
      bar.appendChild(s);
      this.slots.push(s);
    }
    this.toasts = document.createElement('div');
    this.toasts.id = 'toasts';
    document.body.appendChild(this.toasts);
    this.chip = document.createElement('div');
    this.chip.id = 'modechip';
    this.chip.className = sandbox ? 'sandbox' : 'normal';
    this.chip.textContent = sandbox ? 'Sandbox' : 'Normal';
    this.chip.title = sandbox ? 'Sandbox mode: every power at full strength' : 'Normal mode: earn karma with good deeds, buy powers with P';
    document.body.appendChild(this.chip);
    this.nudge = document.createElement('div');
    this.nudge.id = 'firstpowers';
    this.nudge.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); this.openPowers?.(); });
    document.body.appendChild(this.nudge);
    abilities.progress.onChange.push(() => { this.shown = ''; });
  }

  /** `accent`: a story toast (game/story) with an edge in its thread's colour. */
  toast(html: string, kind: ToastKind = 'info', ms = 4200, accent?: string): void {
    if (kind === 'deny') {
      // Refusals repeat quickly (holding a key): one at a time.
      const now = performance.now();
      if (html === this.lastDeny && now - this.lastDenyT < 2500) return;
      this.lastDeny = html; this.lastDenyT = now;
    }
    const d = document.createElement('div');
    d.className = `toast ${kind}${accent ? ' story' : ''}`;
    if (accent) d.style.setProperty('--accent', accent);
    d.innerHTML = html;
    this.toasts.appendChild(d);
    while (this.toasts.children.length > 4) this.toasts.firstElementChild!.remove();
    requestAnimationFrame(() => d.classList.add('in'));
    setTimeout(() => { d.classList.remove('in'); d.classList.add('out'); setTimeout(() => d.remove(), 500); }, ms);
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? '' : 'none';
    this.nudge.style.display = v ? '' : 'none';
  }

  update(): void {
    const a = this.abilities, pr = a.progress;
    // Slots: rebuild the content only on change.
    const key = `${keysVersion()}|${pr.slots.join(',')}|${a.selected}|${pr.karma}|${ABILITIES.map((d) => pr.rank(d.id)).join('')}`;
    if (key !== this.shown) {
      this.shown = key;
      this.slots.forEach((el, i) => {
        const id = pr.slots[i];
        const def = id ? ABILITY[id] : null;
        el.classList.toggle('sel', i === a.selected);
        el.classList.toggle('empty', !def);
        el.classList.toggle('locked', !!def && !pr.unlocked(def.id));
        el.innerHTML = `<span class="k">${keyLabel(`slot${i + 1}`)}</span>${def ? `<span class="ic">${def.icon}</span><span class="cd"></span>` : ''}`;
        el.title = def ? `${def.name}${pr.unlocked(def.id) ? ` (rank ${pr.rank(def.id)})` : ' (locked)'}` : 'Empty slot — assign a power with P';
      });
      this.karmaEl.innerHTML = `<b>${pr.karma}</b> karma`;
    }
    // A new hero with karma to spend and nothing bought yet: say so until the first purchase.
    // (Not while the powers screen is open: abilities are off then.)
    const nk = !pr.sandbox && a.enabled && !pr.boughtAny && pr.canBuyAny ? `${pr.karma}|${keysVersion()}` : '';
    if (nk !== this.nudgeKey) {
      this.nudgeKey = nk;
      this.nudge.classList.toggle('on', !!nk);
      if (nk) this.nudge.innerHTML = isTouch()
        ? `You have <b>${pr.karma} karma</b> — tap here to choose your first powers`
        : `You have <b>${pr.karma} karma</b> — press <b>${keyLabel('powers')}</b> to choose your first powers`;
    }
    // Sweeps (energy still missing for a tap power, or its short debounce) and the active state.
    this.slots.forEach((el, i) => {
      const id = pr.slots[i];
      if (!id) return;
      const c = a.cooldown.get(id), need = pr.unlocked(id) ? a.cost(id) : 0;
      const f = Math.max(c ? c.left / c.full : 0, need > a.energy ? 1 - a.energy / need : 0);
      const cd = el.querySelector<HTMLSpanElement>('.cd');
      if (cd) cd.style.setProperty('--f', String(f));
      el.classList.toggle('cooling', f > 0);
      el.classList.toggle('on', a.active(id));
    });
    const trend = a.energyRate < -0.05 ? 'drain' : a.energyRate < 0.05 && a.energy < a.maxEnergy ? 'hold' : '';
    if (trend !== this.lastTrend) {
      this.lastTrend = trend;
      this.energyFill.classList.toggle('drain', trend === 'drain');
      this.energyFill.classList.toggle('hold', trend === 'hold');
      this.energyFill.parentElement!.title = trend === 'drain' ? 'Energy — your giant size is draining it' : trend === 'hold' ? 'Energy — not recovering (flying, or your size eats the regeneration)' : 'Energy';
    }
    // The charge bar: a super jump's climb, or a focus beam gathering.
    const charge = Math.max(a.charge, a.gathering);
    const e = `${Math.floor(a.energy)}/${Math.round(a.maxEnergy)}|${charge.toFixed(2)}`;
    if (e !== this.lastE) {
      this.lastE = e;
      this.energyFill.style.width = `${(a.energy / a.maxEnergy) * 100}%`;
      this.energyText.textContent = pr.sandbox ? '∞' : `${Math.floor(a.energy)}`;
      this.chargeFill.style.width = charge >= 0 ? `${charge * 100}%` : '0%';
      this.chargeFill.style.opacity = charge >= 0 ? '1' : '0';
    }
  }
}
