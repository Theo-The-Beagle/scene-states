/**
 * Scene States — the GM's window.
 *
 * Lists the scene's saved states as big buttons: one click applies a state. The "Apply to" picker at the top chooses
 * the whole scene or a single level (so the ground floor can be Winter while upstairs is After the fireball).
 * Each state row also has: save over it with the scene as it is now, rename, move up/down, delete.
 * Below: the chosen level's own darkness, the button that opens the see-through painter, and the campaign groups
 * (campaign.js), whose picker switches every scene that has a state of that name.
 */

import { MODULE_ID, PARTS, SCENE_BUCKET, t, esc } from "./constants.js";
import { applyState, deleteState, getBuckets, getCurrent, getStates, moveState, renameState, saveState } from "./states.js";
import { getLevelDarkness, setLevelDarkness } from "./darkness.js";
import { SeeThroughPainter, hasMask } from "./seethrough.js";
import { calendarSources, deleteGroup, getGroups, resolveChoice, same, saveGroup, sceneDimensions, setActive } from "./campaign.js";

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
      paint: SceneStatesApp.#onPaint,
      renameVariant: SceneStatesApp.#onRenameVariant,
      addGroup: SceneStatesApp.#onEditGroup,
      editGroup: SceneStatesApp.#onEditGroup,
      deleteGroup: SceneStatesApp.#onDeleteGroup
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

    // Pickers: one drop-down for the variant (Repaired, Fireball...) and one per campaign group the state names use
    // (Season, Time of day). Shown when the names use at least one campaign group; the full list folds away below.
    const dims = sceneDimensions(scene);
    const picker = dims.groups.length ? this.#pickerHTML(dims, current, levels) : "";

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

    // Campaign groups: one picker each. Values no state name here holds (whole or as a part, like the "Winter" in
    // "Repaired Winter Night") are marked.
    const names = new Set(states.map(s => s.name.trim().toLowerCase()));
    const has = (g, n) => names.has(n.trim().toLowerCase()) || dims.info.some(i => same(i.found.get(g.id), n));
    const groupRows = getGroups().map(g => {
      const opts = [`<option value="">${esc(t("Campaign.Off"))}</option>`].concat(g.states.map(n => {
        const here = has(g, n);
        const label = here ? n : `${n} *`;
        return `<option value="${esc(n)}" ${g.active === n ? "selected" : ""}>${esc(label)}</option>`;
      })).join("");
      const missing = g.active && !has(g, g.active);
      return `
        <div class="form-group ss-group" data-group-id="${g.id}">
          <label>${esc(g.name)}</label>
          <select name="campaign" data-group-id="${g.id}" ${g.follow ? "disabled" : ""}>${opts}</select>
          <a data-action="editGroup" data-tooltip="${esc(t("Campaign.Edit"))}"><i class="fa-solid fa-pen"></i></a>
          <a data-action="deleteGroup" data-tooltip="${esc(t("Campaign.Delete"))}"><i class="fa-solid fa-trash"></i></a>
        </div>
        ${g.follow ? `<p class="hint"><i class="fa-solid fa-calendar-days"></i> ${esc(t("Campaign.Following", { calendar: calendarSources()[g.follow] ?? g.follow }))}</p>` : ""}
        ${missing ? `<p class="hint">${esc(t("Campaign.Missing", { name: g.active }))}</p>` : ""}`;
    }).join("");
    // Folded once set up, with its current values in the heading; open while there are no groups yet.
    const allGroups = getGroups();
    const summary = allGroups.map(g => g.active).filter(Boolean).join(", ");
    const campaign = `
      <details class="ss-campaign" ${(this.campaignOpen || !allGroups.length) ? "open" : ""}>
        <summary>${esc(t("Campaign.Title"))}${summary ? ` <span class="ss-campaign-now">${esc(summary)}</span>` : ""}</summary>
        ${groupRows}
        <p class="hint">${esc(t("Campaign.Hint"))}</p>
        <button type="button" data-action="addGroup"><i class="fa-solid fa-plus"></i> ${esc(t("Campaign.Add"))}</button>
      </details>`;

    return `
      ${multi ? `<div class="form-group ss-target"><label>${esc(t("ApplyTo"))}</label><select name="target">${options}</select></div>` : ""}
      ${picker}
      ${!states.length ? `<p class="ss-empty">${esc(t("NoStates"))}</p>`
        : picker ? `<details class="ss-all" ${this.listOpen ? "open" : ""}><summary>${esc(t("Picker.All", { n: states.length }))}</summary><ol class="ss-states">${rows}</ol></details>`
        : `<ol class="ss-states">${rows}</ol>`}
      <button type="button" class="ss-save" data-action="save"><i class="fa-solid fa-plus"></i> ${esc(t("SaveNew"))}</button>
      ${levelTools}
      ${campaign}`;
  }

  /** @override */
  _replaceHTML(result, content) {
    content.innerHTML = result;
    content.querySelector("[name=target]")?.addEventListener("change", e => { this.target = e.target.value; this.render(); });
    content.querySelector(".ss-all")?.addEventListener("toggle", e => { this.listOpen = e.target.open; });
    content.querySelector(".ss-campaign")?.addEventListener("toggle", e => { this.campaignOpen = e.target.open; });
    for ( const select of content.querySelectorAll(".ss-picker select") ) {
      select.addEventListener("change", () => this.#onPick(content));
    }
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
    for ( const select of content.querySelectorAll("[name=campaign]") ) {
      select.addEventListener("change", async e => {
        e.target.disabled = true;
        await setActive(e.target.dataset.groupId, e.target.value || null);
        this.render();
      });
    }
  }

  /** @override */
  _onClose(options) {
    super._onClose?.(options);
    SceneStatesApp.instance = null;
  }

  /* --- Pickers --- */

  /** The state the picker starts from: the one the chosen level (or, on Whole scene, the first level) shows. */
  #pickerBase(current, levels) {
    const states = this.scene.getFlag(MODULE_ID, "states") ?? {};
    const buckets = this.target === "all" ? [...levels.map(l => l.id), SCENE_BUCKET] : [this.target];
    for ( const b of buckets ) if ( states[current[b]] ) return { id: current[b], ...states[current[b]] };
    return null;
  }

  #pickerHTML(dims, current, levels) {
    const base = this.#pickerBase(current, levels);
    const baseInfo = dims.info.find(i => i.state.id === base?.id);
    const extra = baseInfo?.extra ?? dims.variants[0]?.extra ?? "";
    const label = this.scene.getFlag(MODULE_ID, "variantLabel") || t("Picker.Variant");
    const variantOpts = dims.variants.map(v => `<option value="${esc(v.extra)}" ${v.extra === extra ? "selected" : ""}>${esc(v.label || t("Picker.Normal"))}</option>`).join("");
    const bucket = this.target === "all" ? null : this.target;
    const groupRows = dims.groups.map(g => {
      // The values this variant has (for this level), in the group's own order.
      const have = g.states.filter(v => dims.info.some(i => (i.extra === extra) && (!bucket || i.state.buckets?.[bucket])
        && same(i.found.get(g.id), v)));
      const chosen = baseInfo?.found.get(g.id) ?? g.active ?? have[0];
      const opts = have.map(v => `<option value="${esc(v)}" ${same(v, chosen) ? "selected" : ""}>${esc(v)}</option>`).join("");
      return `<div class="form-group"><label>${esc(g.name)}</label>
        <select name="pick-group" data-group-id="${g.id}" ${have.length ? "" : "disabled"}>${opts || `<option value="">—</option>`}</select></div>`;
    }).join("");
    return `
      <fieldset class="ss-picker">
        <legend>${esc(t("Picker.Title"))}</legend>
        <div class="form-group"><label>${esc(label)} <a data-action="renameVariant" data-tooltip="${esc(t("Picker.RenameVariant"))}"><i class="fa-solid fa-pen"></i></a></label>
          <select name="pick-extra">${variantOpts}</select></div>
        ${groupRows}
        <p class="hint">${esc(t("Picker.Showing", { name: base?.name ?? "—" }))}</p>
      </fieldset>`;
  }

  /** A picker changed: apply the state that best matches the picked variant and values. */
  async #onPick(content) {
    const dims = sceneDimensions(this.scene);
    const choice = { extra: content.querySelector("[name=pick-extra]").value, values: {} };
    for ( const s of content.querySelectorAll("[name=pick-group]") ) choice.values[s.dataset.groupId] = s.value;
    const bucket = this.target === "all" ? null : this.target;
    const state = resolveChoice(dims, choice, bucket);
    if ( !state ) return ui.notifications.warn(t("Picker.None"));
    for ( const s of content.querySelectorAll(".ss-picker select") ) s.disabled = true;
    await applyState(this.scene, state.id, this.targetBuckets);
    this.render();
  }

  /** Rename the variant picker for this scene ("Repair state" on Trollskull Manor). */
  static async #onRenameVariant() {
    const current = this.scene.getFlag(MODULE_ID, "variantLabel") || t("Picker.Variant");
    const data = await DialogV2.input({
      window: { title: t("Picker.RenameVariant") },
      content: `<div class="form-group"><label>${esc(t("StateName"))}</label><input type="text" name="name" value="${esc(current)}" autofocus></div>`,
      ok: { label: t("Save") }
    });
    if ( data?.name?.trim() ) await this.scene.setFlag(MODULE_ID, "variantLabel", data.name.trim());
    this.render();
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
    // Name builder: the variant (free text, with the scene's variants offered) and one drop-down per campaign group.
    // The name is put together from them ("Repaired" + "Winter" + "Night" = "Repaired Winter Night") and can still
    // be typed over.
    const dims = sceneDimensions(scene);
    const groups = getGroups().filter(g => g.states.length);
    const variantLabel = scene.getFlag(MODULE_ID, "variantLabel") || t("Picker.Variant");
    const builder = groups.length ? `
        <fieldset class="ss-builder"><legend>${esc(t("Picker.Build"))}</legend>
          <div class="form-group"><label>${esc(variantLabel)}</label>
            <input type="text" name="b-extra" list="ss-variants" placeholder="${esc(t("Picker.Normal"))}">
            <datalist id="ss-variants">${dims.variants.filter(v => v.label).map(v => `<option value="${esc(v.label)}">`).join("")}</datalist></div>
          ${groups.map(g => `<div class="form-group"><label>${esc(g.name)}</label>
            <select name="b-group">${[`<option value="">${esc(t("Campaign.Off"))}</option>`]
              .concat(g.states.map(v => `<option value="${esc(v)}" ${same(v, g.active) ? "selected" : ""}>${esc(v)}</option>`)).join("")}</select></div>`).join("")}
        </fieldset>` : "";
    const data = await DialogV2.input({
      window: { title: t("SaveNew"), icon: "fa-solid fa-floppy-disk" },
      render: (event, dialog) => {
        const form = dialog.element.querySelector("form") ?? dialog.element;
        const name = form.querySelector("[name=name]");
        const build = () => {
          const words = [form.querySelector("[name=b-extra]")?.value.trim()]
            .concat([...form.querySelectorAll("[name=b-group]")].map(s => s.value));
          name.value = words.filter(Boolean).join(" ");
        };
        for ( const el of form.querySelectorAll("[name=b-extra], [name=b-group]") ) el.addEventListener("input", build);
        if ( groups.length ) build();
      },
      content: `${builder}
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

  /** Add a campaign group, or edit one (its name and the state names in it). */
  static async #onEditGroup(event, target) {
    const id = target.closest("[data-group-id]")?.dataset.groupId;
    const group = id ? getGroups().find(g => g.id === id) : null;
    // Follow a calendar's season: off, or one of the calendars this world has. A new group starts on Calendaria
    // when it's active, since that's the usual reason to make a Season group.
    const sources = calendarSources();
    const follow = group ? (group.follow ?? "") : (sources.calendaria ? "calendaria" : "");
    const followOpts = [`<option value="">${esc(t("Campaign.FollowOff"))}</option>`]
      .concat(Object.entries(sources).map(([k, label]) => `<option value="${k}" ${follow === k ? "selected" : ""}>${esc(label)}</option>`))
      .join("");
    const data = await DialogV2.input({
      window: { title: t(group ? "Campaign.Edit" : "Campaign.Add"), icon: "fa-solid fa-globe" },
      content: `
        <div class="form-group"><label>${esc(t("Campaign.GroupName"))}</label>
          <input type="text" name="name" value="${esc(group?.name ?? "")}" placeholder="${esc(t("Campaign.GroupNamePlaceholder"))}" autofocus></div>
        <div class="form-group"><label>${esc(t("Campaign.States"))}</label>
          <input type="text" name="states" value="${esc(group?.states.join(", ") ?? "")}" placeholder="${esc(t("Campaign.StatesPlaceholder"))}"></div>
        <p class="hint">${esc(t("Campaign.StatesHint"))}</p>
        <div class="form-group"><label>${esc(t("Campaign.Follow"))}</label><select name="follow">${followOpts}</select></div>
        <p class="hint">${esc(t("Campaign.FollowHint"))}</p>`,
      ok: { label: t("Save"), icon: "fa-solid fa-floppy-disk" }
    });
    if ( !data || !data.states?.trim() ) return;
    await saveGroup({ id, name: data.name, states: data.states, follow: data.follow ?? "" });
    this.render();
  }

  static async #onDeleteGroup(event, target) {
    const id = target.closest("[data-group-id]")?.dataset.groupId;
    const group = getGroups().find(g => g.id === id);
    if ( !group ) return;
    const ok = await DialogV2.confirm({
      window: { title: t("Campaign.Delete") },
      content: `<p>${esc(t("Campaign.DeleteConfirm", { name: group.name }))}</p>`
    });
    if ( !ok ) return;
    await deleteGroup(id);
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

