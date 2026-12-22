import { expect, it } from "vitest";
import { extractMochi } from "./mochi-import";

function entry(path: string, data: unknown) {
  return { request: { origin: "https://mochien-server-release.mochidemy.com", pathname: `/api/v5.0/${path}`, query: [["user_token", "SECRET"]] },
    response: { status: 200, body: { encoding: "base64", data: Buffer.from(JSON.stringify({ code: 1, data })).toString("base64") } } };
}

it("extracts content without account fields, deduplicates and preserves rich word fields", () => {
  const data = extractMochi([{ entries: [
    entry("course/get-course", [{ id: 1, title: "Basic", private_field: "SECRET" }]),
    entry("lesson", [{ id: 35, course_id: 1, title: "School" }]),
    entry("lesson/words", [{ id: 344, lesson_id: 35, content: "student", trans: "sinh viên", sentence1: "A student.", picture: "https://example.test/student.png" }]),
    entry("words/page-beta", { list_words: [{ id: 344, content: "student", trans: "sinh viên" }] }),
    entry("profile", { email: "SECRET" }),
  ] }]);
  expect(data.words).toHaveLength(1);
  expect(data.words[0]).toMatchObject({ lesson_id: "35", sentence1: "A student.", picture: "https://example.test/student.png" });
  expect(data.courses).toHaveLength(1);
  expect(JSON.stringify(data)).not.toContain("SECRET");
});

it("reports missing/invalid content and keeps unassigned words without inventing lessons", () => {
  const missing = entry("lesson/words", []);
  missing.response.body.data = "";
  const result = extractMochi([{ dropped: 3, entries: [missing,
    entry("lesson/words", [{ id: 2, content: "" }]),
    entry("words/get-word-review", [{ id: 3, lesson_id: null, content: "drape", trans: "rèm", picture: "javascript:bad" }]),
  ] }]);
  expect(result.invalid).toBe(2);
  expect(result.dropped).toBe(3);
  expect(result.words[0]).toMatchObject({ lesson_id: null, picture: null });
  expect(result.lessons).toEqual([]);
});
