import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SubscriptionBook } from "../src/services/rtc/subscriptionBook";

describe("SubscriptionBook", () => {
  it("peer removido durante subscribe em voo: seus mids são reportados para fechar", () => {
    const book = new SubscriptionBook();
    book.setPublished("P", new Set(["audio", "camera"]));
    book.setPublished("Q", new Set(["audio"]));
    book.removePeer("P");
    const { keep, close } = book.reconcile([
      { peerId: "P", trackName: "audio", mid: "1" },
      { peerId: "P", trackName: "camera", mid: "2" },
      { peerId: "Q", trackName: "audio", mid: "3" },
    ]);
    assert.deepEqual(close, ["1", "2"]);
    assert.deepEqual(keep.map((k) => k.mid), ["3"]);
  });

  it("camada null durante subscribe em voo: mid da câmera fecha, áudio fica", () => {
    const book = new SubscriptionBook();
    book.setPublished("P", new Set(["audio", "camera"]));
    book.setLayer("P", null);
    const { keep, close } = book.reconcile([
      { peerId: "P", trackName: "audio", mid: "1" },
      { peerId: "P", trackName: "camera", mid: "2" },
    ]);
    assert.deepEqual(close, ["2"]);
    assert.deepEqual(keep.map((k) => k.mid), ["1"]);
  });

  it("faixa despublicada durante o voo é fechada; câmera sem camada usa h", () => {
    const book = new SubscriptionBook();
    book.setPublished("P", new Set(["audio", "screen"]));
    book.setPublished("P", new Set(["audio"]));
    assert.deepEqual(book.reconcile([{ peerId: "P", trackName: "screen", mid: "9" }]).close, ["9"]);
    assert.equal(book.cameraRid("P"), "h");
    book.setLayer("P", "f");
    assert.equal(book.cameraRid("P"), "f");
  });
});

describe("SubscriptionBook.clear", () => {
  it("esquece publicações e camadas (transporte parado)", () => {
    const book = new SubscriptionBook();
    book.setPublished("P", new Set(["audio", "camera"]));
    book.setLayer("P", null);
    book.clear();
    assert.equal(book.publishes("P", "audio"), false);
    assert.equal(book.cameraRid("P"), "h");
  });
});
