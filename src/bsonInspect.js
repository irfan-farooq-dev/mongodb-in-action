// Walks the raw bytes of a BSON document and labels every byte, so the UI can
// show students exactly how MongoDB stores a document on disk / on the wire.
//
// BSON layout (bsonspec.org):
//   document := int32 totalSize, element*, 0x00
//   element  := typeByte, fieldName (cstring), value

const { BSON } = require('mongodb');

const TYPES = {
  0x01: 'double', 0x02: 'string', 0x03: 'object', 0x04: 'array', 0x05: 'binData',
  0x07: 'objectId', 0x08: 'bool', 0x09: 'date', 0x0a: 'null', 0x0b: 'regex',
  0x10: 'int32', 0x11: 'timestamp', 0x12: 'int64', 0x13: 'decimal128',
};

function inspect(doc) {
  const buf = Buffer.from(BSON.serialize(doc));
  const tokens = [];
  const fields = [];

  function cstringEnd(pos) {
    let p = pos;
    while (buf[p] !== 0) p++;
    return p; // index of the terminating 0x00
  }

  function walk(start, path, depth) {
    const size = buf.readInt32LE(start);
    tokens.push({ start, len: 4, role: 'size', depth, label: `${path || 'document'} size = ${size} bytes (int32, little-endian)` });
    let pos = start + 4;
    const end = start + size - 1;
    while (pos < end) {
      const type = buf[pos];
      const typeName = TYPES[type] || `0x${type.toString(16)}`;
      const nameEnd = cstringEnd(pos + 1);
      const name = buf.toString('utf8', pos + 1, nameEnd);
      const fieldPath = path ? `${path}.${name}` : name;
      const elemStart = pos;
      tokens.push({ start: pos, len: 1, role: 'type', depth, label: `type 0x${type.toString(16).padStart(2, '0')} = ${typeName}`, path: fieldPath });
      tokens.push({ start: pos + 1, len: nameEnd - pos, role: 'name', depth, label: `field name "${name}" + 0x00 terminator`, path: fieldPath });
      pos = nameEnd + 1;

      let vlen;
      switch (type) {
        case 0x01: case 0x09: case 0x11: case 0x12: vlen = 8; break;
        case 0x02: vlen = 4 + buf.readInt32LE(pos); break;
        case 0x03: case 0x04: vlen = buf.readInt32LE(pos); break;
        case 0x05: vlen = 4 + 1 + buf.readInt32LE(pos); break;
        case 0x07: vlen = 12; break;
        case 0x08: vlen = 1; break;
        case 0x0a: vlen = 0; break;
        case 0x0b: { const e1 = cstringEnd(pos); const e2 = cstringEnd(e1 + 1); vlen = e2 + 1 - pos; break; }
        case 0x10: vlen = 4; break;
        case 0x13: vlen = 16; break;
        default: throw new Error(`Unsupported BSON type ${type}`);
      }

      const field = { path: fieldPath, type: typeName, bytes: 0, depth };
      fields.push(field);
      if (type === 0x03 || type === 0x04) {
        walk(pos, fieldPath, depth + 1);
      } else if (vlen > 0) {
        let detail = '';
        if (type === 0x02) detail = `int32 length (${buf.readInt32LE(pos)}) + UTF-8 bytes + 0x00`;
        else if (type === 0x07) detail = '4-byte timestamp + 5-byte random + 3-byte counter';
        else if (type === 0x09) detail = 'int64 milliseconds since 1970-01-01 UTC';
        else if (type === 0x01) detail = '64-bit IEEE 754 floating point';
        else if (type === 0x13) detail = '128-bit decimal, exact for money';
        else if (type === 0x10) detail = '32-bit signed integer';
        else if (type === 0x08) detail = buf[pos] ? 'true' : 'false';
        tokens.push({ start: pos, len: vlen, role: 'value', depth, label: `${typeName} value${detail ? ': ' + detail : ''}`, path: fieldPath });
      }
      pos += vlen;
      field.bytes = pos - elemStart;
    }
    tokens.push({ start: end, len: 1, role: 'end', depth, label: `end of ${path || 'document'} (0x00)` });
  }

  walk(0, '', 0);
  return { hex: buf.toString('hex'), size: buf.length, tokens, fields };
}

function objectIdParts(id) {
  const hex = id.toHexString();
  const seconds = parseInt(hex.slice(0, 8), 16);
  return {
    hex,
    timestampHex: hex.slice(0, 8),
    randomHex: hex.slice(8, 18),
    counterHex: hex.slice(18, 24),
    createdAt: new Date(seconds * 1000).toISOString(),
    counter: parseInt(hex.slice(18, 24), 16),
  };
}

module.exports = { inspect, objectIdParts };
