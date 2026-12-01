/**
 * Minimal protobuf encoder/decoder for BC Game's binary WebSocket protocol.
 *
 * Wire format for a message:
 *   0x04          — binary frame type
 *   <varint>      — payload length
 *   <namespace>   — length-prefixed string e.g. \x05/g/cm
 *   <event>       — length-prefixed string e.g. \x09twice-bet
 *   <proto bytes> — protobuf-encoded payload
 *
 * twice-bet protobuf fields:
 *   1: gameId       (varint)
 *   2: currency     (string, e.g. "NGNFIAT")
 *   3: amount       (string, e.g. "8.00")
 *   4: autoCashout  (varint, multiplier * 100, e.g. 200 for 2.00x)
 *   6: autoEnabled  (varint, 1 = enabled)
 *   15: timestamp   (varint, unix ms)
 *   16: betType     (varint, 2 = standard)
 *
 * pg (round progress) fields:
 *   1: multiplier*100  (varint)
 *   2: gameId          (varint)
 *
 * round init fields (event ""):
 *   1: gameId          (varint)
 *   2: roundNum        (varint)
 *   3: prepareTime     (varint, unix ms)
 *   4: beginTime       (varint, unix ms)
 *   8: endTime         (varint, unix ms)  — only after round ends
 *   10: hash           (string)
 */

function encodeVarint(value) {
  const buf = [];
  while (value > 0x7f) {
    buf.push((value & 0x7f) | 0x80);
    value >>>= 7;
  }
  buf.push(value & 0x7f);
  return Buffer.from(buf);
}

function encodeLenDelim(str) {
  const bytes = Buffer.from(str, 'utf8');
  return Buffer.concat([encodeVarint(bytes.length), bytes]);
}

function encodeField(fieldNum, wireType, value) {
  const tag = (fieldNum << 3) | wireType;
  const tagBuf = encodeVarint(tag);
  if (wireType === 0) return Buffer.concat([tagBuf, encodeVarint(value)]);
  if (wireType === 2) return Buffer.concat([tagBuf, encodeLenDelim(value)]);
  throw new Error(`Unsupported wire type ${wireType}`);
}

function decodeVarint(buf, pos) {
  let result = 0, shift = 0;
  while (pos < buf.length) {
    const b = buf[pos++];
    result |= (b & 0x7f) << shift;
    if (!(b & 0x80)) return { value: result, pos };
    shift += 7;
  }
  throw new Error('Truncated varint');
}

export function decodeProto(buf) {
  const fields = {};
  let pos = 0;
  while (pos < buf.length) {
    const { value: tag, pos: p1 } = decodeVarint(buf, pos);
    pos = p1;
    const fieldNum = tag >> 3;
    const wireType = tag & 0x07;

    if (wireType === 0) {
      const { value, pos: p2 } = decodeVarint(buf, pos);
      pos = p2;
      fields[fieldNum] = value;
    } else if (wireType === 2) {
      const { value: len, pos: p2 } = decodeVarint(buf, pos);
      pos = p2;
      const bytes = buf.slice(pos, pos + len);
      pos += len;
      fields[fieldNum] = bytes.toString('utf8');
    } else {
      break;
    }
  }
  return fields;
}

export function encodeBetMessage(namespace, event, proto) {
  const nsBuf   = encodeLenDelim(namespace);
  const evBuf   = encodeLenDelim(event);
  const payload = Buffer.concat([nsBuf, evBuf, proto]);

  // Length prefix: 4-byte big-endian (observed: 0x82 0x00 0x00 0x00 <seqno>)
  // Actually it's: \x04 <varint-length> <namespace-prefixed> ...
  // Observed structure: 04 82000000 01 05/g/cm 09twice-bet <proto>
  //   04 = binary message
  //   82000000 = seems to be fixed 4 bytes (flags + seq)
  //   01 = sequence counter byte
  // We'll keep the same structure as observed in the HAR
  return payload;
}

export function buildTwiceBet({ gameId, currency, amount, cashOutMultiplier, seq = 1 }) {
  const proto = Buffer.concat([
    encodeField(1, 0, gameId),
    encodeField(2, 2, currency),
    encodeField(3, 2, amount.toFixed(2)),
    encodeField(4, 0, Math.round(cashOutMultiplier * 100)),
    encodeField(6, 0, 1),
    encodeField(15, 0, Math.floor(Date.now() / 1000)),  // seconds, not ms
    encodeField(16, 0, 2),
  ]);

  const nsPart  = Buffer.concat([Buffer.from([0x05]), Buffer.from('/g/cm')]);
  const evPart  = Buffer.concat([Buffer.from([0x09]), Buffer.from('twice-bet')]);
  const payload = Buffer.concat([nsPart, evPart, proto]);

  // Full frame: 04 82 00 00 00 <seq> <payload>
  return Buffer.concat([
    Buffer.from([0x04, 0x82, 0x00, 0x00, 0x00, seq]),
    payload,
  ]);
}

export function buildSubscribe(namespace, event, extraProto = null) {
  // e.g. /bet/log mybets   or   /g/cm join
  const nsPart = Buffer.concat([Buffer.from([namespace.length]), Buffer.from(namespace)]);
  if (!event) {
    // Simple subscribe: 04 00 <len><ns> 00
    return Buffer.concat([
      Buffer.from([0x04, 0x00]),
      nsPart,
      Buffer.from([0x00]),
    ]);
  }
  const evPart  = Buffer.concat([Buffer.from([event.length]), Buffer.from(event)]);
  const proto   = extraProto ?? Buffer.alloc(0);
  const payload = Buffer.concat([nsPart, evPart, proto]);

  return Buffer.concat([
    Buffer.from([0x04, 0x82, 0x00, 0x00, 0x00, 0x00]),
    payload,
  ]);
}

export function parseFrame(buf) {
  if (buf[0] !== 0x04) return null;

  let pos = 1;
  const second = buf[1] ?? 0;
  // Long form headers: 04 82/83/84/85 00 00 00 <seq>
  if (second >= 0x82 && second <= 0x87) {
    pos = 6;
  } else {
    pos = 2; // short form: 04 00 or 04 02
  }

  if (pos >= buf.length) return null;

  // Read namespace
  const nsLen = buf[pos++];
  const ns    = buf.slice(pos, pos + nsLen).toString('utf8');
  pos += nsLen;

  if (pos >= buf.length) return null;

  // Read event name (may be 0x00 for no event)
  const evLen = buf[pos++];
  if (evLen === 0) return { ns, event: null, proto: buf.slice(pos) };

  const event = buf.slice(pos, pos + evLen).toString('utf8');
  pos += evLen;

  return { ns, event, proto: buf.slice(pos) };
}
