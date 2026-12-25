import { beforeEach, expect, test, vi } from "vitest";
vi.mock("../src/pdf", () => ({ pdf: {} }));
import { overwrite, suffixed, type Target } from "../src/files";

let disk: { data: string; lastModified: number }, permission: string, broken: boolean;
const answers = vi.fn<(m: string) => boolean>();
vi.stubGlobal("confirm", answers);
const handle = {
  name: "a.pdf",
  requestPermission: async () => permission,
  getFile: async () => ({ lastModified: disk.lastModified }),
  createWritable: async () => {
    let next = "";
    return { write: async (b: Uint8Array) => { if (broken) throw new Error("disk full"); next = new TextDecoder().decode(b); }, close: async () => { disk = { data: next, lastModified: disk.lastModified + 1 }; }, abort: async () => {} };
  },
} as unknown as FileSystemFileHandle;
const load = async () => new TextEncoder().encode("new");
let target: Target;
beforeEach(() => { disk = { data: "old", lastModified: 1 }; permission = "granted"; broken = false; answers.mockReset(); target = { handle, seen: 1, agreed: false }; });

test("asks once before replacing the original, then saves without asking", async () => {
  answers.mockReturnValue(true);
  expect(await overwrite(target, load)).toBe(true);
  expect(await overwrite(target, load)).toBe(true);
  expect(answers).toHaveBeenCalledTimes(1);
  expect(disk.data).toBe("new");
});

test("leaves the file alone when refused, blocked or failing", async () => {
  answers.mockReturnValue(false);
  expect(await overwrite(target, load)).toBe(false);
  permission = "denied";
  await expect(overwrite(target, load)).rejects.toThrow("Save as");
  permission = "granted"; broken = true; answers.mockReturnValue(true);
  await expect(overwrite(target, load)).rejects.toThrow("disk full");
  expect(disk.data).toBe("old");
});

test("warns again when the file changed on disk", async () => {
  target.agreed = true;
  disk.lastModified = 9;
  answers.mockReturnValue(false);
  expect(await overwrite(target, load)).toBe(false);
  expect(answers.mock.calls[0][0]).toContain("changed somewhere else");
});

test("suggested names do not pile up suffixes", () => {
  expect(suffixed("a.pdf", "edited")).toBe("a-edited.pdf");
  expect(suffixed("a-edited.pdf", "edited")).toBe("a-edited.pdf");
});
