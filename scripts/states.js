/**
 * Scene States — saving and applying states.
 *
 * Where it's kept: on the Scene, in flags:
 *   flags["scene-states"].states  = { <stateId>: { name, parts: ["images", ...], sort, buckets: { <bucket>: {...} } } }
 *   flags["scene-states"].current = { <bucket>: <stateId> }     (which state each level is showing now)
 *
 * A "bucket" is one level (its level id), or "_scene" for everything shared by the whole scene: placeables that are on
 * every level or on several levels, and the scene's own darkness and global light. Each bucket in a state holds:
 *   images:   { background: {src, color, tint}, foreground: {src, tint} }   (levels only; src is the ORIGINAL image)
 *   darkness: a level's own darkness (0-1, or null = use the scene's); for "_scene": {darknessLevel, globalLight}
 *   tiles / lights / walls: "set:<key>", pointing into a shared pool of document sets:
 *     flags["scene-states"].sets = { <key>: { <documentId>: <the document's data> } }
 *   (Seasons and day/night versions of a map usually have the same walls, so each set is stored once however many
 *   states use it. Older states that hold the documents directly still work.)
 *
 * Applying a state to a bucket, part by part:
 *   - images: set the level's background and foreground (baked through the level's see-through areas, if any).
 *   - darkness: set the level's darkness region (darkness.js), or the scene's darkness for "_scene".
 *   - placeables: a document in the state is updated to match (or re-created with the same id if it was deleted);
 *     a document that some OTHER state knows about but this one doesn't is deleted (that other state still has its
 *     data, so it comes back when that state is applied); a document no state knows about is left alone.
 *
 * "Keep edits to the current state" (setting, on by default): before switching away from a state, its saved copy
 * is refreshed from the scene as it is, so changes the GM made while it was showing aren't lost.
 *
 * Foundry 14 pieces used (checked against 14.370): Scene#levels (Level documents; "defaultLevel0000" on single-level
 * scenes); placeables' `levels` set (empty = every level); Scene#createEmbeddedDocuments(..., {keepId: true});
 * scene.environment {darknessLevel, globalLight.enabled}.
 */

import { MODULE_ID, PARTS, PLACEABLES, SCENE_BUCKET, setting, t, DEL, REPLACE } from "./constants.js";
import { getLevelDarkness, setLevelDarkness } from "./darkness.js";
import { backgroundUpdate, bakeImage, hash, hasMask, originalSrc } from "./seethrough.js";

/* -------------------------------------------- */
/*  Shared document sets                        */
/* -------------------------------------------- */

const REF = "set:";

/** The pool of shared document sets on a scene. */
function getSets(scene) {
  return scene.getFlag(MODULE_ID, "sets") ?? {};
}

/** One part of a bucket as documents ({ <id>: data }), whether it's stored directly or as a shared set. */
export function partDocs(value, sets) {
  if ( (typeof value === "string") && value.startsWith(REF) ) return sets[value.slice(REF.length)] ?? {};
  return value ?? null;
}

/** Swap a bucket's tiles, lights and walls for references into the pool, adding any new set to `sets`. */
function poolBucket(bucket, sets) {
  for ( const part of Object.keys(PLACEABLES) ) {
    const docs = bucket[part];
    if ( !docs || (typeof docs === "string") ) continue;
    const key = hash(JSON.stringify(docs));
    sets[key] ??= docs;
    bucket[part] = REF + key;
  }
  return bucket;
}

/** The pool without the sets no state uses any more. */
function prunedSets(states, sets) {
  const used = new Set();
  for ( const state of Object.values(states) ) {
    for ( const bucket of Object.values(state?.buckets ?? {}) ) {
      for ( const part of Object.keys(PLACEABLES) ) {
        const value = bucket?.[part];
        if ( (typeof value === "string") && value.startsWith(REF) ) used.add(value.slice(REF.length));
      }
    }
  }
  return Object.fromEntries(Object.entries(sets).filter(([key]) => used.has(key)));
}

/* -------------------------------------------- */
/*  Reading                                     */
/* -------------------------------------------- */

/** All saved states on a scene, sorted. */
export function getStates(scene) {
  const states = scene?.getFlag(MODULE_ID, "states") ?? {};
  return Object.entries(states)
    .filter(([, s]) => s)
    .map(([id, s]) => ({ id, ...s }))
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name));
}

/** Which state each bucket shows now: { <bucket>: <stateId> }. */
export function getCurrent(scene) {
  return scene?.getFlag(MODULE_ID, "current") ?? {};
}

/** The scene's buckets: its levels by elevation, then "_scene". */
export function getBuckets(scene) {
  return [...scene.levels.sorted.map(l => l.id), SCENE_BUCKET];
}

/** Which bucket a placeable belongs to: its level, if it's on exactly one; otherwise the scene. */
function bucketOf(doc) {
  const levels = doc.levels;
  return (levels?.size === 1) ? levels.first() : SCENE_BUCKET;
}

/** A document's data as stored in a state (without the bookkeeping Foundry adds). */
function storable(doc) {
  const data = doc.toObject();
  delete data._stats;
  return data;
}

/* -------------------------------------------- */
/*  Saving                                      */
/* -------------------------------------------- */

/**
 * Read one bucket of the scene as it is now.
 * @param {Scene} scene
 * @param {string} bucket       A level id or "_scene".
 * @param {string[]} parts
 */
export function captureBucket(scene, bucket, parts) {
  const out = {};
  const level = bucket === SCENE_BUCKET ? null : scene.levels.get(bucket);
  if ( parts.includes("images") && level ) {
    out.images = {
      background: { src: originalSrc(level), color: level.background.color, tint: level.background.tint },
      foreground: { src: level.foreground.src, tint: level.foreground.tint }
    };
  }
  if ( parts.includes("darkness") ) {
    out.darkness = level ? getLevelDarkness(scene, bucket)
      : { darknessLevel: scene.environment.darknessLevel, globalLight: scene.environment.globalLight.enabled };
  }
  for ( const [part, { collection }] of Object.entries(PLACEABLES) ) {
    if ( !parts.includes(part) ) continue;
    out[part] = {};
    for ( const doc of scene[collection] ) {
      if ( bucketOf(doc) === bucket ) out[part][doc.id] = storable(doc);
    }
  }
  return out;
}

/**
 * Save the scene as it is now as a state.
 * @param {Scene} scene
 * @param {object} options
 * @param {string} options.name
 * @param {string[]} options.parts
 * @param {string} [options.id]          Overwrite this state (keeps its name and order unless given).
 * @param {string[]} [options.buckets]   Only these buckets (default: all). Others keep what the state had.
 */
export async function saveState(scene, { name, parts, id, buckets }={}) {
  const states = scene.getFlag(MODULE_ID, "states") ?? {};
  const existing = id ? states[id] : null;
  id ??= foundry.utils.randomID();
  parts = (parts ?? existing?.parts ?? PARTS).filter(p => PARTS.includes(p));
  const targets = buckets ?? getBuckets(scene);
  const stored = foundry.utils.deepClone(existing?.buckets ?? {});
  const sets = foundry.utils.deepClone(getSets(scene));
  for ( const bucket of targets ) stored[bucket] = poolBucket(captureBucket(scene, bucket, parts), sets);
  const sort = existing?.sort ?? (Math.max(0, ...Object.values(states).filter(Boolean).map(s => s.sort ?? 0)) + 1);
  const current = { ...getCurrent(scene) };
  for ( const bucket of targets ) current[bucket] = id;
  const state = { name: name ?? existing?.name ?? t("State.Unnamed"), parts, sort, buckets: stored };
  // Replace the whole state object, so removed buckets or documents don't linger after a merge.
  await scene.update({
    [`flags.${MODULE_ID}.states.${id}`]: REPLACE(state),
    [`flags.${MODULE_ID}.current`]: REPLACE(current),
    [`flags.${MODULE_ID}.sets`]: REPLACE(prunedSets({ ...states, [id]: state }, sets))
  });
  prebake(scene, stored, targets);     // Not awaited: carries on in the background.
  return id;
}

/**
 * Bake the see-through copy of each saved level image now (for levels with see-through areas), so applying the
 * state later, mid-session, doesn't have to wait for it. Already-baked combinations are skipped by bakeImage.
 */
async function prebake(scene, stored, buckets) {
  for ( const bucket of buckets ) {
    const level = scene.levels.get(bucket);
    const src = stored[bucket]?.images?.background?.src;
    if ( !level || !src || !hasMask(level) ) continue;
    try { await bakeImage(scene, level, src); }
    catch(err) { console.warn(`${MODULE_ID} | Could not pre-bake ${src}`, err); }
  }
}

/** Rename a state. */
export async function renameState(scene, id, name) {
  if ( !name?.trim() ) return;
  await scene.update({ [`flags.${MODULE_ID}.states.${id}.name`]: name.trim() });
}

/** Delete a state (the scene stays as it is). */
export async function deleteState(scene, id) {
  const current = { ...getCurrent(scene) };
  for ( const [bucket, stateId] of Object.entries(current) ) if ( stateId === id ) delete current[bucket];
  const states = { ...(scene.getFlag(MODULE_ID, "states") ?? {}) };
  delete states[id];
  await scene.update({ [`flags.${MODULE_ID}.states.${id}`]: DEL(), [`flags.${MODULE_ID}.current`]: REPLACE(current),
    [`flags.${MODULE_ID}.sets`]: REPLACE(prunedSets(states, getSets(scene))) });
}

/**
 * Add (or replace, by name) several states at once from data rather than from the scene as it is. Used to build
 * scenes from map packs: each state gives, per bucket (level id or "_scene"), the same things a saved state holds:
 *   { images: {background: {src}, foreground: {src}}, darkness, tiles: {<id>: data}, lights: {...}, walls: {...} }
 * Documents need an _id (the same id in every state for the same wall, so switching only changes what differs) and
 * `levels: [<level id>]` to belong to one level.
 * @param {Scene} scene
 * @param {{name: string, parts?: string[], buckets: object}[]} list
 * @returns {Promise<string[]>} The state ids.
 */
export async function importStates(scene, list) {
  const states = foundry.utils.deepClone(scene.getFlag(MODULE_ID, "states") ?? {});
  const sets = foundry.utils.deepClone(getSets(scene));
  let sort = Math.max(0, ...Object.values(states).filter(Boolean).map(s => s.sort ?? 0));
  const ids = [];
  for ( const { name, parts, buckets } of list ) {
    const id = Object.entries(states).find(([, s]) => s?.name === name)?.[0] ?? foundry.utils.randomID();
    const stored = {};
    for ( const [bucket, data] of Object.entries(buckets ?? {}) ) stored[bucket] = poolBucket(foundry.utils.deepClone(data), sets);
    states[id] = { name, parts: (parts ?? PARTS).filter(p => PARTS.includes(p)), sort: states[id]?.sort ?? ++sort, buckets: stored };
    ids.push(id);
  }
  await scene.update({
    [`flags.${MODULE_ID}.states`]: REPLACE(states),
    [`flags.${MODULE_ID}.sets`]: REPLACE(prunedSets(states, sets))
  });
  return ids;
}

/** Move a state up or down the list. */
export async function moveState(scene, id, direction) {
  const list = getStates(scene);
  const i = list.findIndex(s => s.id === id);
  const j = i + direction;
  if ( (i < 0) || (j < 0) || (j >= list.length) ) return;
  [list[i], list[j]] = [list[j], list[i]];
  const update = {};
  list.forEach((s, n) => update[`flags.${MODULE_ID}.states.${s.id}.sort`] = n + 1);
  await scene.update(update);
}

/* -------------------------------------------- */
/*  Applying                                    */
/* -------------------------------------------- */

let busy = false;

/**
 * Apply a state to the whole scene or to some levels.
 * @param {Scene} scene
 * @param {string} id               The state.
 * @param {string[]|null} [only]    Level ids (or "_scene"); null = the whole scene.
 */
export async function applyState(scene, id, only=null) {
  if ( !game.user.isGM ) return;
  if ( busy ) return ui.notifications.warn(t("State.Busy"));
  const states = scene.getFlag(MODULE_ID, "states") ?? {};
  const state = states[id];
  if ( !state ) return;
  busy = true;
  try {
    const buckets = (only ?? getBuckets(scene)).filter(b => (b === SCENE_BUCKET) || scene.levels.has(b));

    // 1. Keep edits made to whatever state is showing now.
    if ( setting("keepEdits") ) await keepEdits(scene, buckets, id);

    // 2. Images and darkness, level by level.
    const levelUpdates = [];
    for ( const bucket of buckets ) {
      const data = state.buckets?.[bucket];
      if ( !data ) continue;
      const level = bucket === SCENE_BUCKET ? null : scene.levels.get(bucket);
      if ( level && state.parts.includes("images") && data.images ) {
        const update = await backgroundUpdate(scene, level, data.images.background?.src);
        if ( data.images.background?.color ) update["background.color"] = data.images.background.color;
        if ( data.images.background?.tint ) update["background.tint"] = data.images.background.tint;
        update["foreground.src"] = data.images.foreground?.src ?? null;
        if ( data.images.foreground?.tint ) update["foreground.tint"] = data.images.foreground.tint;
        levelUpdates.push({ _id: level.id, ...update });
      }
      if ( state.parts.includes("darkness") && ("darkness" in data) ) {
        if ( level ) await setLevelDarkness(scene, bucket, data.darkness);
        else if ( data.darkness ) {
          await scene.update({ "environment.darknessLevel": data.darkness.darknessLevel,
            "environment.globalLight.enabled": !!data.darkness.globalLight });
        }
      }
    }
    if ( levelUpdates.length ) await scene.updateEmbeddedDocuments("Level", levelUpdates);

    // 3. Tiles, lights and walls.
    for ( const [part, { documentName, collection }] of Object.entries(PLACEABLES) ) {
      if ( !state.parts.includes(part) ) continue;
      await syncPlaceables(scene, states, state, part, documentName, collection, buckets);
    }

    // 4. Remember which state each bucket now shows.
    const current = { ...getCurrent(scene) };
    for ( const bucket of buckets ) if ( state.buckets?.[bucket] ) current[bucket] = id;
    await scene.update({ [`flags.${MODULE_ID}.current`]: REPLACE(current) });
    Hooks.callAll(`${MODULE_ID}.applied`, scene, id, buckets);
  } catch(err) {
    // The scene may now be half-switched. Forget which state these levels show, so the next switch doesn't
    // "keep edits" from a half-switched scene into the state that was showing before.
    try {
      const current = { ...getCurrent(scene) };
      for ( const bucket of (only ?? getBuckets(scene)) ) delete current[bucket];
      await scene.update({ [`flags.${MODULE_ID}.current`]: REPLACE(current) });
    } catch { /* Nothing more to do. */ }
    console.error(`${MODULE_ID} | Applying state failed`, err);
    ui.notifications.error(t("State.Failed", { error: err.message }));
  } finally {
    busy = false;
  }
}

/**
 * Before switching, refresh each showing state's saved copy of these buckets from the scene as it is now.
 * Only the parts that state covers, and only if the state being applied is a different one.
 */
async function keepEdits(scene, buckets, nextId) {
  const states = foundry.utils.deepClone(scene.getFlag(MODULE_ID, "states") ?? {});
  const sets = foundry.utils.deepClone(getSets(scene));
  const current = getCurrent(scene);
  const update = {};
  for ( const bucket of buckets ) {
    const showing = current[bucket];
    const state = states[showing];
    if ( !state || (showing === nextId) || !state.buckets?.[bucket] ) continue;
    const data = poolBucket(captureBucket(scene, bucket, state.parts), sets);
    if ( JSON.stringify(data) === JSON.stringify(state.buckets[bucket]) ) continue;    // Nothing changed.
    state.buckets[bucket] = data;
    update[`flags.${MODULE_ID}.states.${showing}.buckets.${bucket}`] = REPLACE(data);
  }
  if ( foundry.utils.isEmpty(update) ) return;
  update[`flags.${MODULE_ID}.sets`] = REPLACE(prunedSets(states, sets));
  await scene.update(update, { render: false });
}

/**
 * Make one kind of placeable in some buckets match a state.
 */
async function syncPlaceables(scene, states, state, part, documentName, collection, buckets) {
  const toUpdate = [];
  const toCreate = [];
  const toDelete = [];
  const sets = getSets(scene);
  for ( const bucket of buckets ) {
    const wanted = partDocs(state.buckets?.[bucket]?.[part], sets);
    if ( !wanted ) continue;     // This state didn't save this bucket: leave it alone.

    // Every document id any state (covering this part) knows in this bucket: those are "managed" by Scene States.
    const managed = new Set();
    for ( const s of Object.values(states) ) {
      if ( !s?.parts?.includes(part) ) continue;
      for ( const docId of Object.keys(partDocs(s.buckets?.[bucket]?.[part], sets) ?? {}) ) managed.add(docId);
    }

    // Documents now in the scene in this bucket.
    const present = new Map();
    for ( const doc of scene[collection] ) if ( bucketOf(doc) === bucket ) present.set(doc.id, doc);

    for ( const [docId, data] of Object.entries(wanted) ) {
      const doc = scene[collection].get(docId);
      if ( doc ) {
        const diff = foundry.utils.diffObject(storable(doc), data);
        delete diff._stats;
        delete diff.ds;      // A door stays open or shut as the players left it: that's play, not the scene's state.
        if ( !foundry.utils.isEmpty(diff) ) toUpdate.push({ ...diff, _id: docId });
      }
      else toCreate.push({ ...foundry.utils.deepClone(data), _id: docId });
    }
    for ( const [docId] of present ) {
      if ( !(docId in wanted) && managed.has(docId) ) toDelete.push(docId);
    }
  }
  // Only the fields that differ are sent. sound: false stops doors clicking open or shut as the state changes (and
  // works round Foundry 14.370 throwing on a door update whose open/closed state didn't really change).
  // Each step re-checks what's on the scene right before it runs: another GM client (or a second switch) may have
  // deleted or created the same documents in the meantime, and Foundry refuses the whole batch over one of them.
  const del = toDelete.filter(id => scene[collection].has(id));
  if ( del.length ) await scene.deleteEmbeddedDocuments(documentName, del);
  const create = toCreate.filter(d => !scene[collection].has(d._id));
  if ( create.length ) await scene.createEmbeddedDocuments(documentName, create, { keepId: true });
  const update = toUpdate.filter(d => scene[collection].has(d._id));
  if ( update.length ) await scene.updateEmbeddedDocuments(documentName, update, { sound: false });
}
