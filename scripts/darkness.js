/**
 * Scene States — darkness for one level.
 *
 * Foundry 14 keeps darkness for the whole scene (scene.environment.darknessLevel). To give each level its own
 * darkness we use Foundry's own tool for local darkness: a Region with the "Adjust darkness level" behaviour set to
 * Override. One such region per level, covering the whole map, limited to that level (region.levels = [levelId]),
 * spanning every elevation, hidden from players (it only shows on the GM's Regions layer).
 *
 * Working with other darkness regions (NPC Autopilot's light zones, or ones the GM paints): where two override
 * regions overlap, Foundry uses the brightest one (it sorts them by darkness every time it redraws). So a dark zone
 * inside a bright level would never go dark. To avoid that, the level region has a hole cut wherever another override
 * darkness region on that level sits, and inside the hole only that other region counts. The holes are rebuilt
 * whenever a Region is created, changed or deleted.
 *
 * Foundry 14 pieces used (checked against 14.370): Region {shapes (each may be a hole), elevation {bottom, top},
 * levels, visibility, behaviors}; RegionBehavior type "adjustDarknessLevel" {mode: 0 = override, modifier 0..1};
 * Region#includedInLevel(levelId).
 */

import { MODULE_ID } from "./constants.js";

/** Shape types that can be copied as holes (token-attached shapes and the like can't). */
const COPYABLE_SHAPES = new Set(["rectangle", "ellipse", "circle", "polygon"]);

/** The region that holds a level's darkness, if there is one. */
export function levelDarknessRegion(scene, levelId) {
  return scene.regions.find(r => r.getFlag(MODULE_ID, "levelDarkness") === levelId) ?? null;
}

/** A level's own darkness (0 bright to 1 dark), or null when the level just uses the scene's darkness. */
export function getLevelDarkness(scene, levelId) {
  const region = levelDarknessRegion(scene, levelId);
  const behavior = region?.behaviors.find(b => b.type === "adjustDarknessLevel");
  return behavior ? Number(behavior.system.modifier) : null;
}

/** Is this region another override darkness region (not one of ours)? */
function isOtherOverride(region) {
  if ( region.getFlag(MODULE_ID, "levelDarkness") ) return false;
  return region.behaviors.some(b => (b.type === "adjustDarknessLevel") && !b.disabled && (b.system.mode === 0));
}

/**
 * The shapes for a level's darkness region: the whole map, minus a hole for every other override darkness region
 * that is on this level.
 */
function buildShapes(scene, levelId) {
  const r = scene.dimensions.rect;
  const shapes = [{ type: "rectangle", x: r.x, y: r.y, width: r.width, height: r.height, hole: false }];
  for ( const region of scene.regions ) {
    if ( !isOtherOverride(region) || !region.includedInLevel(levelId) ) continue;
    for ( const shape of region.shapes ) {
      if ( shape.hole || !COPYABLE_SHAPES.has(shape.type) ) continue;
      const data = shape.toObject();
      data.hole = true;
      shapes.push(data);
    }
  }
  return shapes;
}

/**
 * Set a level's darkness. null removes the level's own darkness, so it uses the scene's again.
 * @param {Scene} scene
 * @param {string} levelId
 * @param {number|null} value   0 (bright) to 1 (dark)
 */
export async function setLevelDarkness(scene, levelId, value) {
  const existing = levelDarknessRegion(scene, levelId);
  if ( (value === null) || (value === undefined) || Number.isNaN(Number(value)) ) {
    if ( existing ) await existing.delete();
    return;
  }
  const modifier = Math.clamp(Number(value), 0, 1);
  if ( existing ) {
    const behavior = existing.behaviors.find(b => b.type === "adjustDarknessLevel");
    if ( behavior ) await behavior.update({ "system.mode": 0, "system.modifier": modifier });
    else await existing.createEmbeddedDocuments("RegionBehavior", [darknessBehavior(modifier)]);
    await existing.update({ shapes: buildShapes(scene, levelId) });
    return;
  }
  const level = scene.levels.get(levelId);
  await scene.createEmbeddedDocuments("Region", [{
    name: `Scene States: ${level?.name ?? levelId} darkness`,
    color: "#3a3a5a",
    shapes: buildShapes(scene, levelId),
    elevation: { bottom: null, top: null },                // Every elevation, so any height on the level matches.
    levels: [levelId],                                       // Only while this level is viewed.
    visibility: CONST.REGION_VISIBILITY.LAYER,              // Only drawn on the GM's Regions layer.
    locked: true,                                            // So it isn't moved by accident.
    behaviors: [darknessBehavior(modifier)],
    flags: { [MODULE_ID]: { levelDarkness: levelId } }
  }]);
}

function darknessBehavior(modifier) {
  return { type: "adjustDarknessLevel", name: "Level darkness", system: { mode: 0, modifier } };
}

/* -------------------------------------------- */
/*  Keeping the holes up to date                */
/* -------------------------------------------- */

const pending = new Map();

/**
 * Hooks: createRegion, updateRegion, deleteRegion, and the same for RegionBehavior. When another region changes,
 * rebuild the holes in our level regions on that scene (only the active GM does it, a moment later, once).
 */
export function onRegionChanged(document) {
  const region = document.documentName === "RegionBehavior" ? document.parent : document;
  const scene = region?.parent;
  if ( !scene || !game.users.activeGM?.isSelf ) return;
  if ( region.getFlag?.(MODULE_ID, "levelDarkness") ) return;    // Our own change: nothing to do.
  if ( !scene.regions.some(r => r.getFlag(MODULE_ID, "levelDarkness")) ) return;
  clearTimeout(pending.get(scene.id));
  pending.set(scene.id, setTimeout(() => refreshHoles(scene), 250));
}

/** Rebuild the holes in every level darkness region on a scene, where they changed. */
export async function refreshHoles(scene) {
  pending.delete(scene.id);
  const updates = [];
  for ( const region of scene.regions ) {
    const levelId = region.getFlag(MODULE_ID, "levelDarkness");
    if ( !levelId ) continue;
    if ( !scene.levels.has(levelId) ) { await region.delete(); continue; }    // Its level was deleted.
    const shapes = buildShapes(scene, levelId);
    const now = region.toObject().shapes;
    if ( JSON.stringify(now) !== JSON.stringify(shapes.map((s, i) => ({ ...now[i], ...s }))) || (now.length !== shapes.length) ) {
      updates.push({ _id: region.id, shapes });
    }
  }
  if ( updates.length ) await scene.updateEmbeddedDocuments("Region", updates);
}
