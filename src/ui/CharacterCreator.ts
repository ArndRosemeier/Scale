/**
 * Character creator: the hero as a MetaHuman (Epic MetaHuman Creator's parameters, through Actors'
 * `MetaHuman.create`; see humanoid/metahuman/hero.ts) in a full-screen dialog over the start menu
 * or the clothes shop mirror. The stage shows the hero (drag to orbit, scroll to zoom); the panel
 * sets the body (MetaHuman's body controls), the face (MetaHuman's simple face sliders), skin,
 * hair, eyes and the outfit from the Actors wardrobe (today's, vintage, medieval, futuristic,
 * fantasy...); Save hands back the look and a thumbnail.
 *
 * Players make people only: MetaHuman Creator makes humans, and the game asks for no other people.
 *
 * The stage (one renderer) is made once and reused for every opening; the game start releases it
 * (disposeCreatorPreview).
 */
import * as THREE from 'three';
import { CharacterStage, type CharacterCatalog } from '@actors/generator';
import type { ActorRuntime } from '@actors/core';
import type { MetaHuman, MetaHumanHairKind, MetaHumanSet, MetaHumanSpec } from '@actors/three';
import { holdBackdrop } from './backdrop/Backdrop';
import { normalizeLook, type CharacterLook } from '../avatar/look';
import { actors } from '../humanoid/actors/service';
import { createMeta, faceMasculine, fitHeight, genderOf, groom, measuredHeight, metaHumanSet, randomMetaSpec, resolveMetaLook, wardrobeRuntime, wearingOrder } from '../humanoid/metahuman/hero';
import { cityOutfit } from '../humanoid/client/wardrobe';
import { dressPlan } from '../humanoid/actors/outfit';
import { WEBGPU, WEBGPU_FORCE_GL } from '../render/gpuMode';

const FIRST = ['Alex', 'Sam', 'Robin', 'Jamie', 'Charlie', 'Noa', 'Kim', 'Toni', 'Max', 'Lou', 'Mika', 'Jo', 'Ari', 'Remy', 'Sasha', 'Jules', 'Eli', 'Nico', 'Rio', 'Kai'];

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

// ------------------------------------------------------------------ shared stage

interface Studio {
  host: HTMLDivElement;
  stage: CharacterStage;
  set: MetaHumanSet;
  runtime: ActorRuntime;
  catalog: CharacterCatalog;
}

let studio: Promise<Studio> | null = null;

function sharedStudio(): Promise<Studio> {
  return (studio ??= (async () => {
    const host = h('div', 'cc-canvas');
    // (Parked, hidden, until a dialog takes it: the stage sizes itself to its container.)
    host.style.cssText = 'position:absolute;inset:0;display:none';
    document.body.appendChild(host);
    const stage = await CharacterStage.create(host, { renderer: WEBGPU ? (WEBGPU_FORCE_GL ? 'webgpu-gl' : 'webgpu') : 'webgl', background: 0x10161d });
    // The dialog runs its own loop (paused while closed).
    stage.renderer.setAnimationLoop(null);
    const [set, runtime, catalog] = await Promise.all([metaHumanSet(), wardrobeRuntime(), actors.catalog()]);
    return { host, stage, set, runtime, catalog };
  })().catch((e) => {
    studio = null;
    throw e;
  }));
}

/** Release the creator's stage (its renderer; called when the game starts). */
export function disposeCreatorPreview(): void {
  const s = studio;
  studio = null;
  void s?.then((x) => {
    x.stage.dispose();
    x.host.remove();
  }, () => undefined);
}

// ------------------------------------------------------------------ dialog

export interface CreatorResult {
  name: string;
  look: CharacterLook;
  thumb?: string;
}

export interface CreatorOptions {
  /** Edit an existing character (otherwise a random new one). */
  name?: string;
  look?: CharacterLook;
  onSave: (r: CreatorResult) => void | Promise<void>;
  onClose?: () => void;
}

/** The body controls the panel offers (MetaHuman Creator's own; each brings the proportions that go with it). */
const BODY: [string, string, number, number][] = [
  ['Masculine/Feminine', 'Masculine … feminine', -2, 2],
  ['Height', 'Height (cm)', 150, 205],
  ['Fat', 'Body fat', -2, 2.5],
  ['Muscularity', 'Muscles', -2, 2.3],
];

const HAIR_COLOURS = ['#0e0b09', '#1c1410', '#2e1f16', '#4a3122', '#6b4a2f', '#8c6a43', '#b89466', '#d8c39a', '#e8dcc0', '#a0522d', '#7a2e1c', '#9a9a9a'];
const EYE_COLOURS = ['#2e1d12', '#4b3420', '#6a4a2a', '#8a6a3a', '#5a7a4e', '#3d6fa8', '#6c8fb8', '#7a8a96'];
const HAIR_KINDS: [MetaHumanHairKind, string][] = [['hair', 'Hair'], ['eyebrows', 'Brows'], ['beard', 'Beard'], ['mustache', 'Moustache']];

/** "Hair_M_BobCurly" → "Bob curly (medium)". */
function groomLabel(g: string): string {
  const [, len, ...rest] = g.split('_');
  const words = rest.join(' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  const size = { S: 'short', M: 'medium', L: 'long' }[len] ?? '';
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}${size ? ` (${size})` : ''}`;
}

export class CharacterCreator {
  readonly el: HTMLDivElement;
  private name: HTMLInputElement;
  private stageEl: HTMLDivElement;
  private stageMsg: HTMLElement;
  private panel: HTMLDivElement;
  private tabs: HTMLDivElement;
  private studio: Studio | null = null;
  private mh: MetaHuman | null = null;
  /** The look as edited (spec, outfit, colours). */
  private spec: MetaHumanSpec = {};
  private outfit: string[] = [];
  private colors: Record<string, string> = {};
  private initial: { spec: MetaHumanSpec; outfit: string[]; colors: Record<string, string> } | null = null;
  private tab = 'Body';
  private pose: 'idle' | 'walk' = 'idle';
  private closed = false;
  /** Changes run one after another (a slider dragged quickly coalesces to its last value). */
  private queue: Promise<void> = Promise.resolve();
  private pending = new Map<string, () => Promise<void> | void>();
  private onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); this.close(); }
  };

  constructor(private opts: CreatorOptions) {
    this.el = h('div', 'cc');
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Character creator');

    // ---- stage
    this.stageEl = h('div', 'cc-stage');
    this.stageMsg = h('div', 'cc-stage-msg', 'Loading the character creator…');
    const bar = h('div', 'cc-stage-bar');
    const poseBtns = h('div', 'cc-seg');
    for (const [id, label] of [['idle', 'Stand'], ['walk', 'Walk']] as const) {
      const b = h('button', id === 'idle' ? 'on' : '', label);
      b.type = 'button';
      b.onclick = () => {
        this.pose = id;
        void this.playPose();
        for (const x of poseBtns.children) x.classList.toggle('on', x === b);
      };
      poseBtns.appendChild(b);
    }
    const face = h('button', 'cc-btn', 'Face');
    face.type = 'button';
    face.title = 'Look at the face';
    face.onclick = () => {
      const s = this.studio;
      if (!s) return;
      const y = this.height() * 0.93;
      s.stage.view([0.15, y, 0.9], [0, y, 0]);
    };
    const body = h('button', 'cc-btn', 'Body');
    body.type = 'button';
    body.onclick = () => this.frameBody();
    const random = h('button', 'cc-btn', 'Random');
    random.type = 'button';
    random.title = 'A new random person (keeps the outfit)';
    random.onclick = () => void this.randomize();
    bar.append(body, face, poseBtns, random);
    this.stageEl.append(h('div', 'cc-halo'), this.stageMsg, bar, h('div', 'cc-hint', 'Drag to rotate · scroll to zoom'));

    // ---- side panel
    const side = h('div', 'cc-side');
    const head = h('div', 'cc-head');
    head.appendChild(h('div', 'cc-title', opts.look ? 'Edit character' : 'Create character'));
    this.name = h('input', 'cc-name');
    this.name.type = 'text';
    this.name.maxLength = 24;
    this.name.spellcheck = false;
    this.name.placeholder = 'Name';
    this.name.value = opts.name ?? FIRST[Math.floor(Math.random() * FIRST.length)];
    this.name.setAttribute('aria-label', 'Character name');
    head.appendChild(this.name);
    this.tabs = h('div', 'cc-tabs');
    for (const t of ['Body', 'Face', 'Skin', 'Hair', 'Eyes', 'Outfit']) {
      const b = h('button', t === this.tab ? 'on' : '', t);
      b.type = 'button';
      b.onclick = () => {
        this.tab = t;
        for (const x of this.tabs.children) x.classList.toggle('on', x === b);
        this.render();
      };
      this.tabs.appendChild(b);
    }
    this.panel = h('div', 'cc-editor');
    const foot = h('div', 'cc-foot');
    const reset = h('button', 'cc-btn ghost', 'Reset');
    reset.type = 'button';
    reset.title = opts.look ? 'Back to the saved version' : 'Back to the first suggestion';
    reset.onclick = () => { if (this.initial) void this.rebuild(structuredClone(this.initial.spec), [...this.initial.outfit], { ...this.initial.colors }); };
    const cancel = h('button', 'cc-btn ghost', 'Cancel');
    cancel.type = 'button';
    cancel.onclick = () => this.close();
    const save = h('button', 'cc-btn primary', 'Save character');
    save.type = 'button';
    save.onclick = () => void this.save(save);
    const credit = h('div', 'cc-credit', 'Characters: MetaHuman (Epic Games) through Actors · clothes: Actors (MakeHuman assets, CC0 or CC BY as marked; authors in Help › Credits) · Quaternius CC0 animations');
    foot.append(reset, credit, h('div', 'cc-spacer'), cancel, save);
    side.append(head, this.tabs, this.panel, foot);

    this.el.append(this.stageEl, side);
    document.body.appendChild(this.el);
    holdBackdrop(true);
    window.addEventListener('keydown', this.onKey);
    void this.init();
  }

  private async init(): Promise<void> {
    // The first time (or after an update) the MetaHuman files download (some 40 MB for one hero,
    // more as hairstyles are tried): say how far it has got, so a slow line does not look like a hang.
    const t0 = performance.now();
    performance.setResourceTimingBufferSize(Math.max(2000, performance.getEntriesByType('resource').length + 500));
    const loaded = (): number => {
      let b = 0;
      for (const e of performance.getEntriesByType('resource') as PerformanceResourceTiming[]) if (e.startTime >= t0 - 1 && /\/(packs|metahuman)\//.test(e.name)) b += e.transferSize;
      return b;
    };
    const tick = window.setInterval(() => {
      const mb = loaded() / 1e6;
      if (mb >= 0.5 && !this.stageMsg.classList.contains('hide')) this.stageMsg.textContent = `Loading the character creator… downloading (first time only): ${mb.toFixed(0)} MB so far`;
    }, 500);
    try {
      await this.load();
      window.clearInterval(tick);
      if (this.mh) this.stageMsg.classList.add('hide');
    } finally {
      window.clearInterval(tick);
      console.log(`[creator] ready after ${((performance.now() - t0) / 1000).toFixed(1)} s, ${(loaded() / 1e6).toFixed(1)} MB downloaded`);
    }
  }

  private async load(): Promise<void> {
    let s: Studio;
    try {
      s = await sharedStudio();
    } catch (e) {
      console.error(e);
      this.stageMsg.textContent = `The character creator could not load (${(e as Error).message}).`;
      return;
    }
    if (this.closed) return;
    this.studio = s;
    this.stageEl.insertBefore(s.host, this.stageMsg);
    s.host.style.display = '';
    // The look to edit, or a random new person in everyday clothes.
    let spec: MetaHumanSpec, outfit: string[], colors: Record<string, string>;
    if (this.opts.look) {
      const look = structuredClone(normalizeLook(this.opts.look));
      spec = await resolveMetaLook(look);
      outfit = look.meta.outfit;
      colors = look.meta.garmentColors;
    } else {
      spec = await randomMetaSpec((Math.random() * 2 ** 32) >>> 0);
      // Everyday clothes, as a city person of that sex would wear them.
      const gender = genderOf(spec);
      const plan = dressPlan(cityOutfit((Math.random() * 2 ** 32) >>> 0, gender, 0.4, 0.2, 0.3), gender < 0.5, new Set(s.catalog.garments.map((g) => g.id)));
      outfit = plan.garments;
      colors = plan.colors;
    }
    if (this.closed) return;
    this.initial = { spec: structuredClone(spec), outfit: [...outfit], colors: { ...colors } };
    await this.rebuild(spec, outfit, colors);
    if (this.closed) return;
    this.stageMsg.classList.add('hide');
    let last = performance.now();
    s.stage.renderer.setAnimationLoop(() => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      this.mh?.update(dt);
      s.stage.controls.update();
      s.stage.renderer.render(s.stage.scene, s.stage.camera);
    });
  }

  /** A whole new MetaHuman for these parameters (first load, Random, Reset). */
  private rebuild(spec: MetaHumanSpec, outfit: string[], colors: Record<string, string>): Promise<void> {
    return this.run(async () => {
      const s = this.studio;
      if (!s) return;
      this.stageMsg.textContent = 'Making the character…';
      this.stageMsg.classList.remove('hide');
      const mh = await createMeta(s.set, spec);
      if (this.closed) { mh.dispose(); return; }
      for (const [g, c] of Object.entries(colors)) mh.setGarmentColor(g, c);
      await mh.wear(s.runtime, this.available(outfit));
      this.mh?.dispose();
      this.mh = mh;
      this.spec = mh.spec;
      this.outfit = outfit;
      this.colors = colors;
      s.stage.scene.add(mh.object);
      await this.playPose();
      this.frameBody();
      this.stageMsg.classList.add('hide');
      this.render();
    });
  }

  private available(outfit: string[]): string[] {
    const have = new Set(this.studio?.runtime.manifest.meshes.map((m) => m.name) ?? []);
    return wearingOrder(outfit.filter((g) => have.has(g)), this.studio!.catalog);
  }

  private async playPose(): Promise<void> {
    const s = this.studio, mh = this.mh;
    if (!s || !mh) return;
    try {
      mh.play(await s.runtime.loadClip(this.pose));
    } catch (e) {
      console.warn('[creator] clip', this.pose, e);
    }
  }

  /** Queue a change; changes with the same key coalesce (only the last value of a dragged slider runs). */
  private change(key: string, fn: () => Promise<void> | void): void {
    const waiting = this.pending.has(key);
    this.pending.set(key, fn);
    if (waiting) return;
    void this.run(async () => {
      const f = this.pending.get(key);
      this.pending.delete(key);
      if (f && this.mh) await f();
    });
  }

  private run(fn: () => Promise<void>): Promise<void> {
    const p = this.queue.then(fn).catch((e) => console.error('[creator]', e));
    this.queue = p;
    return p;
  }

  private async randomize(): Promise<void> {
    const spec = await randomMetaSpec((Math.random() * 2 ** 32) >>> 0);
    await this.rebuild(spec, this.outfit, this.colors);
  }

  // ---------------------------------------------------------------- panel

  private render(): void {
    const s = this.studio, mh = this.mh;
    this.panel.textContent = '';
    if (!s || !mh) return;
    const sec = (title: string) => {
      const d = h('div', 'cc-sec');
      d.appendChild(h('div', 'cc-sec-title', title));
      this.panel.appendChild(d);
      return d;
    };
    const slider = (parent: HTMLElement, label: string, min: number, max: number, value: number, step: number, on: (v: number) => void) => {
      const row = h('label', 'cc-slider');
      const val = h('span', 'cc-sl-val', value.toFixed(step < 1 ? 2 : 0));
      const input = h('input');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(value);
      input.oninput = () => {
        const v = Number(input.value);
        val.textContent = v.toFixed(step < 1 ? 2 : 0);
        on(v);
      };
      row.append(h('span', '', label), val, input);
      parent.appendChild(row);
    };
    const chips = (parent: HTMLElement, items: [string, string][], on: string | null, pick: (id: string) => void) => {
      const d = h('div', 'cc-chips');
      for (const [id, label] of items) {
        const b = h('button', `cc-chip${id === on ? ' on' : ''}`, label);
        b.type = 'button';
        b.onclick = () => {
          for (const x of d.children) x.classList.toggle('on', x === b);
          pick(id);
        };
        d.appendChild(b);
      }
      parent.appendChild(d);
    };
    const swatches = (parent: HTMLElement, colours: string[], on: string | null | undefined, pick: (c: string) => void) => {
      const d = h('div', 'cc-swatches');
      for (const c of colours) {
        const b = h('button', `cc-swatch${c === on ? ' on' : ''}`);
        b.type = 'button';
        b.style.background = c;
        b.title = c;
        b.onclick = () => {
          for (const x of d.children) x.classList.toggle('on', x === b);
          pick(c);
        };
        d.appendChild(b);
      }
      const custom = h('input', 'cc-custom');
      custom.type = 'color';
      custom.value = on && /^#[0-9a-f]{6}$/i.test(on) ? on : '#808080';
      custom.title = 'Any colour';
      custom.oninput = () => pick(custom.value);
      d.appendChild(custom);
      parent.appendChild(d);
    };

    if (this.tab === 'Body') {
      const d = sec('Body');
      // Height is the real height: the other controls bring height of their own, which is taken back (fitHeight).
      const height = Math.round(measuredHeight(mh) * 100);
      for (const [name, label, min, max] of BODY) {
        slider(d, label, min, max, name === 'Height' ? height : mh.body[name] ?? 0, name === 'Height' ? 1 : 0.05, (v) => this.change(`body:${name}`, () => {
          if (name === 'Height') fitHeight(mh, v / 100);
          else {
            const keep = measuredHeight(mh);
            mh.setBody({ [name]: v });
            fitHeight(mh, keep);
          }
          this.spec = mh.spec;
          this.frameBody();
        }));
      }
      d.appendChild(h('div', 'cc-note', 'Each slider brings the proportions that go with it, as in MetaHuman Creator.'));
    } else if (this.tab === 'Face') {
      const values = s.set.simpleValues(mh.face);
      const groups = new Map<string, HTMLElement>();
      for (const sl of s.set.simpleSliders) {
        const d = groups.get(sl.group) ?? sec(sl.group);
        groups.set(sl.group, d);
        slider(d, sl.label, -1.5, 1.5, values[sl.name] ?? 0, 0.05, (v) => this.change(`face:${sl.name}`, () => {
          mh.setFace(s.set.withSimple(mh.face, { [sl.name]: v }));
          this.spec = mh.spec;
        }));
      }
      const d = sec('Face');
      const b = h('button', 'cc-btn small', 'New face');
      b.type = 'button';
      b.onclick = () => this.change('face:new', () => {
        mh.setFace(s.set.attractiveFace(Math.random, faceMasculine(mh.body['Masculine/Feminine'] ?? 0)));
        this.spec = mh.spec;
        this.render();
      });
      d.appendChild(b);
    } else if (this.tab === 'Skin') {
      const skin = mh.skin ?? { texture: s.set.skinLibrary[0]?.id ?? '000', tone: 0.3, undertone: 0.5 };
      const d = sec('Tone');
      const tones = s.set.skinTones;
      const tone = h('div', 'cc-swatches');
      for (const t of tones) {
        const b = h('button', `cc-swatch${Math.abs(t.tone - skin.tone) < 0.01 && Math.abs(t.undertone - skin.undertone) < 0.01 ? ' on' : ''}`);
        b.type = 'button';
        b.style.background = t.swatch;
        b.onclick = () => this.change('skin', async () => { await mh.setSkin({ tone: t.tone, undertone: t.undertone }); this.spec = mh.spec; this.render(); });
        tone.appendChild(b);
      }
      d.appendChild(tone);
      slider(d, 'Light … dark', 0, 1, skin.tone, 0.01, (v) => this.change('skin', async () => { await mh.setSkin({ tone: v }); this.spec = mh.spec; }));
      slider(d, 'Warm … rosy', 0, 1, skin.undertone, 0.01, (v) => this.change('skin', async () => { await mh.setSkin({ undertone: v }); this.spec = mh.spec; }));
      const t = sec('Skin detail (age, freckles, pores)');
      const lib = h('div', 'cc-swatches');
      for (const x of s.set.skinLibrary) {
        const b = h('button', `cc-swatch${x.id === skin.texture ? ' on' : ''}`);
        b.type = 'button';
        b.style.background = x.swatch;
        b.title = `Skin ${x.id}${x.wrinkles !== undefined ? `, ${x.wrinkles < 0.3 ? 'young' : x.wrinkles < 0.6 ? 'middle-aged' : 'older'}` : ''}`;
        b.onclick = () => {
          for (const y of lib.children) y.classList.toggle('on', y === b);
          this.change('skin:tex', async () => { await mh.setSkin({ texture: x.id }); this.spec = mh.spec; });
        };
        lib.appendChild(b);
      }
      t.appendChild(lib);
    } else if (this.tab === 'Hair') {
      const colour = h('div');
      const own = mh.hair.hair ?? mh.hair.eyebrows;
      const d0 = sec('Hair colour');
      d0.appendChild(colour);
      swatches(colour, HAIR_COLOURS, null, (c) => this.change('hair:colour', async () => {
        for (const [kind] of HAIR_KINDS) {
          const cur = mh.hair[kind];
          if (cur) await mh.setHair(kind, groom(cur.groom, c, cur.white));
        }
        this.spec = mh.spec;
      }));
      slider(d0, 'Grey', 0, 1, own?.white ?? 0, 0.05, (v) => this.change('hair:grey', async () => {
        for (const [kind] of HAIR_KINDS) {
          const cur = mh.hair[kind];
          if (cur) await mh.setHair(kind, { ...cur, white: v });
        }
        this.spec = mh.spec;
      }));
      for (const [kind, label] of HAIR_KINDS) {
        const d = sec(label);
        const items: [string, string][] = s.set.hairLibrary.filter((g) => g.kind === kind).map((g) => [g.groom, groomLabel(g.groom)]);
        if (kind !== 'eyebrows') items.unshift(['', 'None']);
        chips(d, items, mh.hair[kind]?.groom ?? '', (id) => this.change(`hair:${kind}`, async () => {
          const base = mh.hair.hair ?? mh.hair.eyebrows ?? mh.hair.beard;
          await mh.setHair(kind, id ? { ...(base ?? groom(id, '#3a2a1e')), groom: id } : null);
          this.spec = mh.spec;
        }));
      }
    } else if (this.tab === 'Eyes') {
      const d = sec('Iris');
      const lib = h('div', 'cc-swatches');
      for (const e of s.set.eyeLibrary) {
        const b = h('button', `cc-swatch${e.id === mh.eyes.iris ? ' on' : ''}`);
        b.type = 'button';
        b.style.background = e.swatch;
        b.title = `Iris ${e.id}`;
        b.onclick = () => {
          for (const y of lib.children) y.classList.toggle('on', y === b);
          this.change('eyes:iris', async () => { await mh.setEyes({ ...mh.eyes, iris: e.id }); this.spec = mh.spec; });
        };
        lib.appendChild(b);
      }
      d.appendChild(lib);
      const c = sec('Eye colour');
      swatches(c, EYE_COLOURS, mh.eyes.colour, (col) => this.change('eyes:colour', async () => { await mh.setEyes({ ...mh.eyes, colour: col }); this.spec = mh.spec; }));
    } else if (this.tab === 'Outfit') {
      this.renderOutfit(sec, chips, swatches);
    }
  }

  private renderOutfit(
    sec: (t: string) => HTMLElement,
    chips: (p: HTMLElement, items: [string, string][], on: string | null, pick: (id: string) => void) => void,
    swatches: (p: HTMLElement, colours: string[], on: string | null | undefined, pick: (c: string) => void) => void,
  ): void {
    const s = this.studio!;
    const cat = s.catalog;
    const wear = (outfit: string[], colors = this.colors) => this.change('outfit', async () => {
      this.outfit = outfit;
      this.colors = colors;
      for (const [g, c] of Object.entries(colors)) this.mh!.setGarmentColor(g, c);
      await this.mh!.wear(s.runtime, this.available(outfit));
      this.render();
    });
    const female = (this.mh?.body['Masculine/Feminine'] ?? 0) > 0;
    // The wardrobe's outfits put socks under long trousers, where nobody sees them but they poke
    // through the trouser legs in a stride (GPU check of 0.337). City people get none there either
    // (dressPlan); socks stay with skirts, shorts and breeches, and can still be added by hand.
    const occupies = (id: string) => cat.garments.find((g) => g.id === id)?.occupies ?? [];
    const noSocksUnderTrousers = (ids: string[]) => {
      const trousers = ids.some((id) => occupies(id).includes('bottom') && !/skirt|shorts|breeches|hot-pants/.test(id));
      return trousers ? ids.filter((id) => !(occupies(id).length === 1 && occupies(id)[0] === 'socks')) : ids;
    };
    const p = sec('Outfits');
    chips(p, cat.outfits.map((o) => [o.id, o.label]), null, (id) => {
      const o = cat.outfits.find((x) => x.id === id)!;
      void wear(noSocksUnderTrousers([...(female && o.female ? o.female : o.garments)]), { ...(o.colors ?? {}) });
    });
    // Worn garments with their colours.
    const w = sec('Wearing');
    if (!this.outfit.length) w.appendChild(h('div', 'cc-note', 'Nothing yet: pick an outfit or garments below.'));
    const colours = cat.garmentColors.map((c) => c.id);
    for (const g of this.outfit) {
      const info = cat.garments.find((x) => x.id === g);
      const row = h('div', 'cc-field');
      const label = h('div', 'cc-field-label', info?.label ?? g);
      const off = h('button', 'cc-btn small ghost', 'Take off');
      off.type = 'button';
      off.style.marginLeft = '8px';
      off.onclick = () => void wear(this.outfit.filter((x) => x !== g));
      label.appendChild(off);
      row.appendChild(label);
      swatches(row, colours, this.colors[g], (c) => this.change(`colour:${g}`, () => {
        this.colors = { ...this.colors, [g]: c };
        this.mh?.setGarmentColor(g, c);
      }));
      w.appendChild(row);
    }
    // Every garment by category: putting one on takes off those it shares a layer with.
    const groups = new Map<string, [string, string][]>();
    for (const g of cat.garments) {
      const list = groups.get(g.category) ?? [];
      list.push([g.id, g.label]);
      groups.set(g.category, list);
    }
    for (const [category, items] of groups) {
      const d = sec(category);
      chips(d, items, null, (id) => {
        const g = cat.garments.find((x) => x.id === id)!;
        const keep = this.outfit.filter((x) => x !== id && !cat.garments.find((y) => y.id === x)?.occupies.some((o) => g.occupies.includes(o)));
        void wear(this.outfit.includes(id) ? keep : [...keep, id]);
      });
    }
  }

  // ---------------------------------------------------------------- view, save

  private height(): number {
    return this.mh ? measuredHeight(this.mh) : 1.72;
  }

  /** The whole body in view, clear of the bar at the bottom. */
  private frameBody(): void {
    const s = this.studio;
    if (!s) return;
    const k = Math.max(0.3, this.height()) / 1.7;
    s.stage.view([0.55 * k, 1.05 * k, 4.9 * k], [0, 0.82 * k, 0]);
  }

  /** A small front view of the character (PNG). */
  private thumbnail(w = 120, hgt = 160): string | undefined {
    const s = this.studio;
    if (!s) return undefined;
    const { stage } = s;
    try {
      const keepPos = stage.camera.position.clone(), keepTarget = stage.controls.target.clone();
      const ht = this.height();
      stage.view([0, ht * 0.55, ht * 2.6], [0, ht * 0.5, 0]);
      stage.renderer.render(stage.scene, stage.camera);
      const src = stage.renderer.domElement;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = hgt;
      const ctx = c.getContext('2d')!;
      // Centre crop of the frame to the thumbnail's aspect.
      const aspect = w / hgt;
      const sw = Math.min(src.width, src.height * aspect), sh = sw / aspect;
      ctx.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, 0, 0, w, hgt);
      stage.view(keepPos.toArray() as THREE.Vector3Tuple, keepTarget.toArray() as THREE.Vector3Tuple);
      return c.toDataURL('image/png');
    } catch (e) {
      console.warn('[creator] no thumbnail', e);
      return undefined;
    }
  }

  private async save(btn: HTMLButtonElement): Promise<void> {
    if (!this.mh) return;
    btn.disabled = true;
    btn.textContent = 'Saving…';
    // Wait for the last change to show before the thumbnail is taken.
    await this.queue;
    const thumb = this.thumbnail();
    const name = this.name.value.trim() || 'Me';
    const spec = { ...this.mh.spec, outfit: false };
    delete spec.race;
    const look: CharacterLook = { meta: { spec, outfit: [...this.outfit], garmentColors: { ...this.colors } } };
    try {
      await this.opts.onSave({ name, look, thumb });
      this.close();
    } catch (e) {
      console.error(e);
      btn.disabled = false;
      btn.textContent = 'Save character';
      alert(`Could not save: ${(e as Error).message}`);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    window.removeEventListener('keydown', this.onKey);
    const s = this.studio;
    if (s) {
      s.stage.renderer.setAnimationLoop(null);
      s.host.style.display = 'none';
      document.body.appendChild(s.host);
    }
    // (After any change still running: it may be building the character.)
    void this.queue.then(() => {
      this.mh?.dispose();
      this.mh = null;
    });
    this.el.remove();
    holdBackdrop(false);
    this.opts.onClose?.();
  }
}
