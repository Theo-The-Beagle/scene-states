/**
 * Scene States — entry point. Registers the settings, the buttons that open the windows, and the hooks.
 *
 * Where to find things:
 *   constants.js  — module id, the list of parts, small helpers
 *   states.js     — saving and applying states (images, tiles, lights, walls, darkness)
 *   darkness.js   — a level's own darkness (a hidden Region with Foundry's "Adjust darkness level" behaviour)
 *   seethrough.js — painting see-through areas and baking the transparent copy of a level image
 *   campaign.js   — campaign-wide states ("Season: Winter" switches every scene that has a Winter state)
 *   app.js        — the Scene States window
 */

import { MODULE_ID, t } from "./constants.js";
import { SceneStatesApp, refreshApp } from "./app.js";
import { SeeThroughPainter } from "./seethrough.js";
import { getLevelDarkness, onRegionChanged, setLevelDarkness } from "./darkness.js";
import { applyState, getStates, importStates, saveState } from "./states.js";
import { applyCampaign, campaignPlan, getGroups, onCanvasReady, onSceneActivated, setActive, syncCalendar } from "./campaign.js";

/* -------------------------------------------- */
/*  Settings                                    */
/* -------------------------------------------- */

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "keepEdits", {
    name: "SCENESTATES.Settings.KeepEdits.Name",
    hint: "SCENESTATES.Settings.KeepEdits.Hint",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(MODULE_ID, "bakeFolder", {
    name: "SCENESTATES.Settings.BakeFolder.Name",
    hint: "SCENESTATES.Settings.BakeFolder.Hint",
    scope: "world", config: true, type: String, default: ""
  });
  game.settings.register(MODULE_ID, "bakeQuality", {
    name: "SCENESTATES.Settings.BakeQuality.Name",
    hint: "SCENESTATES.Settings.BakeQuality.Hint",
    scope: "world", config: true, type: Number, default: 0.9,
    range: { min: 0.5, max: 1, step: 0.05 }
  });
  game.settings.register(MODULE_ID, "showButton", {
    name: "SCENESTATES.Settings.ShowButton.Name",
    hint: "SCENESTATES.Settings.ShowButton.Hint",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: () => ui.controls?.render({ reset: true })
  });
  game.settings.register(MODULE_ID, "campaignOnOpen", {
    name: "SCENESTATES.Settings.CampaignOnOpen.Name",
    hint: "SCENESTATES.Settings.CampaignOnOpen.Hint",
    scope: "world", config: true, type: Boolean, default: true
  });
  // The campaign groups themselves (edited in the Scene States window, not in Configure Settings).
  game.settings.register(MODULE_ID, "campaign", {
    scope: "world", config: false, type: Object, default: { groups: [] },
    onChange: () => SceneStatesApp.instance?.render()
  });

  // A small API for macros: game.modules.get("scene-states").api.apply("Winter")
  game.modules.get(MODULE_ID).api = {
    open: scene => SceneStatesApp.open(scene),
    paint: () => SeeThroughPainter.open(),
    states: (scene=canvas.scene) => getStates(scene),
    /**
     * A level's own darkness: 0 (bright) to 1 (dark), or null when the level uses the scene's darkness.
     * Used by NPC Autopilot's "Whole map" light button to set the viewed level instead of the whole scene.
     */
    getLevelDarkness: (scene, levelId) => getLevelDarkness(scene, levelId),
    /** Set a level's own darkness (0-1), or null to go back to the scene's darkness. GM only. Returns a Promise. */
    setLevelDarkness: (scene, levelId, value) => setLevelDarkness(scene, levelId, value),
    save: (name, options={}) => saveState(options.scene ?? canvas.scene, { name, ...options }),
    /** Apply a state by name or id, to the whole scene or to some levels (level names or ids). */
    apply: (nameOrId, { scene=canvas.scene, levels=null }={}) => {
      const state = getStates(scene).find(s => (s.id === nameOrId) || (s.name.toLowerCase() === String(nameOrId).toLowerCase()));
      if ( !state ) return ui.notifications.warn(t("State.NotFound", { name: nameOrId }));
      const ids = levels?.map(l => scene.levels.get(l)?.id ?? scene.levels.getName(l)?.id).filter(Boolean) ?? null;
      return applyState(scene, state.id, ids);
    },
    /** Add or replace states from data (see importStates in states.js). Used to build scenes from map packs. */
    importStates: (scene, list) => importStates(scene, list),
    /** What switching the scene to the campaign would change: [{ stateId, buckets }]. */
    campaignPlan: (scene=canvas.scene) => campaignPlan(scene),
    /** Switch a scene to the campaign's states now. */
    applyCampaign: (scene=canvas.scene) => applyCampaign(scene),
    /** Campaign groups: [{ id, name, states: [...], active }]. */
    campaign: () => getGroups(),
    /** Set a campaign group's state by name, e.g. setCampaign("Season", "Winter"); null turns the group off. */
    setCampaign: (group, stateName) => setActive(group, stateName)
  };
});

/* -------------------------------------------- */
/*  Buttons                                     */
/* -------------------------------------------- */

/**
 * Hook: getSceneControlButtons. Adds two buttons to the Tiles controls (GM only): Scene States and Paint see-through.
 * In Foundry 14 `controls` is keyed by control name, and each control's `tools` by tool name.
 */
Hooks.on("getSceneControlButtons", controls => {
  if ( !game.user.isGM || !game.settings.get(MODULE_ID, "showButton") ) return;
  const tiles = controls.tiles;
  if ( !tiles ) return;
  const order = Object.keys(tiles.tools).length;
  tiles.tools.sceneStates = { name: "sceneStates", order, title: "SCENESTATES.Title", icon: "fa-solid fa-layer-group",
    button: true, visible: true, onChange: () => SceneStatesApp.open() };
  tiles.tools.seeThrough = { name: "seeThrough", order: order + 1, title: "SCENESTATES.SeeThrough.Title",
    icon: "fa-solid fa-eye-low-vision", button: true, visible: true, onChange: () => SeeThroughPainter.open() };
});

/** Hook: getSceneContextOptions. "Scene States" in the right-click menu of a scene in the Scenes sidebar. */
Hooks.on("getSceneContextOptions", (app, options) => {
  options.push({
    label: "SCENESTATES.Title",
    icon: "fa-solid fa-layer-group",
    visible: () => game.user.isGM,
    onClick: (event, li) => SceneStatesApp.open(game.scenes.get(li.dataset.entryId))
  });
});

/* -------------------------------------------- */
/*  Keeping things up to date                   */
/* -------------------------------------------- */

Hooks.on("canvasReady", onCanvasReady);
Hooks.on("updateScene", onSceneActivated);
// Campaign groups that follow a calendar: check the season when the game loads and whenever time moves on.
Hooks.once("ready", syncCalendar);
Hooks.on("calendaria.ready", syncCalendar);
Hooks.on("calendaria.seasonChange", syncCalendar);
Hooks.on("calendaria.calendarSwitched", syncCalendar);
Hooks.on("calendaria.sunrise", syncCalendar);
Hooks.on("calendaria.sunset", syncCalendar);
Hooks.on("updateWorldTime", () => {
  if ( getGroups().some(g => g.follow) ) syncCalendar();
});

for ( const name of ["Region", "RegionBehavior"] ) {
  for ( const action of ["create", "update", "delete"] ) Hooks.on(`${action}${name}`, onRegionChanged);
}
for ( const hook of ["updateScene", "createLevel", "updateLevel", "deleteLevel", "createRegion", "updateRegion", "deleteRegion"] ) {
  Hooks.on(hook, refreshApp);
}
