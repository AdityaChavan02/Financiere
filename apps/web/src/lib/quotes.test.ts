import { describe, expect, it } from "vitest";
import { QUOTES } from "./quotes";

describe("the quotes shown in setup", () => {
  it("are at least 150, all different", () => {
    expect(QUOTES.length).toBeGreaterThanOrEqual(150);
    expect(new Set(QUOTES.map((q) => q.text)).size).toBe(QUOTES.length);
  });
  it("each reads as a sentence, names its author and work, and links to the public-domain text it came from", () => {
    for (const q of QUOTES) {
      expect(q.text.length, q.text).toBeGreaterThanOrEqual(24);
      expect(q.text.length, q.text).toBeLessThanOrEqual(230);
      expect(q.text, q.text).toMatch(/^[A-Z“"']/);
      expect(q.text, q.text).toMatch(/[.!?]$/);
      expect(q.text, q.text).not.toMatch(/[<>_\[\]]/);
      expect(q.by.length).toBeGreaterThan(2);
      expect(q.work.length).toBeGreaterThan(2);
      expect(q.href).toMatch(/^https:\/\/www\.gutenberg\.org\/ebooks\/\d+$/);
    }
  });
  it("were all written by 1930 or earlier, so they are in the public domain", () => {
    for (const q of QUOTES) expect(q.year, q.by).toBeLessThanOrEqual(1930);
  });
});
