import { randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import { VERIFIED_PREFIX_LEN } from "../shared/protocol";
import { prepareVerifiedPayload, verifyPayload } from "../shared/transfer-payload";

it("sends raw data if gzip would increase the transfer size", async () => {
  const bytes = new Uint8Array(randomBytes(1024));
  const signal = new AbortController().signal;
  const wire = await prepareVerifiedPayload(bytes, true, signal);
  expect(wire.length).toBe(VERIFIED_PREFIX_LEN + bytes.length);
  expect(await verifyPayload(wire, signal)).toEqual(bytes);
});

it("stops inflation when the output exceeds the declared size", async () => {
  const bytes = new TextEncoder().encode("optical transfer ".repeat(1000));
  const signal = new AbortController().signal;
  const wire = await prepareVerifiedPayload(bytes, true, signal);
  expect(wire.length).toBeLessThan(512);
  new DataView(wire.buffer).setUint32(1, 512, true);
  await expect(verifyPayload(wire, signal)).resolves.toBeNull();
});
