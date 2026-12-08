import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { VideoQuality } from "livekit-client";
import { pickLayer } from "../src/services/rtc/layerPolicy";
import { videoQualityFor } from "../src/services/rtc/livekitTransport";

const base = { isPinnedOrSpotlight: false, isFullscreen: false, visibleTiles: 9, dataSaver: false, isScreen: false };

describe("pickLayer", () => {
  it("tela sempre high, mesmo com economia de dados", () => {
    assert.equal(pickLayer({ ...base, isScreen: true }), "high");
    assert.equal(pickLayer({ ...base, isScreen: true, dataSaver: true }), "high");
  });
  it("economia de dados → low, mesmo fixado", () => {
    assert.equal(pickLayer({ ...base, dataSaver: true, isPinnedOrSpotlight: true }), "low");
  });
  it("fixado/destaque ou tela cheia → high", () => {
    assert.equal(pickLayer({ ...base, isPinnedOrSpotlight: true }), "high");
    assert.equal(pickLayer({ ...base, isFullscreen: true }), "high");
  });
  it("4 visíveis → medium; 9 visíveis → low", () => {
    assert.equal(pickLayer({ ...base, visibleTiles: 4 }), "medium");
    assert.equal(pickLayer({ ...base, visibleTiles: 9 }), "low");
  });
});

describe("videoQualityFor", () => {
  it("mapeia cada camada para o VideoQuality do LiveKit", () => {
    assert.equal(videoQualityFor("high"), VideoQuality.HIGH);
    assert.equal(videoQualityFor("medium"), VideoQuality.MEDIUM);
    assert.equal(videoQualityFor("low"), VideoQuality.LOW);
  });
});
