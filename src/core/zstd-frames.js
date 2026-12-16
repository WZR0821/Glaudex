'use strict';

const zlib = require('node:zlib');
const { createReadStream } = require('node:fs');

// DSH appends independent frames. Node's decoder can stop at the first one.
// Walk the frame and block headers (RFC 8878), never search the payload for magic.
function frameSize(bytes) {
  if (bytes.length < 5) return 0;
  const magic = bytes.readUInt32LE();
  if ((magic & 0xfffffff0) === 0x184d2a50) return bytes.length < 8 ? 0 : 8 + bytes.readUInt32LE(4);
  if (magic !== 0xfd2fb528) throw new Error('Invalid Zstandard frame');
  const descriptor = bytes[4];
  const single = Boolean(descriptor & 32);
  let pos = 5 + (single ? 0 : 1) + [0, 1, 2, 4][descriptor & 3]
    + [single ? 1 : 0, 2, 4, 8][descriptor >> 6];
  while (pos + 3 <= bytes.length) {
    const header = bytes.readUIntLE(pos, 3);
    const type = (header >> 1) & 3;
    if (type === 3) throw new Error('Invalid Zstandard block');
    pos += 3 + (type === 1 ? 1 : header >> 3);
    if (header & 1) return pos + (descriptor & 4 ? 4 : 0);
  }
  return 0;
}

async function* readFrames(file, chunkSize) {
  let pending = Buffer.alloc(0);
  let complete = false;
  for await (const chunk of createReadStream(file, { highWaterMark: chunkSize })) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    while (pending.length) {
      const size = frameSize(pending);
      if (!size || size > pending.length) break;
      const frame = pending.subarray(0, size);
      pending = pending.subarray(size);
      if (frame.readUInt32LE() !== 0xfd2fb528) continue;
      const decoder = zlib.createZstdDecompress();
      decoder.end(frame);
      yield* decoder;
      complete = true;
    }
  }
  if (!complete && pending.length) throw new Error('Incomplete Zstandard frame');
}

module.exports = { readFrames };
