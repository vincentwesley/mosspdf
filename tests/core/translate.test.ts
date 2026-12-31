import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { joinPieces, langName, splitText, translatedText } from "../../src/core/translate";

describe("Translate helpers (D48)", () => {
  it("short text stays whole; long text splits at sentence ends, then spaces", () => {
    expect(splitText("  Hello there.  ")).toEqual(["Hello there."]);
    expect(splitText("")).toEqual([]);
    const s = "One two three. Four five six. Seven eight nine.";
    expect(splitText(s, 20)).toEqual(["One two three.", "Four five six.", "Seven eight nine."]);
    expect(splitText("aaaa bbbb cccc dddd", 10)).toEqual(["aaaa bbbb", "cccc dddd"]);
    expect(splitText("x".repeat(25), 10)).toEqual(["x".repeat(10), "x".repeat(10), "x".repeat(5)]);
  });
  it("pieces never pass the limit and keep every word", () => {
    fc.assert(fc.property(fc.array(fc.stringMatching(/^[a-z]{1,12}[.!?]?$/), { maxLength: 300 }), fc.integer({ min: 20, max: 400 }), (words, max) => {
      const text = words.join(" ");
      const parts = splitText(text, max);
      for (const p of parts) expect(p.length).toBeLessThanOrEqual(max);
      expect(parts.join(" ").split(/\s+/).filter(Boolean)).toEqual(text.split(/\s+/).filter(Boolean));
    }));
  });
  it("names and joining", () => {
    expect(langName("fr")).toBe("French");
    expect(langName("zh-Hant")).toBe("Chinese (Traditional)");
    expect(joinPieces(["a", "b"], "fr")).toBe("a b");
    expect(joinPieces(["你好", "世界"], "zh")).toBe("你好世界");
    expect(translatedText("f", "en", "fr", [["Bonjour", "Salut"]]).split("\r\n")).toEqual([
      "f: translated from English to French by Chrome's built-in translator, on this device. Machine translation: check anything important.", "", "--- Page 1 ---", "Bonjour", "", "Salut", ""]);
  });
});
