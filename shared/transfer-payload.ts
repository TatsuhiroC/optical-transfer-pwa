// The verified format wraps the payload once, before dividing it into frames.
import { MAX_TRANSFER_BYTES, VERIFIED_PREFIX_LEN } from "./protocol";

const SHA_OFFSET = 5;
const RAW = 0;
const GZIP = 1;

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

// Reads at most limit bytes of decompressed or compressed output. The caller
// supplies a hard limit independently of anything in the gzip stream.
async function readBounded(
  stream: ReadableStream<Uint8Array>, limit: number, signal: AbortSignal,
  fixedOutput?: Uint8Array,
): Promise<Uint8Array | null> {
  const reader = stream.getReader();
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (length + value.length > limit) {
        await reader.cancel();
        return null;
      }
      if (fixedOutput) fixedOutput.set(value, length);
      else chunks.push(value);
      length += value.length;
    }
    if (fixedOutput) return fixedOutput.subarray(0, length);
    const output = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.length;
    }
    return output;
  } finally {
    signal.removeEventListener("abort", abort);
    reader.releaseLock();
  }
}

export async function prepareVerifiedPayload(
  bytes: Uint8Array, tryCompression: boolean, signal: AbortSignal,
): Promise<Uint8Array> {
  if (!bytes.length || bytes.length > MAX_TRANSFER_BYTES) throw new RangeError("Invalid payload size");
  signal.throwIfAborted();
  const digest = await sha256(bytes);
  signal.throwIfAborted();
  let compressed: Uint8Array | null = null;
  if (tryCompression && bytes.length >= 512 && typeof CompressionStream === "function") {
    try {
      const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream("gzip"));
      compressed = await readBounded(stream, bytes.length - 1, signal);
    } catch {
      signal.throwIfAborted();
      // A device with an unavailable compressor can still send verified raw data.
    }
  }
  const body = compressed ?? bytes;
  const output = new Uint8Array(VERIFIED_PREFIX_LEN + body.length);
  output[0] = compressed ? GZIP : RAW;
  new DataView(output.buffer).setUint32(1, bytes.length, true);
  output.set(digest, SHA_OFFSET);
  output.set(body, VERIFIED_PREFIX_LEN);
  return output;
}

export async function verifyPayload(
  wire: Uint8Array, signal: AbortSignal,
): Promise<Uint8Array | null> {
  signal.throwIfAborted();
  if (wire.length <= VERIFIED_PREFIX_LEN) return null;
  const length = new DataView(wire.buffer, wire.byteOffset, wire.byteLength).getUint32(1, true);
  if (length === 0 || length > MAX_TRANSFER_BYTES) return null;
  const body = wire.subarray(VERIFIED_PREFIX_LEN);
  let bytes: Uint8Array | null;
  switch (wire[0]) {
    case RAW:
      bytes = body;
      break;
    case GZIP:
      if (body.length >= length || typeof DecompressionStream !== "function") return null;
      bytes = await readBounded(
        new Blob([body as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip")),
        length, signal, new Uint8Array(length),
      );
      break;
    default:
      return null;
  }
  if (!bytes || bytes.length !== length) return null;
  const digest = await sha256(bytes);
  signal.throwIfAborted();
  return digest.every((byte, i) => byte === wire[SHA_OFFSET + i]) ? bytes : null;
}
