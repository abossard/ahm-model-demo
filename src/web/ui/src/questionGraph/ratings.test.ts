import { loadRatings, parseRatings, saveRatings } from "./ratings";

test.each([
  ["missing", null, 0, null],
  ["valid", JSON.stringify({ node: { score: 4, note: "Use it", updatedAt: "2026-11-30T12:00:00Z" } }), 1, null],
  ["invalid score", JSON.stringify({ node: { score: 8, note: "", updatedAt: "2026-11-30T12:00:00Z" } }), 0, "format"],
  ["invalid json", "{", 0, "could not be read"],
])("reads %s ratings", (_name, raw, count, error) => {
  const result = parseRatings(raw);
  expect(Object.keys(result.ratings)).toHaveLength(count);
  if (error) expect(result.error).toContain(error);
  else expect(result.error).toBeNull();
});

test("reports a failed rating write", () => {
  const storage = {
    setItem() {
      throw new Error("quota exceeded");
    },
  };
  expect(saveRatings(() => storage, {})).toContain("Ratings could not be saved: quota exceeded");
});

test.each([
  ["storage getter", () => { throw new Error("blocked"); }, "blocked"],
  ["storage read", () => ({ getItem() { throw new Error("read failed"); } }), "read failed"],
] as const)("reports a failed %s behind the storage getter", (_name, storage, expected) => {
  const result = loadRatings(storage);
  expect(result.ratings).toEqual({});
  expect(result.error).toContain(expected);
});
