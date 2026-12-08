import assert from "node:assert/strict";
import { test } from "node:test";
import { createSession } from "../src/services/rtc/sfuApi";

test("createSession(reset) sends reset: true; without it the body has no reset", async (t) => {
  const bodies: Record<string, unknown>[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: { body: string }) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ sessionId: "s1" }), { status: 200 });
  });
  const auth = { roomCode: "abc-defg-hij", peerId: "p1", peerKey: "k" };
  assert.deepEqual(await createSession(auth, true), { sessionId: "s1" });
  await createSession(auth);
  assert.equal(bodies[0].reset, true);
  assert.equal("reset" in bodies[1], false);
});
