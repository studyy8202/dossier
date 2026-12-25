import { busy, drag, h, toast } from "./dom";
import { overwrite, saveFile, suffixed } from "./files";
import { topbar } from "./home";
import { pdf } from "./pdf";
import type { Tool, ToolSession, Workspace } from "./tool";
import { tools } from "./tools";
import { acceptDrops, addDoc, addVersion, current, drawTray, isDirty, tray, trayBar, undoVersion } from "./tray";

addEventListener("beforeunload", (e) => { if (tray.docs.some(isDirty)) e.preventDefault(); });

const ZOOMS = [1, 1.25, 1.5, 2, 3, 4];
// Kept between tools and files, so a run of statements stays at the same size.
let zoom = 1;
let moving = false;

export function workspace(tool: Tool) {
  const open = () => tray.active && current(tray.active);
  let page = 0;
  let grid = !!tool.grid;
  let session: ToolSession | null = null;
  let draws = 0;

  const stage = h("div.stage", {});
  const side = h("aside.slip.controls", {});
  // Phones only (the style sheet hides it elsewhere): folds the panel away so the page gets the screen.
  const foldButton = h("button.fold", { onclick: () => fold(!side.classList.contains("folded")) });
  const fold = (on: boolean) => {
    side.classList.toggle("folded", on);
    foldButton.textContent = on ? `▴ Show ${tool.name} panel` : "▾ Minimize";
    foldButton.setAttribute("aria-expanded", String(!on));
  };
  fold(false);
  const crumb = h("span.crumb", {});
  const note = h("p.mono.note", {});
  const undo = h("button", { onclick: () => {
    if (document.body.classList.contains("busy") || !discard()) return;
    undoVersion(tray.active!);
    refresh();
  } }, "Undo");
  const unapplied = () => {
    if (!session?.pending?.()) return false;
    toast("You have marks that are not applied yet. Apply or clear them, then save.", true);
    return true;
  };
  const save = h("button.primary", { title: "Replace the file you opened", onclick: () => {
    if (unapplied()) return;
    const doc = tray.active!, file = current(doc);
    busy(async () => { if (await overwrite(doc.target!, () => pdf.bytes(file.id))) { doc.saved = file; refresh(false); toast(`Saved ${doc.target!.handle.name}`); } });
  } }, "Save");
  const saveAs = h("button", { title: "Save as a new file", onclick: () => {
    if (unapplied()) return;
    const doc = tray.active!, file = current(doc);
    busy(async () => {
      const target = await saveFile(suffixed(file.name, "edited"), () => pdf.bytes(file.id));
      if (!target) return;
      doc.saved = file;
      // From here on "Save" writes to the new file, and the original is left alone.
      if (target !== "downloaded") { doc.target = target; for (const v of doc.versions) v.name = target.handle.name; }
      refresh(false);
    });
  } }, "Save as");
  const views = [false, true].map((g) => h("button", { onclick: () => { grid = g; refresh(); } }, g ? "Grid" : "Page"));

  const discard = () => !session?.pending?.() || confirm("Your marks are not applied yet. Discard them?");

  const bar = trayBar(discard, (switched) => {
    if (switched) page = 0;
    if (switched && tool.needsFile) begin();
    else refresh(!tool.needsFile); // closing another PDF must not reset the marks on this one
  });

  const ws: Workspace = {
    file: open,
    page: () => page,
    redraw: () => overlay(),
    unfold: () => fold(false),
    centre() {
      const { width, height } = open()!.sizes[page], at = visible();
      return { x: at.x * width, y: at.y * height };
    },
    show(to, [x0, y0, x1, y1]) {
      page = to;
      grid = false;
      const { width, height } = open()!.sizes[page];
      pan = { x: (x0 + x1) / 2 / width, y: (y0 + y1) / 2 / height };
      const target = pan;
      refresh(false);
      reveal(target);
    },
    async commit(job, message) {
      const doc = tray.active;
      const result = await busy(job);
      if (!result || !doc) return false;
      addVersion(doc, { ...result, name: current(doc).name });
      refresh();
      toast(message);
      return true;
    },
    add(file) {
      const doc = (tray.active = addDoc(file, false));
      page = 0;
      refresh();
      return doc;
    },
  };

  function begin() {
    session = tray.active || !tool.needsFile ? tool.start(ws) : null;
    side.replaceChildren(...(session ? [foldButton, session.controls] : []));
    side.hidden = !session;
    refresh(false);
  }

  function refresh(notify = true) {
    const doc = tray.active, file = open(), dirty = !!doc && isDirty(doc), changes = doc ? doc.versions.length - 1 : 0;
    if (file) page = Math.min(page, file.sizes.length - 1);
    crumb.textContent = file ? file.name : "No file open";
    note.textContent = file ? `${file.sizes.length} page${file.sizes.length > 1 ? "s" : ""}${dirty ? ", not saved" : ""}` : "";
    undo.disabled = !changes;
    save.hidden = !doc?.target;
    save.disabled = !dirty;
    saveAs.disabled = !dirty;
    saveAs.classList.toggle("primary", save.hidden);
    views.forEach((v, i) => { v.hidden = !file; v.setAttribute("aria-pressed", String(grid === !!i)); });
    drawTray();
    if (notify) session?.changed?.();
    draw();
  }

  /** Renders a page into a sheet that is already sized, so the layout does not jump. */
  async function paint(canvas: HTMLCanvasElement, index: number, width: number, turn: number) {
    const file = open();
    if (!file) return;
    const scale = Math.min(4, (width / file.sizes[index].width) * Math.min(3, devicePixelRatio || 1));
    try {
      const r = await pdf.render(file.id, index, scale);
      if (turn !== draws) return;
      canvas.width = r.width;
      canvas.height = r.height;
      canvas.getContext("2d")!.putImageData(new ImageData(r.pixels as Uint8ClampedArray<ArrayBuffer>, r.width, r.height), 0, 0);
    } catch (e) {
      if (turn === draws) toast((e as Error).message, true);
    }
  }

  let layer: HTMLElement | null = null;
  function overlay() {
    const file = open();
    if (!layer || !file) return;
    layer.replaceChildren();
    layer.className = "layer";
    layer.onpointerdown = null;
    session?.overlay?.(layer, page, layer.clientWidth / file.sizes[page].width);
    if (moving && zoom > 1) layer.append(h("div.hand", { onpointerdown: (e: PointerEvent) => {
      const { scrollLeft, scrollTop } = view!;
      drag(e, (dx, dy) => view!.scrollTo(scrollLeft - dx, scrollTop - dy));
    } }));
  }

  let view: HTMLElement | null = null;
  let pan = { x: 0.5, y: 0 }; // the point of the page kept in the middle while zoomed, 0 to 1

  /** The middle of the part of the page that is on screen, 0 to 1. */
  function visible() {
    if (!view || !layer) return { x: 0.5, y: 0.5 };
    const v = view.getBoundingClientRect(), s = layer.getBoundingClientRect();
    const mid = (from: number, to: number, start: number, size: number) => Math.max(0, Math.min(1, ((from + to) / 2 - start) / size));
    return {
      x: mid(Math.max(v.left, s.left), Math.min(v.right, s.right), s.left, s.width),
      y: mid(Math.max(v.top, s.top, 0), Math.min(v.bottom, s.bottom, innerHeight), s.top, s.height),
    };
  }

  /** Brings a point of the page on screen. */
  function reveal(at: { x: number; y: number }) {
    if (!view || !layer) return;
    if (zoom > 1) return view.scrollIntoView({ block: "nearest" });
    const box = layer.getBoundingClientRect(), y = box.top + at.y * box.height;
    if (y < 100 || y > innerHeight * 0.5) window.scrollBy(0, y - innerHeight * 0.3);
  }

  function setZoom(step: number) {
    const next = ZOOMS[ZOOMS.indexOf(zoom) + step];
    if (!next || !view) return;
    const at = visible();
    pan = at;
    zoom = next;
    draw();
    reveal(at);
  }
  let lastWheel = 0;
  stage.addEventListener("wheel", (e) => {
    if (!e.ctrlKey || !view) return;
    e.preventDefault();
    if (e.timeStamp - lastWheel < 120) return; // a touchpad pinch sends dozens of events
    lastWheel = e.timeStamp;
    setZoom(e.deltaY < 0 ? 1 : -1);
  }, { passive: false });

  const go = (by: number) => { if (discardOnTurn()) { page += by; pan.y = 0; refresh(); } };
  const prev = h("button", { "aria-label": "Previous page", onclick: () => go(-1) }, "←");
  const next = h("button", { "aria-label": "Next page", onclick: () => go(1) }, "→");
  const where = h("span.mono", {});
  const smaller = h("button", { "aria-label": "Zoom out", onclick: () => setZoom(-1) }, "−");
  const larger = h("button", { "aria-label": "Zoom in", onclick: () => setZoom(1) }, "+");
  const level = h("span.mono", { "aria-live": "polite" });
  const move = h("button", { title: "Drag the page around instead of using the tool", onclick: () => { moving = !moving; move.setAttribute("aria-pressed", String(moving)); overlay(); } }, "Move");
  const pageBar = h("div.page-bar", {},
    h("nav.pager", { "aria-label": "Pages" }, prev, where, next),
    h("div.pager", { role: "group", "aria-label": "Zoom" }, smaller, level, larger, move));

  let watcher: IntersectionObserver | null = null;
  function draw() {
    const turn = ++draws;
    layer = null;
    const oldView = view;
    view = null;
    watcher?.disconnect();
    const file = open();
    if (!file) {
      return stage.replaceChildren(h("button.paper.drop", { onclick: () => bar.add() }, h("strong", {}, "Choose PDFs"), h("span.mono", {}, "or drop them here. They stay on this device.")));
    }
    const { sizes } = file;
    if (grid) {
      // Long files: only draw thumbnails that scroll into view.
      watcher = new IntersectionObserver((seen) => {
        for (const s of seen) if (s.isIntersecting) {
          watcher!.unobserve(s.target);
          paint(s.target.querySelector("canvas")!, Number((s.target as HTMLElement).dataset.page), 150, turn);
        }
      }, { rootMargin: "300px" });
      const thumbs = sizes.map((s, i) => h("button.thumb", { "data-page": i, "aria-label": `Page ${i + 1}`, onclick: () => { page = i; grid = false; refresh(); } },
        h("canvas.paper", { style: `aspect-ratio:${s.width}/${s.height}` }), h("span.mono", {}, String(i + 1))));
      stage.replaceChildren(h("div.thumbs", {}, ...thumbs));
      for (const t of thumbs) watcher.observe(t);
      return;
    }
    const size = sizes[page];
    const canvas = h("canvas", {});
    layer = h("div.layer", {});
    const fit = Math.max(320, size.width * 1.35);
    const width = zoom > 1 ? `width:${Math.min(stage.clientWidth, fit) * zoom}px` : `max-width:${fit}px`;
    const sheet = h("div.paper.sheet-page", { style: `aspect-ratio:${size.width}/${size.height};${width}` }, canvas, layer);
    const box = (view = h("div.view", {}, sheet));
    if (zoom > 1) {
      box.classList.add("zoomed");
      box.tabIndex = 0; // arrow keys scroll it
      box.setAttribute("role", "region");
      box.setAttribute("aria-label", "Zoomed page");
      box.onscroll = () => { pan = { x: (box.scrollLeft + box.clientWidth / 2) / sheet.offsetWidth, y: (box.scrollTop + box.clientHeight / 2) / sheet.offsetHeight }; };
    }
    prev.disabled = page === 0;
    next.disabled = page === sizes.length - 1;
    where.textContent = `${page + 1} / ${sizes.length}`;
    smaller.disabled = zoom === ZOOMS[0];
    larger.disabled = zoom === ZOOMS.at(-1);
    level.textContent = `${zoom * 100}%`;
    move.hidden = zoom === 1;
    move.setAttribute("aria-pressed", String(moving));
    // Leave the bar in place, or its buttons lose keyboard focus on every click.
    if (oldView && pageBar.parentNode === stage) oldView.replaceWith(box);
    else stage.replaceChildren(pageBar, box);
    if (zoom > 1) box.scrollTo(pan.x * sheet.offsetWidth - box.clientWidth / 2, pan.y * sheet.offsetHeight - box.clientHeight / 2);
    paint(canvas, page, sheet.clientWidth || size.width, turn);
    overlay();
  }
  // Only Change Text ties its edit to the visible page; the other tools keep marks per page.
  const discardOnTurn = () => tool.id !== "change" || discard();

  const el = h("main.work", { style: `--c:${tool.color};--ink:${tool.ink}` },
    topbar(crumb, h("div.actions", {}, ...views, undo, saveAs, save)),
    h("div.title", {}, h("h1", {}, tool.name), note),
    bar.el,
    h("div.folder-open", {},
      h("nav.edge", { "aria-label": "Other tools" }, ...tools.map((t) => h("a", { href: `#${t.id}`, style: `--c:${t.color};--ink:${t.ink}`, "aria-current": t === tool ? "page" : undefined }, t.name))),
      side, stage));
  acceptDrops(el, bar.add);

  // The stage gets its width only once it is in the page, and again when the window changes.
  let width = 0;
  const resize = new ResizeObserver(() => { if (stage.clientWidth !== width) { width = stage.clientWidth; draw(); } });
  resize.observe(stage);
  begin();

  return {
    el,
    leave() {
      if (!discard()) { window.history.replaceState(null, "", `#${tool.id}`); return false; }
      resize.disconnect();
      watcher?.disconnect();
      return true;
    },
  };
}
