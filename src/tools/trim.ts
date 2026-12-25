import { drag, field, h, toast } from "../dom";
import { pdf } from "../pdf";
import { parseRanges } from "../ranges";
import type { Tool } from "../tool";

export const trim: Tool = {
  id: "trim", name: "Trim", color: "#d81f26", ink: "#fff", slot: 0, needsFile: true,
  about: "Cut the header or footer off a statement. The text is deleted, not hidden.",
  start(ws) {
    let top = 0, bottom = 0, touched = false;
    const reset = () => {
      const size = ws.file()?.sizes[ws.page()];
      top = size ? Math.round(size.height * 0.12) : 0;
      bottom = 0;
      touched = false;
    };
    reset();

    const range = h("input", { type: "text", placeholder: "1-3, 5", hidden: true, "aria-label": "Pages to trim" });
    const which = h("select", { onchange: () => { range.hidden = which.value !== "range"; if (!range.hidden) range.focus(); } },
      h("option", { value: "all" }, "All pages"), h("option", { value: "first" }, "First page only"), h("option", { value: "range" }, "Chosen pages"));
    const shorten = h("input", { type: "checkbox", checked: true });

    const apply = async () => {
      const file = ws.file()!;
      if (!top && !bottom) return toast("Drag a line onto the page first.", true);
      let pages = file.sizes.map((_, i) => i);
      try {
        if (which.value === "first") pages = [0];
        if (which.value === "range") pages = [...new Set(parseRanges(range.value, pages.length).flat())];
        if (!pages.length) throw new Error("Enter the pages to trim, for example 1-3, 5.");
      } catch (e) {
        return toast((e as Error).message, true);
      }
      const done = await ws.commit(() => pdf.trim(file.id, pages, top, bottom, shorten.checked), `Trimmed ${pages.length} page${pages.length > 1 ? "s" : ""}`);
      if (done) { top = bottom = 0; touched = false; ws.redraw(); }
    };

    return {
      controls: h("div", {},
        h("p", {}, "Drag the two lines. Everything in the striped bands is deleted for good."),
        field("Apply to", which), range,
        h("label.check", {}, shorten, "Shorten the page too"),
        h("button.primary", { onclick: apply }, "Delete bands")),
      pending: () => touched && (top > 0 || bottom > 0),
      overlay(layer, page, scale) {
        const { height } = ws.file()!.sizes[page];
        const add = (edge: "top" | "bottom") => {
          const band = h("div.band", {});
          const line = h("div.cut", { tabIndex: 0, role: "slider", "aria-label": `Cut from the ${edge}, in points`, "aria-orientation": "vertical", "aria-valuemin": 0, "aria-valuemax": Math.round(height) });
          const get = () => (edge === "top" ? top : bottom);
          const set = (v: number) => {
            const max = height - (edge === "top" ? bottom : top) - 20;
            v = Math.max(0, Math.min(max, v));
            if (edge === "top") top = v; else bottom = v;
            touched = true;
            place();
          };
          const place = () => {
            band.style.cssText = `${edge}:0;height:${get() * scale}px`;
            line.style.cssText = `${edge}:${get() * scale}px`;
            line.setAttribute("aria-valuenow", String(Math.round(get())));
          };
          line.classList.add(`at-${edge}`);
          line.onpointerdown = (e) => { const from = get(); drag(e, (_x, dy) => set(from + (edge === "top" ? dy : -dy) / scale)); };
          line.onkeydown = (e) => {
            const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
            if (!step) return;
            e.preventDefault();
            set(get() + (edge === "top" ? step : -step) * (e.shiftKey ? 10 : 1));
          };
          place();
          layer.append(band, line);
        };
        add("top");
        add("bottom");
      },
    };
  },
};
