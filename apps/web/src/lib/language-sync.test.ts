import { describe, expect, it } from "vitest";
import { languageSync } from "./language-sync";

describe("the screen language follows the person, never a guess", () => {
  it("does nothing when the device and the profile already agree", () => {
    expect(languageSync({ saved: "hi", device: "hi", chosenHere: true, first: true })).toBeNull();
    expect(languageSync({ saved: null, device: "en", chosenHere: false, first: true })).toBeNull();
  });

  it("gives a new device the language saved on the profile", () => {
    expect(languageSync({ saved: "mr", device: "en", chosenHere: false, first: true })).toEqual({
      apply: "mr",
    });
  });

  it("keeps a choice made on this device, and saves it, rather than overwriting it", () => {
    expect(languageSync({ saved: "en", device: "hi", chosenHere: true, first: true })).toEqual({
      save: "hi",
    });
    expect(languageSync({ saved: null, device: "ta", chosenHere: true, first: true })).toEqual({
      save: "ta",
    });
  });

  it("does not save the English default as if the person had chosen it", () => {
    expect(languageSync({ saved: null, device: "en", chosenHere: false, first: true })).toBeNull();
  });

  it("never saves from a device that has not chosen, even after the first look", () => {
    expect(languageSync({ saved: "hi", device: "en", chosenHere: false, first: false })).toBeNull();
  });

  it("saves a later change made on this device", () => {
    expect(languageSync({ saved: "hi", device: "mr", chosenHere: true, first: false })).toEqual({
      save: "mr",
    });
  });
});
