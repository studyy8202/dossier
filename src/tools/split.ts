import { backButton, busy, field, h, toast } from "../dom";
import { saveFile, suffixed } from "../files";
import { pdf } from "../pdf";
import { parseRanges } from "../ranges";
import type { Tool } from "../tool";

export const split: Tool = {
  id: "split", name: "Split", color: "#f15a24", ink: "#1a1a1a", slot: 0, needsFile: true, grid: true,
  about: "Pull out pages, or break one PDF into several files.",
  start(ws) {
    const input = h("input", { type: "text", placeholder: "1-3, 4-6" });
    const parts = h("ol.files", {});
    let splitId = 0;
    const showResult = (on: boolean) => { form.hidden = on; result.hidden = !on; };
    const back = backButton(() => { showResult(false); input.focus(); });
    const result = h("div.step", { hidden: true }, back, h("p", {}, "Save each new PDF. The original stays as it is."), parts);
    const run = (e: Event) => {
      e.preventDefault();
      const file = ws.file()!;
      let ranges: number[][];
      try {
        ranges = parseRanges(input.value, file.sizes.length);
        if (!ranges.length) throw new Error("Enter pages, for example 1-3, 5.");
      } catch (err) {
        return toast((err as Error).message, true);
      }
      parts.replaceChildren(...ranges.map((pages) => {
        const label = pages.length > 1 ? `${pages[0] + 1}-${pages.at(-1)! + 1}` : `${pages[0] + 1}`;
        const name = suffixed(file.name, `p${label}`);
        return h("li", {}, h("span", { title: name }, `Pages ${label}`), h("button", { onclick: () => busy(() => saveFile(name, () => pdf.extract(file.id, pages))) }, "Save"));
      }));
      splitId = file.id;
      showResult(true);
      back.focus();
    };
    const form = h("form", { onsubmit: run },
      h("p", {}, "Use commas between files. Each range becomes its own PDF."),
      field("Pages", input), h("button.primary", {}, "Split"));
    return {
      controls: h("div", {}, form, result),
      // Also called when only the page or view changes; the ranges are stale only for a different document.
      changed: () => { if (ws.file()?.id !== splitId) showResult(false); },
    };
  },
};
