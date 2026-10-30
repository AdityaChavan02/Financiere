import { describe, expect, it } from "vitest";
import { anyDownloading, formatBytes, type ModelPack, packState } from "./model-packs";

const pack = (over: Partial<ModelPack> = {}): ModelPack => ({
  id: "p",
  title: "P",
  purpose: "x",
  licence: "MIT",
  source: "huggingface.co",
  bytes: 1_000_000,
  available: true,
  unavailable: null,
  installed: false,
  job: null,
  ...over,
});

describe("model pack sizes", () => {
  it("quotes a download in KB, MB or GB", () => {
    expect(formatBytes(658)).toBe("1 KB");
    expect(formatBytes(135_735)).toBe("136 KB");
    expect(formatBytes(118_308_185 + 17_082_730)).toBe("135 MB");
    expect(formatBytes(1_400_000_000)).toBe("1.4 GB");
  });
});

describe("what a pack is doing", () => {
  it("is ready to download until the person says yes", () => {
    expect(packState(pack())).toBe("ready");
  });
  it("shows an unpublished pack as unavailable, never as something to download", () => {
    expect(packState(pack({ available: false, unavailable: "not yet" }))).toBe("unavailable");
  });
  it("follows a download from downloading to installed", () => {
    expect(packState(pack({ job: { state: "downloading" } }))).toBe("downloading");
    expect(packState(pack({ job: { state: "installed" } }))).toBe("installed");
    expect(packState(pack({ installed: true }))).toBe("installed");
  });
  it("lets the person try again after a failed download", () => {
    expect(packState(pack({ job: { state: "failed", error: "network" } }))).toBe("failed");
  });
  it("keeps refreshing only while something is downloading", () => {
    expect(anyDownloading(undefined)).toBe(false);
    expect(anyDownloading([pack(), pack({ installed: true })])).toBe(false);
    expect(anyDownloading([pack(), pack({ job: { state: "downloading" } })])).toBe(true);
  });
});
