/**
 * Scene States — the GM's window.
 *
 * Lists the scene's saved states as big buttons: one click applies a state. The "Apply to" picker at the top chooses
 * the whole scene or a single level (so the ground floor can be Winter while upstairs is After the fireball).
 * Each state row also has: save over it with the scene as it is now, rename, move up/down, delete.
 * Below: the chosen level's own darkness, and the button that opens the see-through painter.
 */

import { PARTS, SCENE_BUCKET, t, esc } from "./constants.js";
import { applyState, deleteState, getBuckets, getCurrent, getStates, moveState, renameState, saveState } from "./states.js";
import { getLevelDarkness, setLevelDarkness } from "./darkness.js";
import { SeeThroughPainter, hasMask } from "./seethrough.js";

const { ApplicationV2, DialogV2 } = foundry.applications.api;

const PART_ICONS = {
  images: "fa-solid fa-image", tiles: "fa-solid fa-cubes", lights: "fa-solid fa-lightbulb",
  walls: "fa-solid fa-block-brick", darkness: "fa-solid fa-moon"
};

export class SceneStatesApp extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "scene-states-app",
    classes: ["scene-states"],
    window: { title: "SCENESTATES.Title", icon: "fa-solid fa-layer-group", resizable: true },
    position: { width: 420, height: "auto" },
    actions: {
      apply: SceneStatesApp.#onApply,
      save: SceneStatesApp.#onSaveNew,
      overwrite: SceneStatesApp.#onOverwrite,
      rename: SceneStatesApp.#onRename,
      remove: SceneStatesApp.#onDelete,
      up: SceneStatesApp.#onUp,
      down: SceneStatesApp.#onDown,
      paint: SceneStatesApp.#onPaint
    }
  };

  /** The one open window. */
  static instance = null;

  /** Open (or bring forward) the window for a scene (default: the one on the canvas). */
  static open(scene=canvas.scene) {
    if ( !scene ) return ui.notifications.warn(t("NoScene"));
    if ( this.instance && (this.instance.scene !== scene) ) this.instance.close();
    this.instance ??= new this({ scene });
    this.instance.render({ force: true });
    return this.instance;
  }

  constructor(options={}) {
    super(options);
    this.scene = options.scene;
    // Default target: the level being viewed on a multi-level scene, otherwise the whole scene.
    const viewed = (this.scene === canvas.scene) ? canvas.level?.id : null;
    this.target = (this.scene.levels.size > 1 && viewed) ? viewed : "all";
  }

  /** @override */
  get title() {
    return `${t("Title")}: ${this.scene?.name ?? ""}`;
  }

  /** The buckets the "Apply to" picker points at. */
  get targetBuckets() {
    return this.target === "all" ? null : [this.target];
  }

  /** @override */
  async _renderHTML() {
    const scene = this.scene;
    const levels = scene.levels.sorted;
    const multi = levels.length > 1;
    const states = getStates(scene);
    const current = getCurrent(scene);
    const levelName = id => (id === SCENE_BUCKET) ? t("Shared") : (scene.levels.get(id)?.name ?? id);

    const options = [`<option value="all" ${this.target === "all" ? "selected" : ""}>${esc(t("WholeScene"))}</option>`]
      .concat(levels.map(l => `<option value="${l.id}" ${this.target === l.id ? "selected" : ""}>${esc(l.name)}</option>`))
      .join("");

    const rows = states.map((s, i) => {
      const showing = getBuckets(scene).filter(b => current[b] === s.id);
      const badges = multi ? showing.filter(b => b !== SCENE_BUCKET).map(b => `<span class="ss-badge">${esc(levelName(b))}</span>`).join("") : "";
      const isOn = this.target === "all" ? showing.length > 0 && showing.length >= getBuckets(scene).filter(b => s.buckets?.[b]).length
        : showing.includes(this.target);
      const parts = s.parts.map(p => `<i class="${PART_ICONS[p]}" data-tooltip="${esc(t(`Part.${p}`))}"></i>`).join("");
      const hasTarget = this.target === "all" || !!s.buckets?.[this.target];
      return `
        <li class="ss-state ${isOn ? "active" : ""}" data-state-id="${s.id}">
          <button type="button" class="ss-apply" data-action="apply" ${hasTarget ? "" : "disabled"}
            data-tooltip="${esc(hasTarget ? t("ApplyHint") : t("NotSavedForLevel"))}">
            <span class="ss-name">${esc(s.name)}</span><span class="ss-parts">${parts}</span>
          </button>
          <div class="ss-badges">${badges}</div>
          <div class="ss-controls">
            <a data-action="overwrite" data-tooltip="${esc(t("Overwrite"))}"><i class="fa-solid fa-floppy-disk"></i></a>
            <a data-action="rename" data-tooltip="${esc(t("Rename"))}"><i class="fa-solid fa-pen"></i></a>
            <a data-action="up" data-tooltip="${esc(t("MoveUp"))}" class="${i === 0 ? "disabled" : ""}"><i class="fa-solid fa-chevron-up"></i></a>
            <a data-action="down" data-tooltip="${esc(t("MoveDown"))}" class="${i === states.length - 1 ? "disabled" : ""}"><i class="fa-solid fa-chevron-down"></i></a>
            <a data-action="remove" data-tooltip="${esc(t("Delete"))}"><i class="fa-solid fa-trash"></i></a>
          </div>
        </li>`;
    }).join("");

    // The chosen level's own darkness and see-through (on "Whole scene", the first level).
    const levelId = this.target === "all" ? (scene === canvas.scene ? canvas.level?.id : null) ?? levels[0]?.id : this.target;
    const level = scene.levels.get(levelId);
    const dark = level ? getLevelDarkness(scene, level.id) : null;
    const own = dark !== null;
    const levelTools = level ? `
      <fieldset class="ss-level-tools">
        <legend>${esc(t("LevelTools", { level: level.name }))}</legend>
        <div class="form-group">
          <label><input type="checkbox" name="ownDark" data-level="${level.id}" ${own ? "checked" : ""}> ${esc(t("OwnDarkness"))}</label>
          <input type="range" name="darkness" data-level="${level.id}" min="0" max="1" step="0.05"
            value="${own ? dark : scene.environment.darknessLevel}" ${own ? "" : "disabled"}>
          <span class="ss-dark-value">${(own ? dark : scene.environment.darknessLevel).toFixed(2)}</span>
        </div>
        <p class="hint">${esc(t(own ? "OwnDarknessHint" : "SceneDarknessHint"))}</p>
        <button type="button" data-action="paint" data-level="${level.id}">
          <i class="fa-solid fa-eye-low-vision"></i> ${esc(t(hasMask(level) ? "EditSeeThrough" : "PaintSeeThrough"))}
        </button>
      </fieldset>` : "";

    return `
      ${multi ? `<div class="form-group ss-target"><label>${esc(t("ApplyTo"))}</label><select name="target">${options}</select></div>` : ""}
      ${states.length ? `<ol class="ss-states">${rows}</ol>` : `<p class="ss-empty">${esc(t("NoStates"))}</p>`}
      <button type="button" class="ss-save" data-action="save"><i class="fa-solid fa-plus"></i> ${esc(t("SaveNew"))}</button>
      ${levelTools}`;
  }

  /** @override */
  _replaceHTML(result, content) {
    content.innerHTML = result;
    content.querySelector("[name=target]")?.addEventListener("change", e => { this.target = e.target.value; this.render(); });
    const own = content.querySelector("[name=ownDark]");
    const range = content.querySelector("[name=darkness]");
    const label = content.querySelector(".ss-dark-value");
    own?.addEventListener("change", async e => {
      const value = e.target.checked ? Number(range.value) : null;
      await setLevelDarkness(this.scene, e.target.dataset.level, value);
    });
    range?.addEventListener("input", e => { label.textContent = Number(e.target.value).toFixed(2); });
    range?.addEventListener("change", async e => {
      await setLevelDarkness(this.scene, e.target.dataset.level, Number(e.target.value));
    });
  }

  /** @override */
  _onClose(options) {
    super._onClose?.(options);
    SceneStatesApp.instance = null;
  }

  /* --- Actions --- */

  static #stateId(target) {
    return target.closest("[data-state-id]")?.dataset.stateId;
  }

  static async #onApply(event, target) {
    const id = SceneStatesApp.#stateId(target);
    target.disabled = true;
    await applyState(this.scene, id, this.targetBuckets);
    this.render();
  }

  /** Save the scene as it is now as a new state: name, which parts, and whole scene or just this level. */
  static async #onSaveNew() {
    const scene = this.scene;
    const lvl = this.target === "all" ? null : scene.levels.get(this.target);
    const checks = PARTS.map(p => `
      <label class="ss-check"><input type="checkbox" name="part-${p}" checked> <i class="${PART_ICONS[p]}"></i> ${esc(t(`Part.${p}`))}</label>`).join("");
    const data = await DialogV2.input({
      window: { title: t("SaveNew"), icon: "fa-solid fa-floppy-disk" },
      content: `
        <div class="form-group"><label>${esc(t("StateName"))}</label>
          <input type="text" name="name" placeholder="${esc(t("StateNamePlaceholder"))}" autofocus required></div>
        <fieldset><legend>${esc(t("Parts"))}</legend>${checks}</fieldset>
        <p class="hint">${esc(lvl ? t("SaveLevelOnly", { level: lvl.name }) : t("SaveWholeScene"))}</p>`,
      ok: { label: t("Save"), icon: "fa-solid fa-floppy-disk" }
    });
    if ( !data?.name?.trim() ) return;
    const parts = PARTS.filter(p => data[`part-${p}`]);
    if ( !parts.length ) return ui.notifications.warn(t("NoParts"));
    await saveState(scene, { name: data.name.trim(), parts, buckets: lvl ? [lvl.id] : null });
    this.render();
  }

  /** Save over a state with the scene as it is now (only the chosen level, if one is chosen). */
  static async #onOverwrite(event, target) {
    const id = SceneStatesApp.#stateId(target);
    const state = getStates(this.scene).find(s => s.id === id);
    if ( !state ) return;
    const lvl = this.target === "all" ? null : this.scene.levels.get(this.target);
    const ok = await DialogV2.confirm({
      window: { title: t("Overwrite") },
      content: `<p>${esc(lvl ? t("OverwriteLevelConfirm", { name: state.name, level: lvl.name }) : t("OverwriteConfirm", { name: state.name }))}</p>`
    });
    if ( !ok ) return;
    await saveState(this.scene, { id, buckets: lvl ? [lvl.id] : null });
    this.render();
  }

  static async #onRename(event, target) {
    const id = SceneStatesApp.#stateId(target);
    const state = getStates(this.scene).find(s => s.id === id);
    if ( !state ) return;
    const data = await DialogV2.input({
      window: { title: t("Rename") },
      content: `<div class="form-group"><label>${esc(t("StateName"))}</label>
        <input type="text" name="name" value="${esc(state.name)}" autofocus></div>`,
      ok: { label: t("Save") }
    });
    if ( data?.name ) await renameState(this.scene, id, data.name);
    this.render();
  }

  static async #onDelete(event, target) {
    const id = SceneStatesApp.#stateId(target);
    const state = getStates(this.scene).find(s => s.id === id);
    if ( !state ) return;
    const ok = await DialogV2.confirm({
      window: { title: t("Delete") },
      content: `<p>${esc(t("DeleteConfirm", { name: state.name }))}</p>`
    });
    if ( !ok ) return;
    await deleteState(this.scene, id);
    this.render();
  }

  static async #onUp(event, target) {
    await moveState(this.scene, SceneStatesApp.#stateId(target), -1);
    this.render();
  }

  static async #onDown(event, target) {
    await moveState(this.scene, SceneStatesApp.#stateId(target), 1);
    this.render();
  }

  /** Open the see-through painter on the chosen level (viewing that level first if needed). */
  static async #onPaint(event, target) {
    const levelId = target.dataset.level;
    if ( this.scene !== canvas.scene ) await this.scene.view();
    if ( canvas.level?.id !== levelId ) await this.scene.view({ level: levelId });
    SeeThroughPainter.open();
  }
}

/** Re-draw the window when its scene (or one of its levels or regions) changes. */
export function refreshApp(document) {
  const app = SceneStatesApp.instance;
  if ( !app?.rendered ) return;
  const scene = document.documentName === "Scene" ? document : document.parent;
  if ( (scene === app.scene) || (scene?.parent === app.scene) ) app.render();
}

