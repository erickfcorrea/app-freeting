import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pickRid } from "../src/services/rtc/layerPolicy";

const base = { isPinnedOrSpotlight: false, isFullscreen: false, visibleTiles: 9, dataSaver: false, isScreen: false };

describe("pickRid", () => {
  it("tela sempre f, mesmo com economia de dados", () => {
    assert.equal(pickRid({ ...base, isScreen: true }), "f");
    assert.equal(pickRid({ ...base, isScreen: true, dataSaver: true }), "f");
  });
  it("economia de dados → q, mesmo fixado", () => {
    assert.equal(pickRid({ ...base, dataSaver: true, isPinnedOrSpotlight: true }), "q");
  });
  it("fixado/destaque ou tela cheia → f", () => {
    assert.equal(pickRid({ ...base, isPinnedOrSpotlight: true }), "f");
    assert.equal(pickRid({ ...base, isFullscreen: true }), "f");
  });
  it("4 visíveis → h; 9 visíveis → q", () => {
    assert.equal(pickRid({ ...base, visibleTiles: 4 }), "h");
    assert.equal(pickRid({ ...base, visibleTiles: 9 }), "q");
  });
});
