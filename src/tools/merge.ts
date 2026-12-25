import { busy, h, toast } from "../dom";
import { pdf } from "../pdf";
import type { Tool } from "../tool";
import { current, drawTray, nameLabel, tray, type Doc } from "../tray";

// Outlives the tool, so a merged result is not merged into itself on the next visit.
const skipped = new WeakSet<Doc>();

export const merge: Tool = {
  id: "merge", name: "Merge", color: "#0a7a68", ink: "#fff", slot: 2, needsFile: false,
  about: "Stack several PDFs into one, in the order you choose.",
  start(ws) {
    const list = h("ol.files", {});
    const draw = () => {
      const { docs } = tray;
      list.replaceChildren(...docs.map((doc, i) => {
        const { name, sizes } = current(doc);
        const move = (by: number) => { docs.splice(i + by, 0, ...docs.splice(i, 1)); draw(); drawTray(); };
        const use = h("input", { type: "checkbox", checked: !skipped.has(doc), onchange: () => { if (use.checked) skipped.delete(doc); else skipped.add(doc); } });
        return h("li", {},
          h("label.check", { title: name }, use, nameLabel(name)), h("small", {}, `${sizes.length} p.`),
          h("button", { "aria-label": `Move ${name} up`, disabled: i === 0, onclick: () => move(-1) }, "↑"),
          h("button", { "aria-label": `Move ${name} down`, disabled: i === docs.length - 1, onclick: () => move(1) }, "↓"));
      }));
    };
    const run = async () => {
      const chosen = tray.docs.filter((d) => !skipped.has(d));
      if (chosen.length < 2) return toast("Add and tick at least two PDFs.", true);
      const merged = await busy(() => pdf.merge(chosen.map((d) => current(d).id)));
      if (!merged) return;
      skipped.add(ws.add({ ...merged, name: "merged.pdf" }));
      draw();
      toast(`Merged into ${merged.sizes.length} pages`);
    };
    draw();
    return {
      controls: h("div", {},
        h("p", {}, "Tick the open PDFs to merge. The merged file has no password, even if a source file did."),
        list,
        h("button.primary", { onclick: run }, "Merge")),
      changed: draw,
    };
  },
};
