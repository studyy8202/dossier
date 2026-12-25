import { backButton, h, toast } from "../dom";
import { pdf, type Line } from "../pdf";
import type { Tool } from "../tool";

export const change: Tool = {
  id: "change", name: "Change Text", color: "#c23d7e", ink: "#fff", slot: 2, needsFile: true,
  about: "Tap a line and rewrite it in a matching font.",
  start(ws) {
    let lines: Line[] = [];
    let chosen: Line | null = null;
    let loads = 0;

    const input = h("input", { type: "text", "aria-label": "New text", disabled: true });
    const button = h("button.primary", { disabled: true }, "Replace");
    const hint = h("p", {});
    const back = backButton(() => {
      const at = lines.indexOf(chosen!);
      choose(null);
      document.querySelectorAll<HTMLElement>(".line")[at]?.focus();
    });
    back.hidden = true;
    const choose = (line: Line | null) => {
      chosen = line;
      back.hidden = !line;
      input.disabled = button.disabled = !line;
      input.value = line?.text ?? "";
      ws.redraw();
      if (line) { ws.unfold(); input.focus(); input.select(); }
    };
    const load = async () => {
      const file = ws.file(), mine = ++loads;
      lines = [];
      choose(null);
      if (!file) return;
      try {
        const found = await pdf.lines(file.id, ws.page());
        if (mine !== loads) return; // the page changed meanwhile
        lines = found;
        hint.textContent = lines.length ? "Tap a line on the page, then edit it here. The font is the closest match, not the original." : "This page has no text to change. It is probably a scan.";
        ws.redraw();
      } catch (e) {
        toast((e as Error).message, true);
      }
    };
    const apply = async (e: Event) => {
      e.preventDefault();
      if (!chosen || input.value === chosen.text) return;
      const line = chosen, page = ws.page();
      await ws.commit(() => pdf.replaceLine(ws.file()!.id, page, line, input.value), input.value.trim() ? "Text replaced" : "Text removed");
    };
    queueMicrotask(load);
    return {
      controls: h("div", {}, back, hint, h("form", { onsubmit: apply }, input, button)),
      changed: load,
      pending: () => !!chosen && input.value !== chosen.text,
      overlay(layer, _page, scale) {
        for (const line of lines) {
          const [x0, y0, x1, y1] = line.rect;
          layer.append(h("button.line", { class: line === chosen ? "line chosen" : "line", "aria-label": `Change: ${line.text}`, onclick: () => choose(line), style: `left:${x0 * scale}px;top:${y0 * scale}px;width:${(x1 - x0) * scale}px;height:${(y1 - y0) * scale}px` }));
        }
      },
    };
  },
};
