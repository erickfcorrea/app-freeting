import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SFU_CHAT_MAX_BYTES,
  TRANSPORT_TEXTS,
  chatBudget,
  describeNotice,
  truncateToUtf8Bytes,
  utf8ByteLength,
} from "../src/components/room/transportUi";

test("utf8ByteLength counts bytes, not characters", () => {
  assert.equal(utf8ByteLength("abc"), 3);
  assert.equal(utf8ByteLength("ação"), 6);
  assert.equal(utf8ByteLength("😀"), 4);
});

test("truncateToUtf8Bytes never splits a character", () => {
  assert.equal(truncateToUtf8Bytes("abc", 10), "abc");
  assert.equal(truncateToUtf8Bytes("ação", 4), "aç"); // a(1)+ç(2)=3, ã would need 2 more
  assert.equal(truncateToUtf8Bytes("a😀", 4), "a"); // emoji needs 4 bytes
  assert.equal(utf8ByteLength(truncateToUtf8Bytes("é".repeat(1000), SFU_CHAT_MAX_BYTES)), 1400);
});

test("chatBudget: no limit on P2P", () => {
  const b = chatBudget("x".repeat(5000), "p2p");
  assert.deepEqual(b, { limit: null, remaining: null, overLimit: false, showCounter: false });
});

test("chatBudget: SFU shows the counter only near the limit and blocks above it", () => {
  assert.equal(chatBudget("oi", "sfu").showCounter, false);
  const near = chatBudget("a".repeat(1300), "sfu");
  assert.equal(near.showCounter, true);
  assert.equal(near.remaining, 100);
  assert.equal(near.overLimit, false);
  const exact = chatBudget("a".repeat(1400), "sfu");
  assert.equal(exact.remaining, 0);
  assert.equal(exact.overLimit, false);
  const over = chatBudget("a".repeat(1401), "sfu");
  assert.equal(over.overLimit, true);
  assert.equal(over.remaining, -1);
  // multibyte: 701 two-byte chars = 1402 bytes
  assert.equal(chatBudget("é".repeat(701), "sfu").overLimit, true);
});

test("describeNotice maps each kind to its UI behaviour", () => {
  assert.deepEqual(describeNotice("quota-ended"), {
    text: TRANSPORT_TEXTS.quotaEnded,
    endCall: true,
    dataSaver: false,
    banner: false,
  });
  assert.deepEqual(describeNotice("quota-p2p"), {
    text: TRANSPORT_TEXTS.quotaP2p,
    endCall: false,
    dataSaver: true,
    banner: true,
  });
  assert.deepEqual(describeNotice("e2ee-unsupported"), {
    text: TRANSPORT_TEXTS.e2eeUnsupported,
    endCall: true,
    dataSaver: false,
    banner: false,
  });
  assert.equal(describeNotice("sfu-unavailable", true).endCall, true);
  assert.equal(describeNotice("sfu-unavailable", true).text, TRANSPORT_TEXTS.sfuFatal);
  assert.equal(describeNotice("sfu-unavailable").endCall, false);
});

test("fixed texts are verbatim", () => {
  assert.equal(
    TRANSPORT_TEXTS.quotaEnded,
    "Cota mensal gratuita de salas grandes esgotada. A reunião foi encerrada e volta a ficar disponível no próximo mês."
  );
  assert.equal(
    TRANSPORT_TEXTS.quotaP2p,
    "A cota gratuita de salas grandes deste mês acabou. A reunião continua no modo padrão, com qualidade reduzida."
  );
  assert.equal(
    TRANSPORT_TEXTS.e2eeUnsupported,
    "Seu navegador não suporta criptografia de ponta a ponta. Atualize-o para entrar nesta sala."
  );
});
