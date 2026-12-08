import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractRoomCode, formatShareableLink, generateRoomCode, isValidRoomCode } from "../src/domain/roomCode";

describe("roomCode", () => {
  it("generateRoomCode gera códigos válidos no formato abc-defg-hij", () => {
    for (let i = 0; i < 100; i++) {
      const code = generateRoomCode();
      assert.match(code, /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
      assert.ok(isValidRoomCode(code));
    }
  });

  it("extractRoomCode entende link, parâmetro ?room=, 10 letras seguidas e código direto", () => {
    assert.equal(extractRoomCode("https://app.exemplo.com/?room=abc-defg-hij"), "abc-defg-hij");
    assert.equal(extractRoomCode("  ABC-DEFG-HIJ  "), "abc-defg-hij");
    assert.equal(extractRoomCode("abcdefghij"), "abc-defg-hij");
    assert.equal(extractRoomCode("veja abc-defg-hij agora"), "abc-defg-hij");
  });

  it("extractRoomCode rejeita entrada vazia e não aceita caracteres perigosos", () => {
    assert.equal(extractRoomCode(""), null);
    assert.equal(extractRoomCode("   "), null);
    assert.equal(extractRoomCode(undefined as unknown as string), null);
    const slug = extractRoomCode("minha sala <script>");
    assert.ok(slug === null || /^[a-z0-9_-]+$/.test(slug));
  });

  it("formatShareableLink só aceita origem http(s) bem formada", () => {
    assert.equal(formatShareableLink("abc-defg-hij", "https://freeting.exemplo.com/"), "https://freeting.exemplo.com/?room=abc-defg-hij");
    assert.ok(!formatShareableLink("abc-defg-hij", "javascript:alert(1)").startsWith("javascript"));
  });
});
