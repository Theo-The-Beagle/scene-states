/**
 * Scene States — see-through areas.
 *
 * Adventure maps come one image per floor, with no transparency. In a multi-level scene Foundry draws the levels
 * below under the one you are viewing, so any transparent pixel in an upper level's background shows the level below.
 * This file lets the GM paint those transparent areas inside Foundry:
 *
 *   1. The painted areas (rectangles, polygons and brush strokes; any of them can be an "erase" that puts the image
 *      back) are saved on the Level, in flags, in scene coordinates. The original image file is never changed.
 *   2. "Baking": the module draws the original image into a browser canvas, cuts the painted areas out, saves the
 *      result as a new WebP in the world's folder (worlds/<world>/scene-states/<scene>/ by default) and points the
 *      level's background at it. The original's path is kept in the level's flags, so it can always go back.
 *      Because the result is a normal image with real transparency, Foundry's own lighting, vision and occlusion all
 *      treat the hole correctly, and players' browsers need nothing special.
 *   3. Scene states store the ORIGINAL image for each level. When a state is applied, its image is baked through the
 *      same painted areas, so the GM paints once and every season gets the same holes. Baked files are named by a
 *      hash of the image and the areas, so the same combination is only ever baked once.
 *
 * Foundry 14 pieces used (checked against 14.370): Level {background {src}, textures {anchorX, anchorY, offsetX,
 * offsetY, fit, scaleX, scaleY, rotation}}; the level image is drawn in the scene rectangle exactly as
 * PrimaryCanvasGroup#drawLevelTexture + PrimarySpriteMesh#resize do; foundry.canvas.loadTexture;
 * canvas.app.renderer.extract.canvas; FilePicker.implementation.upload / browse / createDirectory; canvas.level is
 * the viewed Level.
 */

import { MODULE_ID, setting, t, esc, DEL, REPLACE } from "./constants.js";

const FilePickerClass = () => foundry.applications.apps.FilePicker.implementation;

/* -------------------------------------------- */
/*  1. The saved areas                          */
/* -------------------------------------------- */

/** A level's painted areas: {shapes: [...], feather: px}. */
export function getMask(level) {
  const mask = level?.getFlag(MODULE_ID, "seeThrough");
  return { shapes: Array.isArray(mask?.shapes) ? mask.shapes : [], feather: Number(mask?.feather) || 0 };
}

/** Does this level have any painted see-through areas? */
export function hasMask(level) {
  return getMask(level).shapes.some(s => !s.erase);
}

/**
 * The level's original background image. If the background is our baked copy, that's the path kept in the flags;
 * if the GM has since picked a different image in the Level's settings, that new image is the original.
 */
export function originalSrc(level) {
  const baked = level.getFlag(MODULE_ID, "baked");
  const original = level.getFlag(MODULE_ID, "original");
  if ( baked && original && (level.background.src === baked) ) return original;
  return level.background.src;
}

/* -------------------------------------------- */
/*  2. Baking                                   */
/* -------------------------------------------- */

/**
 * The matrix that takes a pixel of the level's image to scene coordinates, matching how Foundry draws it:
 * centred on the scene rectangle (plus offset), rotated, and scaled to fit (fill, cover, contain, width, height)
 * times the level's own scale, around the anchor point.
 */
function imageToScene(scene, level, width, height) {
  const r = scene.dimensions.sceneRect;
  const c = level.textures;
  let sx;
  let sy;
  switch ( c.fit ) {
    case "cover": sx = sy = Math.max(r.width / width, r.height / height); break;
    case "contain": sx = sy = Math.min(r.width / width, r.height / height); break;
    case "width": sx = sy = r.width / width; break;
    case "height": sx = sy = r.height / height; break;
    default: sx = r.width / width; sy = r.height / height;          // "fill"
  }
  sx *= c.scaleX;
  sy *= c.scaleY;
  const m = new PIXI.Matrix();
  m.translate(-c.anchorX * width, -c.anchorY * height);
  m.scale(sx, sy);
  m.rotate(Math.toRadians(c.rotation));
  m.translate(r.x + (r.width / 2) + c.offsetX, r.y + (r.height / 2) + c.offsetY);
  return { matrix: m, scale: (Math.abs(sx) + Math.abs(sy)) / 2 };
}

/** Trace one painted shape on a 2D canvas context (in scene coordinates; the context's transform maps them). */
function traceShape(ctx, shape) {
  ctx.beginPath();
  if ( shape.type === "rect" ) {
    ctx.rect(shape.x, shape.y, shape.width, shape.height);
    ctx.fill();
  }
  else if ( shape.type === "poly" ) {
    const p = shape.points;
    ctx.moveTo(p[0], p[1]);
    for ( let i = 2; i < p.length; i += 2 ) ctx.lineTo(p[i], p[i + 1]);
    ctx.closePath();
    ctx.fill();
  }
  else if ( shape.type === "brush" ) {
    const p = shape.points;
    ctx.lineWidth = shape.radius * 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if ( p.length === 2 ) {
      ctx.arc(p[0], p[1], shape.radius, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.moveTo(p[0], p[1]);
      for ( let i = 2; i < p.length; i += 2 ) ctx.lineTo(p[i], p[i + 1]);
      ctx.stroke();
    }
  }
}

/** A short hash of a string, used to name baked files (same image + same areas = same file). */
export function hash(text) {
  let h1 = 0xdeadbeef ^ text.length;
  let h2 = 0x41c6ce57 ^ text.length;
  for ( let i = 0; i < text.length; i++ ) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** The folder baked images for a scene go in. */
function bakeFolder(scene) {
  const base = String(setting("bakeFolder") || "").trim().replace(/\/+$/, "") || `worlds/${game.world.id}/scene-states`;
  return `${base}/${scene.id}`;
}

/** Make sure a folder exists on the server, one part at a time (an "already exists" error is fine). */
async function ensureFolder(path) {
  const FP = FilePickerClass();
  let current = "";
  for ( const part of path.split("/") ) {
    current = current ? `${current}/${part}` : part;
    try { await FP.browse("data", current); }
    catch { try { await FP.createDirectory("data", current, {}); } catch(err) { /* Exists already, or no access. */ } }
  }
}

/** Is this file already on the server? */
async function fileExists(folder, path) {
  try {
    const result = await FilePickerClass().browse("data", folder);
    return result.files.some(f => decodeURIComponent(f).endsWith(path.split("/").pop()));
  } catch { return false; }
}

/**
 * Bake a level image through the level's painted areas.
 * @param {Scene} scene
 * @param {Level} level
 * @param {string} src            The original image.
 * @param {object} [mask]         The areas (defaults to the level's saved ones).
 * @returns {Promise<string>}     The baked image's path, or src itself if there's nothing to cut.
 */
export async function bakeImage(scene, level, src, mask=getMask(level)) {
  if ( !src || !mask.shapes.some(s => !s.erase) ) return src;
  if ( foundry.helpers?.media?.VideoHelper?.hasVideoExtension?.(src) ) {
    ui.notifications.warn(t("SeeThrough.NoVideo"));
    return src;
  }

  // Name the file after everything that changes the result, so the same combination is never baked twice.
  const folder = bakeFolder(scene);
  const key = JSON.stringify([src, mask, level.textures.toObject?.() ?? level.textures, scene.dimensions.sceneRect]);
  const base = (src.split("/").pop().split("?")[0].replace(/\.[^.]+$/, "") || "image").slugify({ strict: true }).slice(0, 40);
  const fileName = `${level.id}-${base}-${hash(key)}.webp`;
  const path = `${folder}/${fileName}`;
  if ( await fileExists(folder, path) ) return path;

  // Load the original image's pixels.
  const texture = await foundry.canvas.loadTexture(src);
  if ( !texture?.valid ) throw new Error(`Could not load ${src}`);
  const source = canvas.app.renderer.extract.canvas(new PIXI.Sprite(texture));
  const width = source.width;
  const height = source.height;

  // Draw the mask: white where the image should become transparent. Shapes are in scene coordinates, so the
  // context's transform is set to "scene to image pixel" (the inverse of how Foundry draws the image).
  const { matrix, scale } = imageToScene(scene, level, width, height);
  const inv = matrix.clone().invert();
  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = width;
  maskCanvas.height = height;
  const m = maskCanvas.getContext("2d");
  m.setTransform(inv.a, inv.b, inv.c, inv.d, inv.tx, inv.ty);
  m.fillStyle = m.strokeStyle = "#ffffff";
  for ( const shape of mask.shapes ) {
    m.globalCompositeOperation = shape.erase ? "destination-out" : "source-over";
    traceShape(m, shape);
  }

  // Cut the mask out of the original, softened by the feather (given in scene pixels, converted to image pixels).
  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  const o = out.getContext("2d");
  o.drawImage(source, 0, 0);
  o.globalCompositeOperation = "destination-out";
  const feather = Math.round((mask.feather || 0) / scale);
  if ( feather > 0 ) o.filter = `blur(${feather}px)`;
  o.drawImage(maskCanvas, 0, 0);

  // Save it to the server.
  const quality = Math.clamp(Number(setting("bakeQuality")) || 0.9, 0.5, 1);
  const blob = await new Promise(resolve => out.toBlob(resolve, "image/webp", quality));
  if ( !blob ) throw new Error("The browser could not encode the image.");
  await ensureFolder(folder);
  const file = new File([blob], fileName, { type: "image/webp" });
  const result = await FilePickerClass().upload("data", folder, file, {}, { notify: false });
  return result?.path ?? path;
}

/**
 * Set a level's background to an image, baked through its painted areas when it has any. Keeps the original's path
 * in the level's flags so the see-through can be changed or removed later.
 * @returns {object}   The update to apply to the Level (so callers can batch it with other changes).
 */
export async function backgroundUpdate(scene, level, src, mask=getMask(level)) {
  if ( !src || !mask.shapes.some(s => !s.erase) ) {
    return { "background.src": src ?? null, [`flags.${MODULE_ID}.original`]: DEL(), [`flags.${MODULE_ID}.baked`]: DEL() };
  }
  const baked = await bakeImage(scene, level, src, mask);
  if ( baked === src ) return { "background.src": src };
  return { "background.src": baked, [`flags.${MODULE_ID}.original`]: src, [`flags.${MODULE_ID}.baked`]: baked };
}

/* -------------------------------------------- */
/*  3. The painting window                      */
/* -------------------------------------------- */

const { ApplicationV2 } = foundry.applications.api;

/**
 * A small window with the painting tools. While it is open, a see-through overlay sits on top of the map and takes
 * left-clicks (right-drag still pans). Red = will become see-through; green = erased (kept). Nothing changes on the
 * map until Apply, which saves the areas on the level and bakes its image.
 */
export class SeeThroughPainter extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "scene-states-painter",
    classes: ["scene-states", "scene-states-painter"],
    window: { title: "SCENESTATES.SeeThrough.Title", icon: "fa-solid fa-eye-low-vision", resizable: false },
    position: { width: 300, height: "auto", top: 80, left: 120 },
    actions: {
      tool: SeeThroughPainter.#onTool,
      undo: SeeThroughPainter.#onUndo,
      clear: SeeThroughPainter.#onClear,
      apply: SeeThroughPainter.#onApply
    }
  };

  /** The one open painter, if any. */
  static instance = null;

  /** Open the painter for the level the GM is viewing. */
  static open() {
    if ( !canvas.scene || !canvas.level ) return ui.notifications.warn(t("SeeThrough.NoScene"));
    this.instance ??= new this();
    this.instance.render({ force: true });
    return this.instance;
  }

  tool = "rect";
  erase = false;
  brush = Math.round(canvas.grid?.size || 100);    // Brush radius in scene pixels (starts at one grid square).
  feather = 0;
  /** Unsaved shapes per level id (so changing the viewed level doesn't lose work). */
  #drafts = new Map();
  #overlay = null;
  #graphics = null;
  #current = null;      // The shape being drawn right now.
  #keyHandler = null;
  #hookId = null;

  get level() { return canvas.level; }

  get shapes() {
    const id = this.level?.id;
    if ( !id ) return [];
    if ( !this.#drafts.has(id) ) {
      const mask = getMask(this.level);
      this.#drafts.set(id, foundry.utils.deepClone(mask.shapes));
      if ( this.#drafts.size === 1 ) this.feather = mask.feather;
    }
    return this.#drafts.get(id);
  }

  /** @override */
  async _renderHTML() {
    const level = this.level;
    const button = (tool, icon, label) =>
      `<button type="button" data-action="tool" data-tool="${tool}" class="${this.tool === tool ? "active" : ""}"
        data-tooltip="${esc(t(label))}"><i class="${icon}"></i></button>`;
    const multi = (canvas.scene?.levels.size ?? 0) > 1;
    const gs = Math.round(canvas.grid?.size || 100);
    return `
      <p class="ss-level">${esc(t("SeeThrough.Level"))}: <strong>${esc(level?.name ?? "—")}</strong></p>
      ${multi ? "" : `<p class="hint">${esc(t("SeeThrough.SingleLevel"))}</p>`}
      <div class="ss-tools">
        ${button("rect", "fa-regular fa-square", "SeeThrough.Rect")}
        ${button("poly", "fa-solid fa-draw-polygon", "SeeThrough.Poly")}
        ${button("brush", "fa-solid fa-paintbrush", "SeeThrough.Brush")}
        <label class="ss-erase" data-tooltip="${esc(t("SeeThrough.EraseHint"))}">
          <input type="checkbox" name="erase" ${this.erase ? "checked" : ""}> ${esc(t("SeeThrough.Erase"))}</label>
      </div>
      <div class="form-group"><label>${esc(t("SeeThrough.BrushSize"))}</label>
        <input type="range" name="brush" min="${Math.round(gs / 4)}" max="${gs * 6}" step="${Math.max(1, Math.round(gs / 20))}" value="${this.brush}"></div>
      <div class="form-group"><label>${esc(t("SeeThrough.Feather"))}</label>
        <input type="range" name="feather" min="0" max="60" step="1" value="${this.feather}"></div>
      <p class="hint">${esc(t("SeeThrough.Help"))}</p>
      <div class="ss-buttons">
        <button type="button" data-action="undo"><i class="fa-solid fa-rotate-left"></i> ${esc(t("SeeThrough.Undo"))}</button>
        <button type="button" data-action="clear"><i class="fa-solid fa-trash"></i> ${esc(t("SeeThrough.Clear"))}</button>
        <button type="button" data-action="apply" class="ss-primary"><i class="fa-solid fa-check"></i> ${esc(t("SeeThrough.Apply"))}</button>
      </div>`;
  }

  /** @override */
  _replaceHTML(result, content) {
    content.innerHTML = result;
    content.querySelector("[name=erase]")?.addEventListener("change", e => { this.erase = e.target.checked; });
    content.querySelector("[name=brush]")?.addEventListener("input", e => { this.brush = Number(e.target.value); });
    content.querySelector("[name=feather]")?.addEventListener("input", e => { this.feather = Number(e.target.value); });
  }

  /** @override */
  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    this.#attach();
    // Viewing another level redraws the canvas, which removes the overlay: put it back for the new level.
    this.#hookId = Hooks.on("canvasReady", () => { this.#attach(); this.render(); });
    this.#keyHandler = event => this.#onKey(event);
    window.addEventListener("keydown", this.#keyHandler, true);
  }

  /** @override */
  _onClose(options) {
    super._onClose?.(options);
    this.#detach();
    if ( this.#hookId ) Hooks.off("canvasReady", this.#hookId);
    if ( this.#keyHandler ) window.removeEventListener("keydown", this.#keyHandler, true);
    this.#hookId = this.#keyHandler = null;
    this.#drafts.clear();
    SeeThroughPainter.instance = null;
  }

  /* --- Overlay on the map --- */

  #attach() {
    this.#detach();
    if ( !canvas.ready ) return;
    const overlay = new PIXI.Container();
    overlay.name = "scene-states-painter";
    overlay.eventMode = "static";
    overlay.cursor = "crosshair";
    overlay.hitArea = canvas.dimensions.rect;
    this.#graphics = overlay.addChild(new PIXI.Graphics());
    overlay.on("pointerdown", e => this.#onDown(e));
    overlay.on("pointermove", e => this.#onMove(e));
    overlay.on("pointerup", e => this.#onUp(e));
    overlay.on("pointerupoutside", e => this.#onUp(e));
    canvas.stage.addChild(overlay);
    this.#overlay = overlay;
    this.#draw();
  }

  #detach() {
    if ( this.#overlay && !this.#overlay.destroyed ) this.#overlay.destroy({ children: true });
    this.#overlay = this.#graphics = null;
  }

  /** Where the pointer is, in scene coordinates. */
  #point(event) {
    const p = event.getLocalPosition(canvas.stage);
    return { x: Math.round(p.x), y: Math.round(p.y) };
  }

  #onDown(event) {
    if ( event.button !== 0 ) return;      // Right-drag still pans the map.
    event.stopPropagation();
    const p = this.#point(event);
    if ( this.tool === "rect" ) this.#current = { type: "rect", x0: p.x, y0: p.y, x: p.x, y: p.y, width: 0, height: 0, erase: this.erase };
    else if ( this.tool === "brush" ) this.#current = { type: "brush", points: [p.x, p.y], radius: this.brush, erase: this.erase };
    else if ( this.tool === "poly" ) {
      const cur = this.#current?.type === "poly" ? this.#current : null;
      if ( !cur ) this.#current = { type: "poly", points: [p.x, p.y], erase: this.erase, hover: p };
      else {
        // Clicking near the first point (or a double-click) closes the polygon.
        const near = Math.hypot(p.x - cur.points[0], p.y - cur.points[1]) < 15 / canvas.stage.scale.x;
        if ( (near || (event.detail >= 2)) && (cur.points.length >= 6) ) this.#finishPoly();
        else cur.points.push(p.x, p.y);
      }
    }
    this.#draw();
  }

  #onMove(event) {
    const cur = this.#current;
    if ( !cur ) return;
    const p = this.#point(event);
    if ( cur.type === "rect" ) {
      cur.x = Math.min(cur.x0, p.x); cur.y = Math.min(cur.y0, p.y);
      cur.width = Math.abs(p.x - cur.x0); cur.height = Math.abs(p.y - cur.y0);
    }
    else if ( cur.type === "brush" ) {
      const n = cur.points.length;
      if ( Math.hypot(p.x - cur.points[n - 2], p.y - cur.points[n - 1]) < cur.radius / 4 ) return;
      cur.points.push(p.x, p.y);
    }
    else if ( cur.type === "poly" ) cur.hover = p;
    this.#draw();
  }

  #onUp(event) {
    const cur = this.#current;
    if ( !cur || (cur.type === "poly") ) return;
    event.stopPropagation();
    if ( cur.type === "rect" ) {
      if ( (cur.width > 4) && (cur.height > 4) ) this.shapes.push({ type: "rect", x: cur.x, y: cur.y, width: cur.width, height: cur.height, erase: cur.erase });
    }
    else this.shapes.push(cur);
    this.#current = null;
    this.#draw();
  }

  #finishPoly() {
    const cur = this.#current;
    if ( cur?.type === "poly" && cur.points.length >= 6 ) this.shapes.push({ type: "poly", points: cur.points, erase: cur.erase });
    this.#current = null;
    this.#draw();
  }

  /** Enter closes the polygon being drawn; Escape drops it. */
  #onKey(event) {
    if ( this.#current?.type !== "poly" ) return;
    if ( event.key === "Enter" ) { this.#finishPoly(); event.preventDefault(); event.stopPropagation(); }
    else if ( event.key === "Escape" ) { this.#current = null; this.#draw(); event.preventDefault(); event.stopPropagation(); }
  }

  /** Draw the saved and unsaved areas: red will be see-through, green is erased. */
  #draw() {
    const g = this.#graphics;
    if ( !g || g.destroyed ) return;
    g.clear();
    const all = [...this.shapes];
    if ( this.#current && (this.#current.type !== "poly") ) all.push(this.#current);
    for ( const s of all ) {
      const colour = s.erase ? 0x30c060 : 0xe03030;
      if ( s.type === "rect" ) g.lineStyle(2, colour, 0.9).beginFill(colour, 0.35).drawRect(s.x, s.y, s.width, s.height).endFill();
      else if ( s.type === "poly" ) g.lineStyle(2, colour, 0.9).beginFill(colour, 0.35).drawPolygon(s.points).endFill();
      else if ( s.type === "brush" ) {
        if ( s.points.length === 2 ) g.lineStyle(0).beginFill(colour, 0.35).drawCircle(s.points[0], s.points[1], s.radius).endFill();
        else {
          g.lineStyle({ width: s.radius * 2, color: colour, alpha: 0.35, cap: PIXI.LINE_CAP.ROUND, join: PIXI.LINE_JOIN.ROUND });
          g.moveTo(s.points[0], s.points[1]);
          for ( let i = 2; i < s.points.length; i += 2 ) g.lineTo(s.points[i], s.points[i + 1]);
        }
      }
    }
    // The polygon being drawn: its points so far, and a line to the pointer.
    const cur = this.#current;
    if ( cur?.type === "poly" ) {
      const colour = cur.erase ? 0x30c060 : 0xe03030;
      const p = cur.points;
      g.lineStyle(2, colour, 1).moveTo(p[0], p[1]);
      for ( let i = 2; i < p.length; i += 2 ) g.lineTo(p[i], p[i + 1]);
      if ( cur.hover ) g.lineTo(cur.hover.x, cur.hover.y);
      g.lineStyle(0).beginFill(colour, 1).drawCircle(p[0], p[1], 6 / canvas.stage.scale.x).endFill();
    }
  }

  /* --- Buttons --- */

  static #onTool(event, target) {
    this.tool = target.dataset.tool;
    this.#current = null;
    this.render();
    this.#draw();
  }

  static #onUndo() {
    if ( this.#current ) this.#current = null;
    else this.shapes.pop();
    this.#draw();
  }

  static #onClear() {
    this.#current = null;
    this.shapes.length = 0;
    this.#draw();
  }

  /** Save the areas on the level and bake its image (and, in the background, every saved state's image for it). */
  static async #onApply(event, target) {
    const scene = canvas.scene;
    const level = this.level;
    if ( !scene || !level ) return;
    const mask = { shapes: foundry.utils.deepClone(this.shapes), feather: this.feather };
    const src = originalSrc(level);
    if ( !src ) return ui.notifications.warn(t("SeeThrough.NoImage"));
    target.disabled = true;
    const note = ui.notifications.info(t("SeeThrough.Baking"), { permanent: true });
    try {
      const update = await backgroundUpdate(scene, level, src, mask);
      update[`flags.${MODULE_ID}.seeThrough`] = REPLACE(mask);
      await level.update(update);
      ui.notifications.info(t("SeeThrough.Done", { level: level.name }));
      prebakeStates(scene, level.id, mask);     // Not awaited: carries on in the background.
    } catch(err) {
      console.error(`${MODULE_ID} | Baking failed`, err);
      ui.notifications.error(t("SeeThrough.Failed", { error: err.message }));
    } finally {
      ui.notifications.remove(note);
      target.disabled = false;
    }
  }
}

/**
 * Bake every saved state's image for a level now, so switching states mid-session is instant.
 */
export async function prebakeStates(scene, levelId, mask) {
  const states = scene.getFlag(MODULE_ID, "states") ?? {};
  const level = scene.levels.get(levelId);
  if ( !level ) return;
  const sources = new Set();
  for ( const state of Object.values(states) ) {
    const src = state.buckets?.[levelId]?.images?.background?.src;
    if ( src ) sources.add(src);
  }
  for ( const src of sources ) {
    try { await bakeImage(scene, level, src, mask); }
    catch(err) { console.warn(`${MODULE_ID} | Could not pre-bake ${src}`, err); }
  }
}
