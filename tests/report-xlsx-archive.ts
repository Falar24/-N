import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';

// Read the standard ZIP directory emitted by the writer without requiring an Excel runtime.
export function readWorkbook(buffer: Buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  assert.ok(end >= 0);
  const files = new Map<string, string>();
  let entry = buffer.readUInt32LE(end + 16);
  for (let index = 0; index < buffer.readUInt16LE(end + 10); index++) {
    assert.equal(buffer.readUInt32LE(entry), 0x02014b50);
    const length = buffer.readUInt16LE(entry + 28);
    const name = buffer.toString('utf8', entry + 46, entry + 46 + length);
    const local = buffer.readUInt32LE(entry + 42);
    assert.equal(buffer.readUInt32LE(local), 0x04034b50);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const compressed = buffer.subarray(start, start + buffer.readUInt32LE(entry + 20));
    const method = buffer.readUInt16LE(entry + 10);
    assert.ok(method === 8 || method === 0);
    files.set(name, (method === 8 ? inflateRawSync(compressed) : compressed).toString('utf8'));
    entry += 46 + length + buffer.readUInt16LE(entry + 30) + buffer.readUInt16LE(entry + 32);
  }
  assert.ok(files.has('[Content_Types].xml'));
  assert.ok(files.has('xl/workbook.xml'));
  return files;
}
