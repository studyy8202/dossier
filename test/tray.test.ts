import { expect, test, vi } from "vitest";

const closed = vi.hoisted(() => [] as number[]);
vi.mock("../src/pdf", () => ({ pdf: { close: (id: number) => closed.push(id) } }));
import { addDoc, addVersion, closeDoc, current, isDirty, tray, undoVersion } from "../src/tray";

const file = (id: number) => ({ id, name: `${id}.pdf`, sizes: [] });

test("each PDF keeps its own changes, and closing one frees only its versions", () => {
  const a = addDoc(file(1), true), b = addDoc(file(2), true);
  tray.active = a;
  addVersion(a, file(3));
  expect([isDirty(a), isDirty(b)]).toEqual([true, false]);
  closeDoc(a);
  expect(closed).toEqual([1, 3]);
  expect(tray.active).toBe(b);
  closeDoc(b);
  expect(tray.active).toBeNull();
});

test("a merge result stays unsaved after an edit is undone", () => {
  const doc = addDoc(file(10), false);
  addVersion(doc, file(11));
  undoVersion(doc);
  undoVersion(doc);
  expect(current(doc).id).toBe(10);
  expect(isDirty(doc)).toBe(true);
});
