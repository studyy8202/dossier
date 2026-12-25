import { backButton, busy, drag, field, h, toast } from "../dom";
import { pdf, type Box, type Match, type Query, type Rect } from "../pdf";
import type { Tool } from "../tool";

export const redact: Tool = {
  id: "redact", name: "Redact", color: "#5b2072", ink: "#fff", slot: 1, needsFile: true,
  about: "Black out names, numbers and addresses. What is underneath is gone.",
  start(ws) {
    let marks: { page: number; box: Box }[] = [];
    const count = h("p.count", { "aria-live": "polite" });
    const update = () => {
      const pages = new Set(marks.map((m) => m.page)).size;
      count.textContent = marks.length ? `${marks.length} mark${marks.length > 1 ? "s" : ""} on ${pages} page${pages > 1 ? "s" : ""}` : "No marks yet";
      ws.redraw();
    };

    let matches: { match: Match; on: boolean }[] = [];
    let now: Match | null = null;

    const needle = h("input", { type: "search", placeholder: "Name, address, number", "aria-label": "Text to find" });
    const kind = h("select", { onchange: () => { wordOnly.hidden = kind.value !== "text"; } },
      h("option", { value: "text" }, "A word or phrase"), h("option", { value: "email" }, "Email addresses"), h("option", { value: "number" }, "Long numbers (phone, account, card)"));
    const matchCase = h("input", { type: "checkbox" }), wholeWord = h("input", { type: "checkbox" }), thisPage = h("input", { type: "checkbox" });
    const wordOnly = h("div.step", {}, needle,
      h("div.row", {}, h("label.check", {}, matchCase, "Match case"), h("label.check", {}, wholeWord, "Whole words")));

    const find = async (e: Event) => {
      e.preventDefault();
      const query: Query = { find: kind.value as Query["find"], text: needle.value, matchCase: matchCase.checked, wholeWord: wholeWord.checked };
      if (query.find === "text" && !query.text.trim()) return toast("Type the text to find first.", true);
      const found = await busy(() => pdf.search(ws.file()!.id, query, thisPage.checked ? ws.page() : undefined));
      if (!found) return;
      if (!found.length) return toast("No match. Scanned pages have no searchable text, so draw a box instead.");
      matches = found.map((match) => ({ match, on: true }));
      now = null;
      showMatches();
      back.focus();
    };

    const list = h("ul.files", {});
    const found = h("p.count", { "aria-live": "polite" });
    const mark = h("button.primary", { onclick: () => {
      const added = matches.filter((m) => m.on).flatMap(({ match }) => match.boxes.map((box) => ({ page: match.page, box })));
      marks.push(...added.filter((a) => !marks.some((m) => m.page === a.page && String(m.box.rect) === String(a.box.rect))));
      matches = [];
      showMatches();
    } });
    const tickAll = (on: boolean) => { for (const m of matches) m.on = on; showMatches(); };
    const back = backButton(() => { matches = []; showMatches(); needle.focus(); });
    const result = h("div.step", { hidden: true }, back,
      h("p", {}, "Untick what you want to keep, here or on the page. Click a line to see it."),
      found, h("div.row", {}, h("button", { onclick: () => tickAll(true) }, "Tick all"), h("button", { onclick: () => tickAll(false) }, "Untick all")),
      list, mark);

    const toggle = (m: (typeof matches)[number], on: boolean) => { m.on = on; tally(); };
    /** Updates counts and ticks without rebuilding the list, so focus and scroll stay put. */
    const tally = () => {
      const on = matches.filter((m) => m.on).length;
      found.textContent = `${on} of ${matches.length} ticked`;
      mark.textContent = `Mark ${on}`;
      mark.disabled = !on;
      list.querySelectorAll("input").forEach((box, i) => { box.checked = matches[i].on; });
      update();
    };
    const showMatches = () => {
      main.hidden = matches.length > 0;
      result.hidden = !matches.length;
      list.replaceChildren(...matches.map((m) => {
        const { page, context, boxes } = m.match;
        const tick = h("input", { type: "checkbox", "aria-label": `Page ${page + 1}: ${context}`, onchange: () => toggle(m, tick.checked) });
        return h("li", {}, tick, h("button.jump", { title: context, onclick: () => { now = m.match; ws.show(page, boxes[0].rect); } }, context), h("small", {}, `p. ${page + 1}`));
      }));
      tally();
    };

    const apply = async () => {
      if (!marks.length) return toast("Draw a box or find some text first.", true);
      const areas = [...Map.groupBy(marks, (m) => m.page)].map(([page, list]) => ({ page, boxes: list.map((m) => m.box) }));
      if (await ws.commit(() => pdf.redact(ws.file()!.id, areas), `Redacted ${marks.length} area${marks.length > 1 ? "s" : ""}`)) { marks = []; update(); }
    };

    const main = h("div.step", {},
      h("p", {}, "Drag on the page to draw a box, or find text and pick which matches to mark."),
      h("form", { onsubmit: find }, field("Find", kind), wordOnly, h("label.check", {}, thisPage, "This page only"), h("button", {}, "Find")),
      count,
      h("div.row", {}, h("button.primary", { onclick: apply }, "Redact"), h("button", { onclick: () => { marks = []; update(); } }, "Clear")));

    let id = ws.file()?.id;
    queueMicrotask(update);
    return {
      controls: h("div", {}, main, result),
      pending: () => marks.length > 0 || matches.some((m) => m.on),
      changed() {
        if (ws.file()?.id === id) return; // only the page or the view changed
        id = ws.file()?.id;
        marks = [];
        matches = [];
        showMatches();
      },
      overlay(layer, page, scale) {
        layer.classList.add("draw");
        const css = ([x0, y0, x1, y1]: Rect) => `left:${x0 * scale}px;top:${y0 * scale}px;width:${(x1 - x0) * scale}px;height:${(y1 - y0) * scale}px`;
        for (const mark of marks.filter((m) => m.page === page))
          layer.append(h("div.mark", { style: css(mark.box.rect) },
            h("button", { "aria-label": "Remove mark", onpointerdown: (e: Event) => e.stopPropagation(), onclick: () => { marks = marks.filter((m) => m !== mark); update(); } }, "×")));
        for (const m of matches) if (m.match.page === page) for (const { rect } of m.match.boxes)
          layer.append(h("button", { class: m.match === now ? "match now" : "match", "aria-pressed": String(m.on), "aria-label": `Match: ${m.match.context}`, style: css(rect), onpointerdown: (e: Event) => e.stopPropagation(), onclick: () => toggle(m, !m.on) }));
        layer.onpointerdown = (e) => {
          if (e.button) return;
          const at = layer.getBoundingClientRect();
          const { width, height } = ws.file()!.sizes[page];
          const x = (e.clientX - at.left) / scale, y = (e.clientY - at.top) / scale;
          const ghost = h("div.mark", {});
          layer.append(ghost);
          let rect: Rect = [x, y, x, y];
          drag(e, (dx, dy) => {
            const x2 = Math.max(0, Math.min(width, x + dx / scale)), y2 = Math.max(0, Math.min(height, y + dy / scale));
            rect = [Math.min(x, x2), Math.min(y, y2), Math.max(x, x2), Math.max(y, y2)];
            ghost.style.cssText = css(rect);
          }, () => {
            if (rect[2] - rect[0] > 2 && rect[3] - rect[1] > 2) marks.push({ page, box: { rect } });
            update();
          });
        };
      },
    };
  },
};
