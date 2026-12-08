import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveRoomShortcut } from "../src/hooks/useRoomShortcuts";

const ev = (key: string, altKey = false, tagName = "BODY", isContentEditable = false) => ({ key, altKey, target: { tagName, isContentEditable } });

describe("atalhos de teclado da sala", () => {
  it("Alt + letra mapeia para a ação certa (maiúscula também)", () => {
    assert.equal(resolveRoomShortcut(ev("m", true)), "toggleMic");
    assert.equal(resolveRoomShortcut(ev("V", true)), "toggleCamera");
    assert.equal(resolveRoomShortcut(ev("s", true)), "toggleScreenShare");
    assert.equal(resolveRoomShortcut(ev("r", true)), "toggleRecording");
    assert.equal(resolveRoomShortcut(ev("c", true)), "toggleCaptions");
    assert.equal(resolveRoomShortcut(ev("h", true)), "toggleHandRaise");
    assert.equal(resolveRoomShortcut(ev("?")), "toggleShortcutsHelp");
  });

  it("ignora teclas soltas e qualquer tecla enquanto se digita", () => {
    assert.equal(resolveRoomShortcut(ev("m")), null);
    assert.equal(resolveRoomShortcut(ev("x", true)), null);
    assert.equal(resolveRoomShortcut(ev("m", true, "INPUT")), null);
    assert.equal(resolveRoomShortcut(ev("?", false, "TEXTAREA")), null);
    assert.equal(resolveRoomShortcut(ev("r", true, "DIV", true)), null);
  });
});
