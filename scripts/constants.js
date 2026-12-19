/**
 * Scene States — shared names and small helpers used by every other file.
 */

export const MODULE_ID = "scene-states";

/**
 * The parts of a scene a state can remember. The GM ticks which ones when saving a state, so a "Winter" state can be
 * just images and tiles, while "After the fireball" also covers walls and lights.
 */
export const PARTS = ["images", "tiles", "lights", "walls", "darkness"];

/** Which embedded document each placeable part is, and the scene collection that holds it. */
export const PLACEABLES = {
  tiles: { documentName: "Tile", collection: "tiles" },
  lights: { documentName: "AmbientLight", collection: "lights" },
  walls: { documentName: "Wall", collection: "walls" }
};

/**
 * The bucket key for things that aren't tied to exactly one level: placeables on every level (empty "levels") or on
 * several levels, plus the scene's own darkness. They change only when a state is applied to the whole scene.
 */
export const SCENE_BUCKET = "_scene";

/** Translate a key from lang/en.json, filling {placeholders} when data is given. */
export function t(key, data) {
  const full = key.startsWith("SCENESTATES.") ? key : `SCENESTATES.${key}`;
  return data ? game.i18n.format(full, data) : game.i18n.localize(full);
}

/** Read one of this module's world settings. */
export function setting(key) {
  return game.settings.get(MODULE_ID, key);
}

/** Escape text before putting it into HTML (state and level names are typed by the GM). */
export function esc(text) {
  return foundry.utils.escapeHTML(String(text ?? ""));
}

/**
 * Foundry 14 update operators. `DEL()` removes a key in an update; `REPLACE(value)` sets it to exactly that value
 * instead of merging into what was there (so documents removed from a saved state don't linger). These replace the
 * old "-=key" / "==key" forms, which v14 still reads but warns about.
 */
export const DEL = () => new foundry.data.operators.ForcedDeletion();
export const REPLACE = value => foundry.data.operators.ForcedReplacement.create(value);
