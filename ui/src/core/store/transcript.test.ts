import { expect, test } from "bun:test";
import { textOf } from "./content";
import { decodeMessage, type FileMentionItem, type UserItem } from "./transcript";

function folders(...contents: (string | undefined)[]): boolean[] {
  const item = decodeMessage({
    role: "fileMention",
    timestamp: 1,
    files: contents.map((content, index) => ({
      path: `p${index}`,
      lineCount: 1,
      ...(content === undefined ? {} : { content }),
    })),
  }) as FileMentionItem;
  return item.files.map((file) => file.folder);
}

test("a mentioned directory is told from a file by omp's listing of it", () => {
  expect(
    folders(
      "(empty directory)",
      "routes/ (2d ago)\nserver.ts (just now)\nREADME.md (3mo ago)",
      "a.ts (1h ago)\n\n[500 entries limit reached]",
      "export const x = 1;",
      "first line\nlast (2d ago)",
      undefined,
      "",
    ),
  ).toEqual([true, true, true, false, false, false, false]);
});

test("a model tagged in an omp 19.4.2+ message shows as its tag, placed from the message's rich text", () => {
  const item = decodeMessage({
    role: "user",
    timestamp: 1,
    content: [{ type: "text", text: "a^fake/x and ^fake/x, then ^fake/y" }],
    richText: [
      "a^fake/x and ",
      { type: "model", selector: "fake/x", name: 'X "One"', agent: "m1" },
      ", then ",
      { type: "paste", n: 1, content: [{ type: "model", selector: "fake/y", name: "Y", agent: "m2" }] },
    ],
  }) as UserItem;
  expect(textOf(item.content)).toBe('a^fake/x and <model agent="m1" name="X One"/>, then <model agent="m2" name="Y"/>');
});
