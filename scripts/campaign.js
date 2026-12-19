/**
 * Scene States — campaign-wide states ("it's Winter now, everywhere").
 *
 * The GM makes a campaign group, such as "Season" with the states Spring, Summer, Autumn, Winter, and picks which
 * one is on. Every scene that has a state with that name then shows it: the scene on screen switches straight away,
 * and any other scene switches the next time a GM opens it (or activates it for the players).
 *
 * States are matched by NAME, so a scene's "Winter" state is picked up as long as it is called Winter (any case).
 *
 * Several groups combine: with Season = Winter and Time of day = Night, a level picks the state whose name holds the
 * most of the picked values, such as "Winter Night" (or just "Winter" on a map with no night version). A state with a
 * value that isn't picked counts against it, so it's only used when nothing closer exists ("Repaired Winter Day" at
 * night, when there's no "Repaired Winter Night").
 *
 * Words in a state's name that aren't group values are its "story" part, and they're kept: a level showing
 * "Repaired Winter Day" moves to "Repaired Spring Day", never to plain "Spring Day". A level showing a state with no
 * group values at all, such as "After the fireball", is left alone until the GM switches it back by hand.
 *
 * A group can also follow a calendar's season (option "follow"): "calendaria" (the Calendaria module) or "core"
 * (Foundry's own calendar). When the calendar's season changes, the active GM switches the group to the state with
 * the same name as the season, or the same season type (spring, summer, autumn/fall, winter), so a Harptos "Winter"
 * or a custom-named season tagged as winter both pick the group's "Winter" state.
 *
 * Where it's kept: the world setting "campaign" =
 *   { groups: [{ id, name, states: ["Spring", ...], active: "Winter", follow: "" | "calendaria" | "core" }] }
 */

import { MODULE_ID, setting, t } from "./constants.js";
import { applyState, getBuckets, getCurrent, getStates } from "./states.js";

/** The campaign groups. */
export function getGroups() {
  return foundry.utils.deepClone(game.settings.get(MODULE_ID, "campaign")?.groups ?? []);
}

/** Save the campaign groups. */
async function saveGroups(groups) {
  await game.settings.set(MODULE_ID, "campaign", { groups });
}

/** Add a group, or change one (by id). `states` may be an array or a comma-separated string. */
export async function saveGroup({ id, name, states, follow="" }) {
  const groups = getGroups();
  const list = (Array.isArray(states) ? states : String(states ?? "").split(","))
    .map(s => s.trim()).filter(Boolean);
  const existing = groups.find(g => g.id === id);
  if ( existing ) {
    existing.name = name?.trim() || existing.name;
    existing.states = list;
    existing.follow = follow;
    if ( existing.active && !list.some(s => same(s, existing.active)) ) existing.active = null;
  }
  else groups.push({ id: foundry.utils.randomID(), name: name?.trim() || t("Campaign.Unnamed"), states: list, active: null, follow });
  await saveGroups(groups);
  if ( follow ) await syncCalendar();
}

/** Delete a group (scenes stay as they are). */
export async function deleteGroup(id) {
  await saveGroups(getGroups().filter(g => g.id !== id));
}

/**
 * Pick which state of a group is on (null = none), then switch the scene on screen and the active scene now.
 * Other scenes switch when they're next opened.
 */
export async function setActive(groupIdOrName, stateName) {
  const groups = getGroups();
  const group = groups.find(g => (g.id === groupIdOrName) || same(g.name, groupIdOrName));
  if ( !group ) return ui.notifications.warn(t("Campaign.NoGroup", { name: groupIdOrName }));
  const name = stateName ? group.states.find(s => same(s, stateName)) : null;
  if ( stateName && !name ) return ui.notifications.warn(t("Campaign.NoState", { group: group.name, name: stateName }));
  group.active = name;
  await saveGroups(groups);
  if ( !name ) return;
  const scenes = new Set([canvas.scene, game.scenes.active].filter(Boolean));
  for ( const scene of scenes ) await applyCampaign(scene);
}

/** Two state names match if they're the same apart from case and spaces at the ends. */
export function same(a, b) {
  return String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
}

/** A name as lower-case words: "Repaired Winter-Day" -> ["repaired", "winter", "day"]. */
function words(text) {
  return String(text ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/**
 * Split a state's name into the group values it holds and the rest:
 * "Repaired Winter Day" -> { found: Map(Season -> "Winter", Time -> "Day"), extra: "repaired" }.
 * A value may be several words ("After dark"); longer values are looked for first.
 */
export function analyse(name, groups) {
  let rest = words(name);
  const found = new Map();
  const values = groups.flatMap(g => g.states.map(v => ({ g, v, w: words(v) })))
    .filter(x => x.w.length).sort((a, b) => b.w.length - a.w.length);
  for ( const { g, v, w } of values ) {
    if ( found.has(g.id) ) continue;
    for ( let i = 0; i + w.length <= rest.length; i++ ) {
      if ( w.every((word, j) => rest[i + j] === word) ) {
        found.set(g.id, v);
        rest = rest.slice(0, i).concat(rest.slice(i + w.length));
        break;
      }
    }
  }
  return { found, extra: rest.join(" ") };
}

/* -------------------------------------------- */
/*  Picking a state by its parts                */
/* -------------------------------------------- */

/**
 * A scene's states split into their parts, for the window's pickers: the campaign groups its state names use
 * (Season, Time of day) and its variants (the other words: "Repaired", "Disrepair Empty", "Fireball"; "" = none).
 * @returns {{groups: object[], info: {state, found: Map, extra: string}[], variants: {extra: string, label: string}[]}}
 */
export function sceneDimensions(scene) {
  const all = getGroups().filter(g => g.states.length);
  const info = getStates(scene).map(state => ({ state, ...analyse(state.name, all) }));
  const groups = all.filter(g => info.some(i => i.found.has(g.id)));
  const variants = [];
  for ( const i of info ) {
    if ( variants.some(v => v.extra === i.extra) ) continue;
    variants.push({ extra: i.extra, label: i.extra.replace(/\b\p{L}/gu, c => c.toUpperCase()) });
  }
  variants.sort((a, b) => (a.extra === "" ? -1 : b.extra === "" ? 1 : a.label.localeCompare(b.label)));
  return { groups, info, variants };
}

/**
 * The state that best matches a choice of variant and group values (for one bucket, if given): same variant, then
 * +2 for each chosen value its name holds and -1 for each other value (so "Fireball Winter" is picked for Fireball +
 * Winter + Night when there's no night version).
 * @param {object} dims         From sceneDimensions.
 * @param {{extra: string, values: Object<string, string>}} choice
 * @param {string} [bucket]
 */
export function resolveChoice(dims, choice, bucket) {
  let best = null;
  let bestScore = -Infinity;
  for ( const i of dims.info ) {
    if ( i.extra !== choice.extra ) continue;
    if ( bucket && !i.state.buckets?.[bucket] ) continue;
    let score = 0;
    for ( const g of dims.groups ) {
      const value = i.found.get(g.id);
      if ( value !== undefined ) score += same(value, choice.values[g.id]) ? 2 : -1;
    }
    if ( score > bestScore ) {
      best = i.state;
      bestScore = score;
    }
  }
  return best;
}

/**
 * What applying the campaign to a scene would switch: [{ stateId, buckets }].
 * Each level (and the shared "_scene" part) is worked out on its own, from the state it shows now.
 */
export function campaignPlan(scene) {
  const states = getStates(scene);
  const groups = getGroups().filter(g => g.states.length);
  if ( !states.length || !groups.some(g => g.active) ) return [];
  const current = getCurrent(scene);
  const byId = new Map(states.map(s => [s.id, s]));
  const info = new Map(states.map(s => [s.id, analyse(s.name, groups)]));
  const plan = new Map();     // stateId -> buckets
  for ( const bucket of getBuckets(scene) ) {
    const showing = byId.get(current[bucket]);
    const now = showing ? info.get(showing.id) : { found: new Map(), extra: "" };
    if ( showing && !now.found.size ) continue;     // A story state such as "After the fireball": leave it.
    // Score: +2 for each picked value the name holds, -1 for each value of a group that is set to something else.
    const scoreOf = it => {
      let score = 0;
      for ( const group of groups ) {
        const value = it.found.get(group.id);
        if ( value === undefined ) continue;
        if ( group.active ) score += same(value, group.active) ? 2 : -1;
        else if ( now.found.has(group.id) && !same(value, now.found.get(group.id)) ) return null;   // Group not set: keep its value.
      }
      return score;
    };
    let best = null;
    let bestScore = 0;
    for ( const state of states ) {
      if ( !state.buckets?.[bucket] ) continue;
      const it = info.get(state.id);
      if ( it.extra !== now.extra || !it.found.size ) continue;     // Keep the story part ("Repaired", "Fireball").
      const score = scoreOf(it);
      if ( (score !== null) && (score > bestScore) ) {
        best = state;
        bestScore = score;
      }
    }
    if ( !best || (best.id === showing?.id) ) continue;
    if ( showing && (scoreOf(now) ?? -Infinity) >= bestScore ) continue;     // Already as close as it gets.
    if ( !plan.has(best.id) ) plan.set(best.id, []);
    plan.get(best.id).push(bucket);
  }
  return [...plan].map(([stateId, buckets]) => ({ stateId, buckets }));
}

/** Switch a scene to the campaign's states, where it isn't already. GM only. */
export async function applyCampaign(scene) {
  if ( !game.user.isGM || !scene ) return;
  const plan = campaignPlan(scene);
  for ( const { stateId, buckets } of plan ) await applyState(scene, stateId, buckets);
  if ( plan.length ) {
    const names = plan.map(p => getStates(scene).find(s => s.id === p.stateId)?.name).filter(Boolean);
    ui.notifications.info(t("Campaign.Applied", { scene: scene.name, states: names.join(", ") }));
  }
}

/* -------------------------------------------- */
/*  Following a calendar's season               */
/* -------------------------------------------- */

/** Which calendars can be followed now: { calendaria: "Calendaria", core: "Foundry calendar" }. */
export function calendarSources() {
  const out = {};
  if ( game.modules.get("calendaria")?.active ) {
    out.calendaria = t("Campaign.CalendariaSeason");
    out["calendaria-time"] = t("Campaign.CalendariaTime");
  }
  if ( game.time?.calendar?.seasons?.values?.length ) out.core = t("Campaign.CoreCalendar");
  return out;
}

/**
 * The current season of a calendar: { name, type } (type is spring/summer/autumn/winter when the calendar says),
 * or null if there's no season.
 */
export function calendarSeason(source) {
  try {
    if ( source === "calendaria-time" ) {
      // Day or night by Calendaria's sunrise and sunset (CALENDARIA.api.isDaytime(), checked against 1.4.13).
      const day = globalThis.CALENDARIA?.api?.isDaytime?.();
      if ( day === undefined ) return null;
      return day ? { name: "Day", type: "day" } : { name: "Night", type: "night" };
    }
    if ( source === "calendaria" ) {
      // Calendaria's API (checked against 1.4.13): CALENDARIA.api.getCurrentSeason() -> { name, seasonalType, ... }
      const season = globalThis.CALENDARIA?.api?.getCurrentSeason?.();
      if ( !season ) return null;
      return { name: game.i18n.localize(season.name ?? ""), type: season.seasonalType ?? null };
    }
    if ( source === "core" ) {
      const season = game.time.calendar?.seasons?.values?.[game.time.components?.season];
      if ( !season ) return null;
      return { name: game.i18n.localize(season.name ?? ""), type: null };
    }
  } catch(err) {
    console.warn(`${MODULE_ID} | Could not read the calendar season`, err);
  }
  return null;
}

/** The group's state name for a season: same name first, then same season type (autumn also matches "Fall"). */
function stateForSeason(group, season) {
  if ( !season ) return null;
  const byName = group.states.find(s => same(s, season.name));
  if ( byName ) return byName;
  if ( !season.type ) return null;
  const words = season.type === "autumn" ? ["autumn", "fall"] : [season.type];
  return group.states.find(s => words.some(w => same(s, w))) ?? null;
}

let syncing = false;

/**
 * Hooks: calendaria.seasonChange, updateWorldTime, ready. The active GM moves every group that follows a calendar
 * to that calendar's current season (which switches the scene on screen and the active scene straight away).
 */
export async function syncCalendar() {
  if ( syncing || (game.users.activeGM !== game.user) ) return;
  syncing = true;
  try {
    for ( const group of getGroups() ) {
      if ( !group.follow ) continue;
      const name = stateForSeason(group, calendarSeason(group.follow));
      if ( name && !same(name, group.active) ) await setActive(group.id, name);
    }
  } finally {
    syncing = false;
  }
}

/* -------------------------------------------- */
/*  When scenes are opened                      */
/* -------------------------------------------- */

let lastScene = null;

/**
 * Hook: canvasReady. A GM opened a scene: bring it in line with the campaign (if the setting is on).
 * Viewing another level of the same scene also redraws the canvas; that isn't "opening" it, so a state the GM
 * picked by hand stays put.
 */
export function onCanvasReady(cnv) {
  const id = cnv.scene?.id ?? null;
  const opened = id !== lastScene;
  lastScene = id;
  if ( !opened || !game.user.isGM || !setting("campaignOnOpen") ) return;
  applyCampaign(cnv.scene);
}

/**
 * Hook: updateScene. A scene was activated for the players: the active GM brings it in line with the campaign, even
 * if they aren't looking at it themselves.
 */
export function onSceneActivated(scene, changes) {
  if ( !changes.active || (game.users.activeGM !== game.user) || !setting("campaignOnOpen") ) return;
  if ( scene === canvas.scene ) return;     // canvasReady handles the scene on screen.
  applyCampaign(scene);
}
