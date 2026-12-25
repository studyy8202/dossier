import { busy, h, toast } from "./dom";
import { droppedFiles, openFile, pickFiles, type OpenFile, type Picked, type Target } from "./files";
import { pdf } from "./pdf";

/** One open PDF. The last version is the current one; the earlier ones are for undo. */
export type Doc = { versions: OpenFile[]; saved: OpenFile | null; target?: Target };

const UNDO_LIMIT = 10;
// Memory only, on purpose: bank statements must not stay behind in browser storage.
export const tray = { docs: [] as Doc[], active: null as Doc | null };

export const current = (doc: Doc) => doc.versions.at(-1)!;
export const isDirty = (doc: Doc) => current(doc) !== doc.saved;

/** `saved` is false for a result that is not on disk yet, such as a merge. */
export function addDoc(file: OpenFile, saved: boolean, target?: Target): Doc {
  const doc: Doc = { versions: [file], saved: saved ? file : null, target };
  tray.docs.push(doc);
  return doc;
}

export function addVersion(doc: Doc, file: OpenFile) {
  doc.versions.push(file);
  if (doc.versions.length > UNDO_LIMIT + 1) pdf.close(doc.versions.shift()!.id);
}

export function undoVersion(doc: Doc) {
  if (doc.versions.length > 1) pdf.close(doc.versions.pop()!.id);
}

export function closeDoc(doc: Doc) {
  const at = tray.docs.indexOf(doc);
  tray.docs.splice(at, 1);
  if (tray.active === doc) tray.active = tray.docs[at] ?? tray.docs[at - 1] ?? null;
  for (const v of doc.versions) pdf.close(v.id);
}

/** Shortens in the middle: statements often differ only at the end, as in "statement-2026-04". */
export function nameLabel(name: string) {
  const base = name.replace(/\.pdf$/i, "");
  return h("span.name", {}, h("span", {}, base.slice(0, -8)), h("span", {}, base.slice(-8)));
}

const working = () => document.body.classList.contains("busy");
let draw = () => {};
/** Redraws the tray of whichever view is showing. */
export const drawTray = () => draw();

/**
 * The row of open PDFs. `mayLeave` is asked before the current PDF changes;
 * `changed` hears about every change, and whether the current PDF is now a different one.
 */
export function trayBar(mayLeave: () => boolean, changed: (switched: boolean) => void) {
  const list = h("ul.tray-row", { "aria-label": "Open PDFs" });

  async function add(dropped?: Promise<Picked[]>) {
    if (working() || !mayLeave()) return;
    const files = await (dropped ?? pickFiles());
    if (!files.length) return;
    const failed: string[] = [];
    let first: Doc | null = null;
    await busy(async () => {
      for (const { file, handle } of files) {
        try {
          const opened = await openFile(file);
          if (opened) { const doc = addDoc(opened, true, handle && { handle, seen: file.lastModified, agreed: false }); first ??= doc; }
        } catch (e) {
          failed.push(`${file.name}: ${(e as Error).message}`);
        }
      }
    });
    if (failed.length) toast(failed.join(" "), true);
    if (!first) return;
    tray.active = first;
    drawTray();
    changed(true);
  }

  function select(doc: Doc) {
    if (doc === tray.active || working() || !mayLeave()) return;
    tray.active = doc;
    drawTray();
    changed(true);
  }

  function close(doc: Doc) {
    const switched = doc === tray.active;
    if (working() || (switched && !mayLeave())) return;
    if (isDirty(doc) && !confirm(`${current(doc).name} has changes that are not saved. Close it anyway?`)) return;
    closeDoc(doc);
    drawTray();
    changed(switched);
  }

  const row = (doc: Doc) => {
    const { name, sizes } = current(doc);
    const active = doc === tray.active;
    return h("li", { class: active ? "active" : undefined },
      h("button.pick", { title: name, "aria-current": active ? "true" : undefined, onclick: () => { select(doc); if (doc === tray.active) all.close(); } },
        nameLabel(name), h("small", {}, `${sizes.length} p.${isDirty(doc) ? " · not saved" : ""}`)),
      h("button.shut", { "aria-label": `Close ${name}`, onclick: () => close(doc) }, "×"));
  };
  const fill = (ul: HTMLElement) => {
    const focused = ul.contains(document.activeElement);
    ul.replaceChildren(...tray.docs.map(row));
    if (focused) ul.querySelector<HTMLElement>("[aria-current]")?.focus();
  };

  // The row never wraps. When it runs out of room it scrolls, and this list shows every PDF by its full name.
  const allList = h("ul.tray-all", { "aria-label": "All open PDFs" });
  const allTitle = h("h2", {});
  const all = h("dialog.slip.all", { closedby: "any" },
    h("div.row", {}, allTitle, h("button", { onclick: () => all.close() }, "Done")), allList);
  const addButton = h("button", { "aria-label": "Add PDFs", onclick: () => add() });
  const showAll = h("button", { hidden: true, onclick: () => { fill(allList); all.showModal(); } });

  const fit = () => {
    showAll.hidden = false; // measure with the button in place, or it would flicker in and out
    showAll.hidden = list.scrollWidth <= list.clientWidth;
    const active = list.querySelector(".active");
    if (!active) return;
    const a = active.getBoundingClientRect(), l = list.getBoundingClientRect();
    if (a.left < l.left) list.scrollLeft += a.left - l.left;
    else if (a.right > l.right) list.scrollLeft += a.right - l.right;
  };
  new ResizeObserver(fit).observe(list);

  draw = () => {
    fill(list);
    addButton.textContent = tray.docs.length ? "+ Add" : "+ Add PDFs";
    showAll.textContent = `All ${tray.docs.length}`;
    allTitle.textContent = `${tray.docs.length} open PDFs`;
    if (all.open) { if (tray.docs.length) fill(allList); else all.close(); }
    fit();
  };
  draw();
  return { el: h("div.tray", {}, list, showAll, addButton, all), add };
}

export function acceptDrops(el: HTMLElement, add: (files: Promise<Picked[]>) => void) {
  el.ondragover = (e) => e.preventDefault();
  el.ondrop = (e) => {
    e.preventDefault();
    if (e.dataTransfer?.files.length) add(droppedFiles(e.dataTransfer));
  };
}
