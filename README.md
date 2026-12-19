# Scene States

A Foundry VTT module (v14, tested on 14.370) for GMs who use multi-level scenes:

1. **Scene states.** Save named versions of a scene, like Spring / Summer / Autumn / Winter, or Normal / After the
   fireball, and switch between them in one click. Switch the whole scene, or one level only.
2. **See-through areas.** Paint areas of a level's image to make them transparent, so the level below shows through.
   You don't edit the image outside Foundry, and the original file is never changed.

Works with any game system.

Manifest: `https://github.com/Theo-The-Beagle/scene-states/releases/latest/download/module.json`

## Opening it

- **Tiles** tools (left toolbar): **Scene States** (layers icon) and **Paint see-through** (eye icon). GM only.
- Or right-click a scene in the Scenes sidebar and choose **Scene States**.

## Scene states

1. Set the scene up the way you want it: level images, tiles, lights, walls and doors, darkness.
2. Open **Scene States** and press **Save current as new state**. Name it, and tick what it should remember:
   - **Level images**: each level's background and foreground.
   - **Tiles**, **Lights**, **Walls and doors**: each one's position, image, colour, hidden or shown, door open or locked.
     Things that are in one state and not another are removed and brought back as you switch.
   - **Darkness**: each level's own darkness (see below), and the scene's darkness and global light.
3. Change the scene for the next state (for example, swap the level images for the winter versions, hide the market
   stall tiles), then save that as another state.
4. Click a state's name to switch to it.

**Apply to** at the top picks **Whole scene** or one level. With a level picked, saving and switching only touch that
level, so the ground floor can be Winter while upstairs is After the fireball. A state saved for one level only can
only be applied to that level. Tiles, lights and walls that sit on every level (or on several levels) belong to the
whole scene: they change only when you apply to the whole scene.

The badges under a state show which levels are showing it now. Next to each state: save over it with the scene as it
is now, rename it, move it up or down, delete it (the scene stays as it is).

**Keep edits to the current state** (setting, on by default): when you switch away from a state, the changes you made
while it was showing are saved into it first. Turn it off to always go back to exactly what you saved.

Macros can switch states too:

```js
game.modules.get("scene-states").api.apply("Winter");                              // whole scene
game.modules.get("scene-states").api.apply("After the fireball", { levels: ["Upstairs"] });
game.modules.get("scene-states").api.getLevelDarkness(scene, levelId);          // 0-1, or null = scene's darkness
await game.modules.get("scene-states").api.setLevelDarkness(scene, levelId, 0.6); // null removes it
```

## Campaign-wide states (seasons)

Under **Campaign** in the Scene States window, press **Add campaign group** and give it a name and the state names
in it, for example *Season*: `Spring, Summer, Autumn, Winter`. Then pick **Winter** in its drop-down:

- the scene on screen (and the scene active for the players) switch to their *Winter* state straight away;
- every other scene switches to its *Winter* state the next time a GM opens it or activates it.

States are matched by name (any case), so call each scene's states the same. A level showing a state outside the
group, such as *After the fireball*, is left alone until you switch it back to a season by hand. Scenes without a
state of that name are left alone. A `*` in the drop-down marks a state the current scene doesn't have.
**Follow the calendar season:** when adding or editing a group, set *Follow the calendar season* to **Calendaria**
(picked by default when Calendaria is active) or **Foundry calendar**. Then, whenever the calendar's season changes,
the group switches to the state with the same name, or the same kind of season (so a calendar's Autumn matches a
state called Fall, and a custom-named spring season matches Spring). Its drop-down is then locked to the calendar.

**Several groups together:** make a *Season* group and a *Time of day* group (`Day, Night`, following
**Calendaria (day or night)**), and name each state with both, such as *Winter Night*. Each level picks the state
whose name holds the most of the picked values (a map with only *Winter* still gets *Winter*); a state with a value
that isn't picked is used only when nothing closer exists. Other words in a name are kept as the "story" part: a
level showing *Repaired Winter Day* goes to *Repaired Spring Day*, never to plain *Spring Day*.

Door open/shut states are left as the players left them when a state switches. Walls and lights that several
states share are stored once on the scene.

You can have several groups (Season, Time of day...). Macro: `game.modules.get("scene-states").api.setCampaign("Season", "Winter")`.

For building scenes from map packs, `api.importStates(scene, [{ name, parts, buckets }])` adds states from data
(see `importStates` in scripts/states.js).

## Darkness for one level

Foundry keeps darkness for the whole scene. In the Scene States window, the chosen level has an **Own darkness** box and
slider. This adds a hidden region, visible only on the Regions layer, covering that level with Foundry's own
**Adjust darkness level** behaviour. States that remember darkness save and restore it.

Light zones painted on top still work. Examples are NPC Autopilot's Bright, Dim and Darkness zones, or any region with
an Adjust darkness level behaviour set to Override. The level's darkness region gets a hole cut wherever one of those
sits, so inside the zone only the zone counts.

## See-through areas

Adventure maps come as one image per floor with no transparency. In a multi-level scene, Foundry draws the levels below
under the level you are viewing, so any transparent part of an upper level's image shows the level below.

1. View the upper level, then press **Paint see-through** (or **Paint see-through areas** in the Scene States window).
2. Draw the areas that should be see-through: **Rectangle** (drag), **Polygon** (click points; click the first point,
   double-click or press Enter to finish; Escape drops it) or **Brush** (drag). Tick **Erase** to draw areas that put
   the image back. **Soft edge** feathers the edges. Right-drag still pans the map.
   Red shows what will be see-through; green shows what's erased.
3. Press **Apply**. The module makes a copy of the level's image with those areas transparent, saves it in
   `worlds/<your world>/scene-states/<scene id>/` (you can change the folder in the settings), and uses it as the level's
   background. The original file is untouched, and its path is kept, so you can change or clear the areas any time.

The areas belong to the level, not to an image, so you paint once for all seasons. Every state's image for that level
is cut the same way. The copies are made when you save a state or press Apply, so switching states mid-session is
instant.

To undo it completely: open the painter, press **Clear**, then **Apply**. The level goes back to its original image.

Because the result is a normal image with real transparency, Foundry's own lighting, vision and occlusion treat the
holes correctly, and players need nothing extra.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Keep edits to the current state | On | Save changes into the showing state before switching away |
| Folder for see-through images | (empty) | Where the transparent copies go; empty = `worlds/<world>/scene-states` |
| See-through image quality | 0.9 | WebP quality of the copies |
| Show buttons in the Tiles controls | On | The two buttons in the Tiles tools |
| Follow the campaign when a scene opens | On | Switch scenes to the campaign groups' states when a GM opens or activates them |

## Picking a state by its parts

When a scene's state names use your campaign groups (for example "Repaired Winter Night" with groups Season and
Time of day), the window shows one drop-down per part instead of a long list:

- **Variant**: the rest of the name ("Repaired", "Disrepair Empty", "Fireball"; "(none)" for the plain states).
  Click the pen to rename this picker for the scene, e.g. "Repair state".
- **Season**, **Time of day**: one per campaign group. Only values this variant has are offered; a variant without
  one (Fireball has no night version) shows it greyed out.

Changing any of them switches to the best match, for the whole scene or only the level chosen in "Apply to". The
full list is still there, folded under "All states", and the Campaign box folds away with its current values shown.

**Save current as new state** builds the name the same way: type the variant, pick the season and time, and the name
is filled in ("Fireball" + "Winter" + "(not set)" = "Fireball Winter"). You can still type over it.
