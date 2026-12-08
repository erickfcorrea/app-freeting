import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { maskCardNumber, maskCpf, maskEmail, maskPersonalDataInText, maskPhone } from "../src/domain/lgpdCompliance";
import { isPrototypeSafeObject, sanitizeDownloadFilename, sanitizeSafeText } from "../src/domain/securityGuard";

describe("máscaras LGPD", () => {
  it("mascaram CPF, e-mail, telefone e cartão preservando só o necessário", () => {
    assert.equal(maskCpf("123.456.789-09"), "123.***.***-09");
    assert.equal(maskEmail("maria@exemplo.com"), "ma***@exemplo.com");
    assert.equal(maskPhone("(48) 99999-1234"), "(48) *****-1234");
    assert.equal(maskCardNumber("4111 1111 1111 1111"), "**** **** **** 1111");
  });

  it("maskPersonalDataInText mascara dados no meio do texto e respeita enabled=false", () => {
    const out = maskPersonalDataInText("meu cpf é 123.456.789-09 e email maria@exemplo.com");
    assert.ok(!out.includes("456.789") && !out.includes("maria@"));
    assert.equal(maskPersonalDataInText("123.456.789-09", false), "123.456.789-09");
  });
});

describe("securityGuard (cliente)", () => {
  it("sanitizeDownloadFilename bloqueia traversal e caracteres especiais", () => {
    const n = sanitizeDownloadFilename("../../etc/passwd");
    assert.ok(!n.includes("/") && !n.includes(".."));
    assert.equal(sanitizeDownloadFilename(""), "arquivo-freeting");
    assert.ok(sanitizeDownloadFilename("a".repeat(500)).length <= 120);
  });

  it("sanitizeSafeText remove controles e limita tamanho", () => {
    assert.equal(sanitizeSafeText("a\u0000b‮c"), "abc");
    assert.equal(sanitizeSafeText("x".repeat(20), 5), "xxxxx");
  });

  it("isPrototypeSafeObject rejeita __proto__, constructor e prototype", () => {
    assert.equal(isPrototypeSafeObject(JSON.parse('{"__proto__":{"x":1}}')), false);
    assert.equal(isPrototypeSafeObject(JSON.parse('{"a":{"constructor":1}}')), false);
    assert.equal(isPrototypeSafeObject({ ok: 1, nested: { fine: true } }), true);
  });
});
