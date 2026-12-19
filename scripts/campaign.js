/**
 * Scene States — campaign-wide states ("it's Winter now, everywhere").
 *
 * The GM makes a campaign group, such as "Season" with the states Spring, Summer, Autumn, Winter, and picks which
 * one is on. Every scene that has a state with that name then shows it: the scene on screen switches straight away,
 * and any other scene switches the next time a GM opens it (or activates it for the players).
 *
 * States are matched by NAME, so a scene's "Winter" state is picked up as long as it is called Winter (any case).
 *
 * A level only follows the group while it is showing one of the group's states (or no state at all). So if a level
 * was switched to "After the fireball", changing the season leaves it alone until the GM switches it back to a
 * season by hand. Levels without a state of that name are left alone too.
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
function same(a, b) {
  return String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
}

/**
 * What applying the campaign to a scene would switch: [{ stateId, buckets }].
 * For each level (and the shared "_scene" part), the first group that wants to change it wins.
 */
export function campaignPlan(scene) {
  const states = getStates(scene);
  if ( !states.length ) return [];
  const current = getCurrent(scene);
  const byId = new Map(states.map(s => [s.id, s]));
  const claimed = new Set();
  const plan = new Map();     // stateId -> buckets
  for ( const group of getGroups() ) {
    if ( !group.active ) continue;
    const target = states.find(s => same(s.name, group.active));
    if ( !target ) continue;
    for ( const bucket of getBuckets(scene) ) {
      if ( claimed.has(bucket) || !target.buckets?.[bucket] ) continue;
      const showing = byId.get(current[bucket]);
      // Only levels showing one of this group's states (or nothing) follow the group.
      if ( showing && !group.states.some(s => same(s, showing.name)) ) continue;
      claimed.add(bucket);
      if ( showing?.id === target.id ) continue;     // Already showing it.
      if ( !plan.has(target.id) ) plan.set(target.id, []);
      plan.get(target.id).push(bucket);
    }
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
  if ( game.modules.get("calendaria")?.active ) out.calendaria = "Calendaria";
  if ( game.time?.calendar?.seasons?.values?.length ) out.core = t("Campaign.CoreCalendar");
  return out;
}

/**
 * The current season of a calendar: { name, type } (type is spring/summer/autumn/winter when the calendar says),
 * or null if there's no season.
 */
export function calendarSeason(source) {
  try {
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

/** Hook: canvasReady. A GM opened a scene: bring it in line with the campaign (if the setting is on). */
export function onCanvasReady(cnv) {
  if ( !game.user.isGM || !setting("campaignOnOpen") ) return;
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
