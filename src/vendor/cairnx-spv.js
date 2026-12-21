// node_modules/@noble/hashes/esm/crypto.js
var crypto = typeof globalThis === "object" && "crypto" in globalThis ? globalThis.crypto : void 0;

// node_modules/@noble/hashes/esm/utils.js
function isBytes(a) {
  return a instanceof Uint8Array || ArrayBuffer.isView(a) && a.constructor.name === "Uint8Array";
}
function anumber(n) {
  if (!Number.isSafeInteger(n) || n < 0)
    throw new Error("positive integer expected, got " + n);
}
function abytes(b, ...lengths) {
  if (!isBytes(b))
    throw new Error("Uint8Array expected");
  if (lengths.length > 0 && !lengths.includes(b.length))
    throw new Error("Uint8Array expected of length " + lengths + ", got length=" + b.length);
}
function ahash(h) {
  if (typeof h !== "function" || typeof h.create !== "function")
    throw new Error("Hash should be wrapped by utils.createHasher");
  anumber(h.outputLen);
  anumber(h.blockLen);
}
function aexists(instance, checkFinished = true) {
  if (instance.destroyed)
    throw new Error("Hash instance has been destroyed");
  if (checkFinished && instance.finished)
    throw new Error("Hash#digest() has already been called");
}
function aoutput(out, instance) {
  abytes(out);
  const min = instance.outputLen;
  if (out.length < min) {
    throw new Error("digestInto() expects output buffer of length at least " + min);
  }
}
function clean(...arrays) {
  for (let i = 0; i < arrays.length; i++) {
    arrays[i].fill(0);
  }
}
function createView(arr) {
  return new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
}
function rotr(word, shift) {
  return word << 32 - shift | word >>> shift;
}
function rotl(word, shift) {
  return word << shift | word >>> 32 - shift >>> 0;
}
var hasHexBuiltin = /* @__PURE__ */ (() => (
  // @ts-ignore
  typeof Uint8Array.from([]).toHex === "function" && typeof Uint8Array.fromHex === "function"
))();
var hexes = /* @__PURE__ */ Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
function bytesToHex(bytes) {
  abytes(bytes);
  if (hasHexBuiltin)
    return bytes.toHex();
  let hex2 = "";
  for (let i = 0; i < bytes.length; i++) {
    hex2 += hexes[bytes[i]];
  }
  return hex2;
}
var asciis = { _0: 48, _9: 57, A: 65, F: 70, a: 97, f: 102 };
function asciiToBase16(ch) {
  if (ch >= asciis._0 && ch <= asciis._9)
    return ch - asciis._0;
  if (ch >= asciis.A && ch <= asciis.F)
    return ch - (asciis.A - 10);
  if (ch >= asciis.a && ch <= asciis.f)
    return ch - (asciis.a - 10);
  return;
}
function hexToBytes(hex2) {
  if (typeof hex2 !== "string")
    throw new Error("hex string expected, got " + typeof hex2);
  if (hasHexBuiltin)
    return Uint8Array.fromHex(hex2);
  const hl = hex2.length;
  const al = hl / 2;
  if (hl % 2)
    throw new Error("hex string expected, got unpadded hex of length " + hl);
  const array = new Uint8Array(al);
  for (let ai = 0, hi = 0; ai < al; ai++, hi += 2) {
    const n1 = asciiToBase16(hex2.charCodeAt(hi));
    const n2 = asciiToBase16(hex2.charCodeAt(hi + 1));
    if (n1 === void 0 || n2 === void 0) {
      const char = hex2[hi] + hex2[hi + 1];
      throw new Error('hex string expected, got non-hex character "' + char + '" at index ' + hi);
    }
    array[ai] = n1 * 16 + n2;
  }
  return array;
}
function utf8ToBytes(str) {
  if (typeof str !== "string")
    throw new Error("string expected");
  return new Uint8Array(new TextEncoder().encode(str));
}
function toBytes(data) {
  if (typeof data === "string")
    data = utf8ToBytes(data);
  abytes(data);
  return data;
}
function concatBytes(...arrays) {
  let sum = 0;
  for (let i = 0; i < arrays.length; i++) {
    const a = arrays[i];
    abytes(a);
    sum += a.length;
  }
  const res = new Uint8Array(sum);
  for (let i = 0, pad = 0; i < arrays.length; i++) {
    const a = arrays[i];
    res.set(a, pad);
    pad += a.length;
  }
  return res;
}
var Hash = class {
};
function createHasher(hashCons) {
  const hashC = (msg) => hashCons().update(toBytes(msg)).digest();
  const tmp = hashCons();
  hashC.outputLen = tmp.outputLen;
  hashC.blockLen = tmp.blockLen;
  hashC.create = () => hashCons();
  return hashC;
}
function randomBytes(bytesLength = 32) {
  if (crypto && typeof crypto.getRandomValues === "function") {
    return crypto.getRandomValues(new Uint8Array(bytesLength));
  }
  if (crypto && typeof crypto.randomBytes === "function") {
    return Uint8Array.from(crypto.randomBytes(bytesLength));
  }
  throw new Error("crypto.getRandomValues must be defined");
}

// node_modules/@noble/hashes/esm/_md.js
function setBigUint64(view, byteOffset, value, isLE) {
  if (typeof view.setBigUint64 === "function")
    return view.setBigUint64(byteOffset, value, isLE);
  const _32n = BigInt(32);
  const _u32_max = BigInt(4294967295);
  const wh = Number(value >> _32n & _u32_max);
  const wl = Number(value & _u32_max);
  const h = isLE ? 4 : 0;
  const l = isLE ? 0 : 4;
  view.setUint32(byteOffset + h, wh, isLE);
  view.setUint32(byteOffset + l, wl, isLE);
}
function Chi(a, b, c) {
  return a & b ^ ~a & c;
}
function Maj(a, b, c) {
  return a & b ^ a & c ^ b & c;
}
var HashMD = class extends Hash {
  constructor(blockLen, outputLen, padOffset, isLE) {
    super();
    this.finished = false;
    this.length = 0;
    this.pos = 0;
    this.destroyed = false;
    this.blockLen = blockLen;
    this.outputLen = outputLen;
    this.padOffset = padOffset;
    this.isLE = isLE;
    this.buffer = new Uint8Array(blockLen);
    this.view = createView(this.buffer);
  }
  update(data) {
    aexists(this);
    data = toBytes(data);
    abytes(data);
    const { view, buffer, blockLen } = this;
    const len = data.length;
    for (let pos = 0; pos < len; ) {
      const take = Math.min(blockLen - this.pos, len - pos);
      if (take === blockLen) {
        const dataView = createView(data);
        for (; blockLen <= len - pos; pos += blockLen)
          this.process(dataView, pos);
        continue;
      }
      buffer.set(data.subarray(pos, pos + take), this.pos);
      this.pos += take;
      pos += take;
      if (this.pos === blockLen) {
        this.process(view, 0);
        this.pos = 0;
      }
    }
    this.length += data.length;
    this.roundClean();
    return this;
  }
  digestInto(out) {
    aexists(this);
    aoutput(out, this);
    this.finished = true;
    const { buffer, view, blockLen, isLE } = this;
    let { pos } = this;
    buffer[pos++] = 128;
    clean(this.buffer.subarray(pos));
    if (this.padOffset > blockLen - pos) {
      this.process(view, 0);
      pos = 0;
    }
    for (let i = pos; i < blockLen; i++)
      buffer[i] = 0;
    setBigUint64(view, blockLen - 8, BigInt(this.length * 8), isLE);
    this.process(view, 0);
    const oview = createView(out);
    const len = this.outputLen;
    if (len % 4)
      throw new Error("_sha2: outputLen should be aligned to 32bit");
    const outLen = len / 4;
    const state = this.get();
    if (outLen > state.length)
      throw new Error("_sha2: outputLen bigger than state");
    for (let i = 0; i < outLen; i++)
      oview.setUint32(4 * i, state[i], isLE);
  }
  digest() {
    const { buffer, outputLen } = this;
    this.digestInto(buffer);
    const res = buffer.slice(0, outputLen);
    this.destroy();
    return res;
  }
  _cloneInto(to) {
    to || (to = new this.constructor());
    to.set(...this.get());
    const { blockLen, buffer, length, finished, destroyed, pos } = this;
    to.destroyed = destroyed;
    to.finished = finished;
    to.length = length;
    to.pos = pos;
    if (length % blockLen)
      to.buffer.set(buffer);
    return to;
  }
  clone() {
    return this._cloneInto();
  }
};
var SHA256_IV = /* @__PURE__ */ Uint32Array.from([
  1779033703,
  3144134277,
  1013904242,
  2773480762,
  1359893119,
  2600822924,
  528734635,
  1541459225
]);

// node_modules/@noble/hashes/esm/sha2.js
var SHA256_K = /* @__PURE__ */ Uint32Array.from([
  1116352408,
  1899447441,
  3049323471,
  3921009573,
  961987163,
  1508970993,
  2453635748,
  2870763221,
  3624381080,
  310598401,
  607225278,
  1426881987,
  1925078388,
  2162078206,
  2614888103,
  3248222580,
  3835390401,
  4022224774,
  264347078,
  604807628,
  770255983,
  1249150122,
  1555081692,
  1996064986,
  2554220882,
  2821834349,
  2952996808,
  3210313671,
  3336571891,
  3584528711,
  113926993,
  338241895,
  666307205,
  773529912,
  1294757372,
  1396182291,
  1695183700,
  1986661051,
  2177026350,
  2456956037,
  2730485921,
  2820302411,
  3259730800,
  3345764771,
  3516065817,
  3600352804,
  4094571909,
  275423344,
  430227734,
  506948616,
  659060556,
  883997877,
  958139571,
  1322822218,
  1537002063,
  1747873779,
  1955562222,
  2024104815,
  2227730452,
  2361852424,
  2428436474,
  2756734187,
  3204031479,
  3329325298
]);
var SHA256_W = /* @__PURE__ */ new Uint32Array(64);
var SHA256 = class extends HashMD {
  constructor(outputLen = 32) {
    super(64, outputLen, 8, false);
    this.A = SHA256_IV[0] | 0;
    this.B = SHA256_IV[1] | 0;
    this.C = SHA256_IV[2] | 0;
    this.D = SHA256_IV[3] | 0;
    this.E = SHA256_IV[4] | 0;
    this.F = SHA256_IV[5] | 0;
    this.G = SHA256_IV[6] | 0;
    this.H = SHA256_IV[7] | 0;
  }
  get() {
    const { A, B, C, D, E, F, G, H } = this;
    return [A, B, C, D, E, F, G, H];
  }
  // prettier-ignore
  set(A, B, C, D, E, F, G, H) {
    this.A = A | 0;
    this.B = B | 0;
    this.C = C | 0;
    this.D = D | 0;
    this.E = E | 0;
    this.F = F | 0;
    this.G = G | 0;
    this.H = H | 0;
  }
  process(view, offset) {
    for (let i = 0; i < 16; i++, offset += 4)
      SHA256_W[i] = view.getUint32(offset, false);
    for (let i = 16; i < 64; i++) {
      const W15 = SHA256_W[i - 15];
      const W2 = SHA256_W[i - 2];
      const s0 = rotr(W15, 7) ^ rotr(W15, 18) ^ W15 >>> 3;
      const s1 = rotr(W2, 17) ^ rotr(W2, 19) ^ W2 >>> 10;
      SHA256_W[i] = s1 + SHA256_W[i - 7] + s0 + SHA256_W[i - 16] | 0;
    }
    let { A, B, C, D, E, F, G, H } = this;
    for (let i = 0; i < 64; i++) {
      const sigma1 = rotr(E, 6) ^ rotr(E, 11) ^ rotr(E, 25);
      const T1 = H + sigma1 + Chi(E, F, G) + SHA256_K[i] + SHA256_W[i] | 0;
      const sigma0 = rotr(A, 2) ^ rotr(A, 13) ^ rotr(A, 22);
      const T2 = sigma0 + Maj(A, B, C) | 0;
      H = G;
      G = F;
      F = E;
      E = D + T1 | 0;
      D = C;
      C = B;
      B = A;
      A = T1 + T2 | 0;
    }
    A = A + this.A | 0;
    B = B + this.B | 0;
    C = C + this.C | 0;
    D = D + this.D | 0;
    E = E + this.E | 0;
    F = F + this.F | 0;
    G = G + this.G | 0;
    H = H + this.H | 0;
    this.set(A, B, C, D, E, F, G, H);
  }
  roundClean() {
    clean(SHA256_W);
  }
  destroy() {
    this.set(0, 0, 0, 0, 0, 0, 0, 0);
    clean(this.buffer);
  }
};
var sha256 = /* @__PURE__ */ createHasher(() => new SHA256());

// node_modules/@noble/hashes/esm/sha256.js
var sha2562 = sha256;

// node_modules/@inversealtruism/csd-codec/dist/index.js
var typedArrayProto = Object.getPrototypeOf(Uint8Array.prototype);
var tagOf = Object.getOwnPropertyDescriptor(typedArrayProto, Symbol.toStringTag).get;
var lengthOf = Object.getOwnPropertyDescriptor(typedArrayProto, "length").get;
var isBytes2 = (b) => tagOf.call(b) === "Uint8Array";
var isBytesOf = (b, n) => isBytes2(b) && lengthOf.call(b) === n;
var strip0x = (h) => h.startsWith("0x") ? h.slice(2) : h;
var hb = (h) => hexToBytes(strip0x(h));
var hx = (b) => "0x" + bytesToHex(b);
var sha256d = (b) => sha2562(sha2562(b));
function u32(n) {
  if (!Number.isSafeInteger(n) || n < 0 || n > 4294967295) {
    throw new Error(`u32: value ${n} out of range [0, 2^32)`);
  }
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}
function u64(n) {
  let v;
  if (typeof n === "bigint") {
    v = n;
  } else {
    if (!Number.isSafeInteger(n)) {
      throw new Error(`u64: unsafe number ${n} \u2014 pass values \u2265 2^53 (or negatives) as bigint`);
    }
    v = BigInt(n);
  }
  if (v < 0n || v > 0xffffffffffffffffn) {
    throw new Error(`u64: value ${v} out of range [0, 2^64)`);
  }
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, v, true);
  return b;
}
var lenBytes = (b) => concatBytes(u64(b.length), b);
function isWellFormedUtf16(s) {
  const wf = String.prototype.isWellFormed;
  if (typeof wf === "function") return wf.call(s);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 55296 && c <= 56319) {
      const n = s.charCodeAt(i + 1);
      if (!(n >= 56320 && n <= 57343)) return false;
      i++;
    } else if (c >= 56320 && c <= 57343) {
      return false;
    }
  }
  return true;
}
var RUST_WS = /[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;
var rustTrim = (s) => {
  let a = 0, b = s.length;
  while (a < b && RUST_WS.test(s.charAt(a))) a++;
  while (b > a && RUST_WS.test(s.charAt(b - 1))) b--;
  return s.slice(a, b);
};
function utf8Strict(s, field) {
  if (!isWellFormedUtf16(s)) throw new Error(`${field} must not contain an unpaired surrogate`);
  return utf8ToBytes(s);
}
function hbFixed(h, n) {
  const b = hb(h);
  if (b.length !== n) throw new Error(`expected a ${n}-byte (0x\u2026${n * 2}-hex) field, got ${b.length} bytes`);
  return b;
}
var CHAIN_ID_HASH = hexToBytes("1b17c7b04d05394674ca2c8e24f7433e251a1973cac2000c7b60966546e0b875");
var GENESIS_HASH = "0x00000052c2821f71b19c3d79dfabfb12d4076ba15d83b47d008e582aad6c0d52";
var TARGET_BLOCK_SECS = 120;
var INITIAL_BITS = 503382015;
var POW_LIMIT_BITS = 503382015;
var LWMA_WINDOW = 45;
var LWMA_SOLVETIME_MAX_FACTOR = 12;
var MAX_FUTURE_DRIFT_SECS = 2 * 60 * 60;
var MTP_WINDOW = 11;
var MIN_BLOCK_SPACING_SECS = 60;
var EPOCH_LEN = 30;
var epochOf = (height) => Math.floor(height / EPOCH_LEN);
var COIN = 1e8;
var INITIAL_REWARD = 50 * COIN;
var HALVING_INTERVAL = 1051200;
var MAX_HALVINGS = 64;
var MIN_FEE_PROPOSE = 25e6;
var MIN_FEE_ATTEST = 5e6;
var MAX_TX_INPUTS = 512;
var MAX_BLOCK_BYTES = 2 * 1024 * 1024;
var MAX_BLOCK_BYTES_PQ = 8 * 1024 * 1024;
var MAX_DOMAIN_BYTES = 128;
var MAX_URI_BYTES = 512;
var MAX_U128 = (1n << 128n) - 1n;
var PQ_HEIGHT = 168e3;
var KEY_RECORDS_FROM = 165e3;
var SLH_PUB_BYTES = 32;
var SLH_SIG_BYTES = 7856;
var SCRIPTSIG_NEW_TAG = 1;
var SCRIPTSIG_NEW_BYTES = 1 + SLH_PUB_BYTES + SLH_SIG_BYTES;
var isNewSigArea = (area) => isBytesOf(area, SCRIPTSIG_NEW_BYTES) && area[0] === SCRIPTSIG_NEW_TAG;
var KEY_RECORD_DOMAIN = "csd.key";
var KEY_RECORD_URI = "slh-dsa-sha2-128s";
var KEY_RECORD_EXPIRY_MAX = 4294967295;
var KEY_COMMIT_TAG = "CSD/key/v1";
var HEADER_VERSION_PQ = 2;
var MAX_FUTURE_DRIFT_SECS_PQ = 10 * 60;
var MIN_OUTPUT_VALUE = 1e4;
var MIN_FEE_TX = 1e4;
var MIN_FEE_PER_BYTE = 1;
var rulesFeeFloor = (bytes) => Math.max(MIN_FEE_TX, bytes * MIN_FEE_PER_BYTE);
var DEFAULT_MIN_FEE_TX = 1e5;
var COINBASE_MATURITY = 100;
var COINBASE_VERSION_PQ = 1;
var COINBASE_FIXED_BYTES_PQ = 8 + 1 + 32;
var MAX_COINBASE_SCRIPTSIG_BYTES_PQ = 256;
var isHeight = (n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
var isPqHeight = (h) => h === null || isHeight(h) && h > 0;
var isKeyRecordsFrom = (k) => k === null || isHeight(k) && k > 0 && k <= 4294967295;
function blockReward(height) {
  const halvings = Math.floor(height / HALVING_INTERVAL);
  if (halvings >= MAX_HALVINGS) return 0;
  return Math.floor(INITIAL_REWARD / 2 ** halvings);
}
var HEADER_BYTES = 84;
function serializeHeader(h) {
  const buf = new Uint8Array(HEADER_BYTES);
  buf.set(u32(h.version), 0);
  buf.set(hbFixed(h.prev, 32), 4);
  buf.set(hbFixed(h.merkle, 32), 36);
  buf.set(u64(h.time), 68);
  buf.set(u32(h.bits), 76);
  buf.set(u32(h.nonce), 80);
  return buf;
}
function deserializeHeader(rec) {
  if (rec.length !== HEADER_BYTES) throw new Error(`header record must be ${HEADER_BYTES} bytes, got ${rec.length}`);
  const dv = new DataView(rec.buffer, rec.byteOffset, HEADER_BYTES);
  const t = dv.getBigUint64(68, true);
  return {
    version: dv.getUint32(0, true),
    prev: hx(rec.subarray(4, 36)),
    merkle: hx(rec.subarray(36, 68)),
    time: t <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(t) : t,
    bits: dv.getUint32(76, true),
    nonce: dv.getUint32(80, true)
  };
}
function headerHashBytes(h) {
  return sha256d(serializeHeader(h));
}
function bitsToTarget(bits) {
  const exp = bits >>> 24 & 255;
  const mant = bits & 16777215;
  const out = new Uint8Array(32);
  if (exp === 0 || mant === 0) return out;
  if ((mant & 8388608) !== 0) return out;
  if (exp > 32) return out;
  let target;
  if (exp <= 3) target = BigInt(mant) >> BigInt(8 * (3 - exp));
  else target = BigInt(mant) << BigInt(8 * (exp - 3));
  if (target === 0n) return out;
  if (target >= 1n << 256n) return out;
  for (let i = 31; i >= 0 && target > 0n; i--) {
    out[i] = Number(target & 0xffn);
    target >>= 8n;
  }
  return out;
}
function targetToBigInt(target) {
  let v = 0n;
  for (const byte of target) v = v << 8n | BigInt(byte);
  return v;
}
function bigIntToTarget(x) {
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0 && x > 0n; i--) {
    out[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return out;
}
function minBE(x) {
  if (x === 0n) return [];
  const b = [];
  while (x > 0n) {
    b.unshift(Number(x & 0xffn));
    x >>= 8n;
  }
  return b;
}
function targetToBits(target) {
  const x = targetToBigInt(target);
  if (x === 0n) return 0;
  const bytes = minBE(x);
  let exp = bytes.length;
  let mant;
  if (exp <= 3) {
    const shift = BigInt(8 * (3 - exp));
    mant = Number(x << shift & 0xffffffffn) & 16777215;
  } else {
    mant = (bytes[0] << 16 | bytes[1] << 8 | bytes[2]) >>> 0;
  }
  if ((mant & 8388608) !== 0) {
    mant >>= 8;
    exp += 1;
  }
  mant &= 16777215;
  return (exp << 24 | mant) >>> 0;
}
var POW_LIMIT_TARGET = targetToBigInt(bitsToTarget(POW_LIMIT_BITS));
function merkleRoot(txidsHex) {
  if (txidsHex.length === 0) return "0x" + "00".repeat(32);
  let layer = txidsHex.map(hb);
  while (layer.length > 1) {
    const next = [];
    for (let i = 0; i < layer.length; i += 2) {
      const left = layer[i];
      const right = i + 1 < layer.length ? layer[i + 1] : layer[i];
      const buf = new Uint8Array(64);
      buf.set(left, 0);
      buf.set(right, 32);
      next.push(sha256d(buf));
    }
    layer = next;
  }
  return hx(layer[0]);
}
var MAX_MERKLE_LEVELS = 32;
function verifyMerkleProof(txidHex, pos, branchHex, merkleRootHex) {
  try {
    if (branchHex.length > MAX_MERKLE_LEVELS) return false;
    if (!Number.isSafeInteger(pos) || pos < 0 || pos >= 2 ** branchHex.length) return false;
    let cur = hbFixed(txidHex, 32);
    let idx = pos;
    for (const sibHex of branchHex) {
      const sib = hbFixed(sibHex, 32);
      const right = idx % 2 === 1;
      if (right && hx(sib) === hx(cur)) return false;
      const buf = new Uint8Array(64);
      if (right) {
        buf.set(sib, 0);
        buf.set(cur, 32);
      } else {
        buf.set(cur, 0);
        buf.set(sib, 32);
      }
      cur = sha256d(buf);
      idx = Math.floor(idx / 2);
    }
    return hx(cur) === hx(hbFixed(merkleRootHex, 32));
  } catch {
    return false;
  }
}
var COINBASE_TXID = "0x" + "00".repeat(32);
var COINBASE_VOUT = 4294967295;
var isCoinbaseInput = (i) => i.prevTxid === COINBASE_TXID && i.vout === COINBASE_VOUT;
function strippedTx(tx) {
  return { ...tx, inputs: tx.inputs.map((i) => isCoinbaseInput(i) ? i : { ...i, scriptSig: "0x" }) };
}
function serializeApp(app) {
  if (app.type === "None") return u32(0);
  if (app.type === "Propose")
    return concatBytes(u32(1), lenBytes(utf8Strict(app.domain, "Propose domain")), hbFixed(app.payloadHash, 32), lenBytes(utf8Strict(app.uri, "Propose uri")), u64(app.expiresEpoch));
  return concatBytes(u32(2), hbFixed(app.proposalId, 32), u32(app.score), u32(app.confidence));
}
function serialize(tx) {
  const parts = [u32(tx.version), u64(tx.inputs.length)];
  for (const i of tx.inputs) parts.push(hbFixed(i.prevTxid, 32), u32(i.vout), lenBytes(hb(i.scriptSig)));
  parts.push(u64(tx.outputs.length));
  for (const o of tx.outputs) parts.push(u64(o.value), hbFixed(o.scriptPubkey, 20));
  parts.push(u32(tx.locktime), serializeApp(tx.app));
  return concatBytes(...parts);
}
function txid(tx) {
  return hx(sha256d(serialize(strippedTx(tx))));
}
function wtxid(tx) {
  return hx(sha256d(serialize(tx)));
}
function treeHash(leaves) {
  if (leaves.length === 0) return sha2562(new Uint8Array(0));
  if (leaves.length === 1) return leaves[0];
  let k = 1;
  while (k * 2 < leaves.length) k *= 2;
  return sha2562(concatBytes(Uint8Array.of(1), treeHash(leaves.slice(0, k)), treeHash(leaves.slice(k))));
}
function sigTreeRootOfEntries(entries) {
  return hx(treeHash(entries.map((e) => sha2562(concatBytes(Uint8Array.of(0), e)))));
}
function sigTreeRoot(txs) {
  return sigTreeRootOfEntries(txs.slice(1).map((tx) => hb(wtxid(tx))));
}
function taggedHash(tag, msg) {
  const t = sha2562(utf8ToBytes(tag));
  return sha2562(concatBytes(t, t, msg));
}
function sighash(tx) {
  return hx(sha256d(taggedHash("CSD_SIG_V1", concatBytes(serialize(strippedTx(tx)), CHAIN_ID_HASH))));
}
var MAX_DEPTH = 256;
var NATIVE_OBJECT_SOURCE = Function.prototype.toString.call(Object);
var isPlainObject = (v) => {
  if (Object.prototype.toString.call(v) !== "[object Object]") return false;
  const p = Object.getPrototypeOf(v);
  if (p === null || p === Object.prototype) return true;
  if (typeof p !== "object" || Object.getPrototypeOf(p) !== null) return false;
  const c = Object.getOwnPropertyDescriptor(p, "constructor")?.value;
  return typeof c === "function" && c.prototype === p && Function.prototype.toString.call(c) === NATIVE_OBJECT_SOURCE;
};
function canonicalJson(v, depth = 0) {
  if (depth > MAX_DEPTH) throw new Error("canonicalJson: max nesting depth exceeded");
  if (typeof v === "function" || typeof v === "symbol") throw new Error(`canonicalJson: a ${typeof v} is not JSON data`);
  if (v === null || typeof v !== "object") {
    if (v === void 0) return "null";
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) if (!(i in v)) throw new Error("canonicalJson: an array hole is not JSON data");
    return "[" + v.map((x) => canonicalJson(x, depth + 1)).join(",") + "]";
  }
  if (!isPlainObject(v)) throw new Error(`canonicalJson: ${Object.prototype.toString.call(v)} is not a plain object`);
  const o = v;
  return "{" + Object.keys(o).sort().filter((k) => o[k] !== void 0).map((k) => JSON.stringify(k) + ":" + canonicalJson(o[k], depth + 1)).join(",") + "}";
}
function payloadHash(content) {
  return "0x" + bytesToHex(sha2562(utf8ToBytes(canonicalJson(content))));
}
var expiryFits = (e) => typeof e === "bigint" ? e >= 0n && e <= BigInt(KEY_RECORD_EXPIRY_MAX) : isHeight(e) && e <= KEY_RECORD_EXPIRY_MAX;
function keyRecordCommitment(tx, keyRecordsFrom) {
  if (!isKeyRecordsFrom(keyRecordsFrom))
    throw new RangeError(`keyRecordCommitment: K ${String(keyRecordsFrom)} must be null or a height from 1 to 2^32 - 1`);
  if (keyRecordsFrom === null || tx.locktime !== keyRecordsFrom) return null;
  return keyRecordShapeCommitment(tx.app);
}
function keyRecordShapeCommitment(app) {
  if (app.type !== "Propose" || app.domain !== KEY_RECORD_DOMAIN || app.uri !== KEY_RECORD_URI || !expiryFits(app.expiresEpoch)) return null;
  return hx(hbFixed(app.payloadHash, 32));
}

// node_modules/@inversealtruism/csd-client/dist/index.js
var exactIntReviver = (_key, value, context) => typeof value === "number" && !Number.isSafeInteger(value) && typeof context?.source === "string" && /^-?\d+$/.test(context.source) ? BigInt(context.source) : value;
function parseJsonExact(text) {
  return JSON.parse(text, exactIntReviver);
}
var DEFAULT_MAX_RESPONSE_BYTES = 4 * MAX_BLOCK_BYTES_PQ;
var ERROR_BODY_MAX_BYTES = 4096;
var ERROR_BODY_WAIT_MS = 1e3;
var LATE = /* @__PURE__ */ Symbol("late");
var DEFAULT_RETRIES = 0;
var finiteOr = (v, dflt) => v !== void 0 && Number.isFinite(v) ? v : dflt;
async function errorBody(r, ms) {
  if (!(ms > 0)) return void 0;
  let timer;
  const late = new Promise((res) => {
    timer = setTimeout(() => res(LATE), ms);
  });
  const within = (p) => {
    p.catch(() => void 0);
    return Promise.race([p, late]);
  };
  const cut = (b) => new TextDecoder().decode(b.subarray(0, ERROR_BODY_MAX_BYTES));
  try {
    const body = r.body;
    if (!body || typeof body.getReader !== "function") {
      const t = await within(r.text());
      return t === LATE ? void 0 : cut(new TextEncoder().encode(t));
    }
    const reader = body.getReader();
    const chunks = [];
    let total = 0;
    while (total < ERROR_BODY_MAX_BYTES) {
      const step = await within(reader.read());
      if (step === LATE) {
        reader.cancel().catch(() => void 0);
        return void 0;
      }
      if (step.done) break;
      if (step.value) {
        chunks.push(step.value);
        total += step.value.length;
      }
    }
    if (total >= ERROR_BODY_MAX_BYTES) reader.cancel().catch(() => void 0);
    const buf = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      buf.set(c, off);
      off += c.length;
    }
    return cut(buf);
  } catch {
    return void 0;
  } finally {
    clearTimeout(timer);
  }
}
async function readCappedText(r, max, tooLarge) {
  if (!Number.isSafeInteger(max) || max < 1) throw new RangeError(`readCappedText: max ${String(max)} is not a safe integer >= 1`);
  const cl = r.headers.get("content-length");
  if (cl && Number(cl) > max) {
    await r.body?.cancel().catch(() => void 0);
    throw tooLarge(cl, false);
  }
  const body = r.body;
  if (!body || typeof body.getReader !== "function") {
    const t = await r.text();
    const byteLen = new TextEncoder().encode(t).length;
    if (byteLen > max) throw tooLarge(String(byteLen), false);
    return t;
  }
  const reader = body.getReader();
  const chunks = [];
  let total = 0;
  for (; ; ) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      total += value.length;
      if (total > max) {
        await reader.cancel().catch(() => void 0);
        throw tooLarge(String(total), true);
      }
      chunks.push(value);
    }
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.length;
  }
  return new TextDecoder().decode(buf);
}
var CsdClient = class {
  base;
  f;
  timeoutMs;
  retries;
  maxBytes;
  parseJson;
  constructor(opts) {
    this.base = opts.baseUrl.replace(/\/+$/, "");
    this.maxBytes = Math.min(Number.MAX_SAFE_INTEGER, Math.max(1, Math.floor(finiteOr(opts.maxResponseBytes, DEFAULT_MAX_RESPONSE_BYTES))));
    this.parseJson = opts.parseJson ?? parseJsonExact;
    const gf = globalThis.fetch;
    this.f = opts.fetch ?? (gf ? gf.bind(globalThis) : gf);
    this.timeoutMs = opts.timeoutMs ?? 1e4;
    this.retries = Math.max(0, Math.floor(finiteOr(opts.retries, DEFAULT_RETRIES)));
    if (!this.f) throw new Error("no fetch available \u2014 pass opts.fetch");
  }
  async req(path, init, opts) {
    const maxRetries = opts?.noRetry ? 0 : this.retries;
    let lastErr;
    for (let attempt = 0; ; attempt++) {
      try {
        const sent = Date.now();
        const r = await this.f(`${this.base}${path}`, { ...init, signal: AbortSignal.timeout(this.timeoutMs) });
        if (r.status >= 500 && attempt < maxRetries) {
          lastErr = new Error(`HTTP ${r.status}`);
        } else if (!r.ok) {
          const body = await errorBody(r, Math.min(ERROR_BODY_WAIT_MS, this.timeoutMs - (Date.now() - sent)));
          const fields = body === void 0 ? { status: r.status } : { status: r.status, body };
          throw Object.assign(new Error(`${init?.method ?? "GET"} ${path} \u2192 HTTP ${r.status}`), { terminal: r.status < 500 }, fields);
        } else return await this.readCapped(r, path);
      } catch (e) {
        if (attempt >= maxRetries || e?.terminal) throw e;
        lastErr = e;
      }
      const cap = Math.min(5e3, 250 * 2 ** attempt);
      await new Promise((res) => setTimeout(res, Math.floor(Math.random() * cap)));
      void lastErr;
    }
  }
  /** The response body as JSON under the byte ceiling `maxResponseBytes` (readCappedText), parsed with `parseJson`. */
  async readCapped(r, path) {
    const max = this.maxBytes;
    return this.parseJson(await readCappedText(r, max, (seen, streamed) => new Error(streamed ? `GET ${path} \u2192 response exceeded ${max} bytes` : `GET ${path} \u2192 response too large (${seen} > ${max} bytes)`)));
  }
  get(path) {
    return this.req(path);
  }
  post(path, body, opts) {
    return this.req(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, opts);
  }
  // The node returns application errors as `{ok:false, err}` with HTTP **200**, so a bare `get()`
  // can't see them. For endpoints whose `{ok:false}` result is useless to the caller (a missing
  // block), surface it as a thrown error: otherwise a beyond-tip/not-found block flows downstream
  // as a malformed object and crashes opaquely (e.g. the light client reading `header.prev`).
  async getOk(path) {
    const j = await this.get(path);
    if (j && j.ok === false) throw new Error(`GET ${path} \u2192 node error: ${j.err ?? "ok:false"}`);
    return j;
  }
  tip() {
    return this.get("/tip");
  }
  health() {
    return this.get("/health");
  }
  blockByHeight(h) {
    return this.getOk(`/block/height/${h}`);
  }
  blockByHash(hash) {
    return this.getOk(`/block/${hash}`);
  }
  tx(id) {
    return this.get(`/tx/${id}`);
  }
  // Default available=true: the node drops only outpoints already spent by a tx in its mempool, so a builder
  // does not pick a pending-spent input; coinbase outputs are not filtered. {available:false} returns every
  // unspent output, pending-spent ones included (e.g. a balance display).
  utxos(addr, opts = {}) {
    return this.get(`/utxos/${addr}${opts.available === false ? "" : "?available=true"}`);
  }
  // getOk: a not-found proposal returns {ok:false}@200; without this the caller reads .domain/.uri off a
  // malformed object instead of seeing the error (audit M6). (tx() deliberately keeps its bare get: its
  // {ok:false} is a documented VALID "not yet in a block" state that waitForTx/verifyInputValues handle.)
  proposal(id) {
    return this.getOk(`/proposal/${id}`);
  }
  proposals(domain, limit = 40) {
    return this.get(`/proposals/${encodeURIComponent(domain)}/${limit}`);
  }
  topDomain(domain, epoch) {
    return this.get(epoch == null ? `/top/${encodeURIComponent(domain)}` : `/top/${encodeURIComponent(domain)}/${epoch}`);
  }
  domains() {
    return this.get("/domains");
  }
  mempool() {
    return this.get("/mempool");
  }
  /**
   * Await a txid reaching `confirmations` (default 1): the submit-then-confirm flow every
   * consumer was hand-rolling. Polls /tx + /tip; resolves {txid, height, confirmations};
   * rejects on timeout (default 10 min: CSD blocks are ~2 min but the live miner is lumpy).
   * A tx that drops OUT of the chain mid-wait (reorg) keeps polling until it re-confirms or
   * times out: never resolves on a stale sighting.
   * The count is `tip.height - tx.height + 1` from the RPC's own /tx and /tip answers, with no PoW
   * or inclusion check, so a lying RPC can over-state it. Gate funds on csd-light, not on this.
   */
  async waitForTx(txid2, opts = {}) {
    const want = Math.max(1, opts.confirmations ?? 1);
    const deadline = Date.now() + (opts.timeoutMs ?? 6e5);
    const poll = Math.max(500, opts.pollMs ?? 5e3);
    for (; ; ) {
      try {
        const t = await this.tx(txid2);
        if (t.ok && t.height != null) {
          const tip = await this.tip();
          const conf = tip.height - t.height + 1;
          if (conf >= want) return { txid: txid2, height: t.height, confirmations: conf };
        }
      } catch {
      }
      if (Date.now() > deadline) throw new Error(`waitForTx ${txid2}: not at ${want} confirmation(s) within ${opts.timeoutMs ?? 6e5}ms`);
      await new Promise((res) => setTimeout(res, poll));
    }
  }
  /**
   * Broadcast a node-JSON tx (from @inversealtruism/csd-tx `txToNodeJson`).
   * ⚠ The node returns `{ok:false, err}` with HTTP 200 on REJECTION, and **`txid` is populated even
   * then** (it's the computed id of the rejected tx). Callers MUST check `.ok`; reading `.txid`
   * alone mistakes a rejected tx for a broadcast one. Use `submitOrThrow` if you want a hard failure.
   */
  submit(nodeJsonTx) {
    return this.post("/tx/submit", { tx: nodeJsonTx }, { noRetry: true });
  }
  /** As `submit`, but throws on node rejection (`ok:false`) instead of returning a misleading txid. */
  async submitOrThrow(nodeJsonTx) {
    const r = await this.submit(nodeJsonTx);
    if (!r.ok) throw new Error(`tx rejected by node: ${r.err ?? "unknown error"}`);
    return r;
  }
  templatePropose(body) {
    return this.post("/tx/template/propose", body);
  }
  templateAttest(body) {
    return this.post("/tx/template/attest", body);
  }
};
function rpcTxToTx(j) {
  const app = j.app.type === "None" ? { type: "None" } : j.app.type === "Propose" ? { type: "Propose", domain: j.app.domain, payloadHash: j.app.payload_hash, uri: j.app.uri, expiresEpoch: j.app.expires_epoch } : { type: "Attest", proposalId: j.app.proposal_id, score: j.app.score, confidence: j.app.confidence };
  return {
    version: j.version,
    locktime: j.locktime,
    app,
    inputs: j.inputs.map((i) => ({ prevTxid: i.prev_txid, vout: i.vout, scriptSig: i.script_sig })),
    outputs: j.outputs.map((o) => ({ value: o.value, scriptPubkey: o.script_pubkey }))
  };
}
function rpcHeaderToHeader(h) {
  return { version: h.version, prev: h.prev, merkle: h.merkle, time: h.time, bits: h.bits, nonce: h.nonce };
}

// node_modules/@inversealtruism/csd-light/dist/index.js
var TARGET_MEMO_CAP = 4096;
var targetMemo = /* @__PURE__ */ new Map();
function bitsToTargetBigInt(bits) {
  const hit = targetMemo.get(bits);
  if (hit !== void 0) return hit;
  const v = targetToBigInt(bitsToTarget(bits));
  if (targetMemo.size >= TARGET_MEMO_CAP) targetMemo.clear();
  targetMemo.set(bits, v);
  return v;
}
var POW_LIMIT_TARGET2 = bitsToTargetBigInt(POW_LIMIT_BITS);
var workMemo = /* @__PURE__ */ new Map();
function powOkMemo(headerHashBE, bits) {
  const target = bitsToTargetBigInt(bits);
  if (target === 0n || target > POW_LIMIT_TARGET2) return false;
  return targetToBigInt(headerHashBE) <= target;
}
function workForBitsMemo(bits) {
  const hit = workMemo.get(bits);
  if (hit !== void 0) return hit;
  const target = bitsToTargetBigInt(bits);
  let v = 0n;
  if (target !== 0n && target <= POW_LIMIT_TARGET2) {
    const w = (1n << 256n) / (target + 1n);
    v = w > MAX_U128 ? MAX_U128 : w;
  }
  if (workMemo.size >= TARGET_MEMO_CAP) workMemo.clear();
  workMemo.set(bits, v);
  return v;
}
function expectedBitsFromWindow(window, height) {
  if (height === 0) return INITIAL_BITS;
  const parent = window[window.length - 1];
  if (!parent) throw new Error(`expectedBits: empty window for height ${height}`);
  if (height < 2) return parent.bits;
  const n = Math.min(LWMA_WINDOW, height);
  if (window.length < n) throw new Error(`expectedBits: short window at height ${height} (have ${window.length}, need ${n})`);
  if (n < 2) return parent.bits;
  const w = window.slice(window.length - n);
  const times = [];
  const targets = [];
  for (const h of w) {
    const tg = bitsToTargetBigInt(h.bits);
    if (tg === 0n) throw new Error("expectedBits: invalid compact bits in window");
    times.push(BigInt(h.time));
    targets.push(tg);
  }
  if (times.length < 2) return parent.bits;
  const m = times.length;
  const t = BigInt(Math.max(TARGET_BLOCK_SECS, 1));
  const maxSolve = BigInt(Math.max(LWMA_SOLVETIME_MAX_FACTOR, 1) * Math.max(TARGET_BLOCK_SECS, 1));
  let weightedSum = 0n, denom = 0n;
  for (let i = 1; i < m; i++) {
    let dt = times[i] - times[i - 1];
    if (dt < 0n) dt = 0n;
    const st = dt < 1n ? 1n : dt > maxSolve ? maxSolve : dt;
    const ww = BigInt(i);
    weightedSum += st * ww;
    denom += ww;
  }
  if (denom === 0n) return parent.bits;
  const avgSolvetime = weightedSum / denom;
  let sumTarget = 0n;
  for (const tg of targets) sumTarget += tg;
  const avgTarget = sumTarget / BigInt(m);
  let nextTarget = avgTarget * avgSolvetime / t;
  if (nextTarget > POW_LIMIT_TARGET2) nextTarget = POW_LIMIT_TARGET2;
  if (nextTarget === 0n || nextTarget >= 1n << 256n) return POW_LIMIT_BITS;
  const bits = targetToBits(bigIntToTarget(nextTarget));
  if (bitsToTargetBigInt(bits) > POW_LIMIT_TARGET2) return POW_LIMIT_BITS;
  return bits;
}
var ADDR = /^0x[0-9a-f]{40}$/;
var HASH = /^0x[0-9a-f]{64}$/;
var BYTES = /^0x(?:[0-9a-f]{2})*$/;
var offForm = (v, form) => typeof v !== "string" || !form.test(v);
function nonCanonicalField(j, id) {
  if (j.txid !== id) return "txid";
  for (const [k, i] of j.inputs.entries()) {
    if (offForm(i.prev_txid, HASH)) return `inputs[${k}].prev_txid`;
    if (offForm(i.script_sig, BYTES)) return `inputs[${k}].script_sig`;
  }
  for (const [k, o] of j.outputs.entries()) if (offForm(o.script_pubkey, ADDR)) return `outputs[${k}].script_pubkey`;
  const app = j.app, type = app.type;
  if (app.type === "Propose") return offForm(app.payload_hash, HASH) ? "app.payload_hash" : null;
  if (app.type === "Attest") return offForm(app.proposal_id, HASH) ? "app.proposal_id" : null;
  return type === "None" ? null : "app.type";
}
function checkPqHeight(h, who) {
  if (!isPqHeight(h)) throw new Error(`${who}: H must be a height above 0 or null, not ${String(h)}`);
}
function coinbaseRuleBreach(txs, height) {
  const cb = txs[0]?.tx;
  if (!cb || cb.inputs.length !== 1 || !isCoinbaseInput(cb.inputs[0])) return "tx 0 is not a coinbase";
  if (cb.version !== 1) return `the coinbase's version is ${cb.version}, not 1`;
  const area = hb(cb.inputs[0].scriptSig);
  if (area.length < COINBASE_FIXED_BYTES_PQ || area.length > MAX_COINBASE_SCRIPTSIG_BYTES_PQ)
    return `the coinbase's signature area is ${area.length} bytes, not ${COINBASE_FIXED_BYTES_PQ} to ${MAX_COINBASE_SCRIPTSIG_BYTES_PQ}`;
  if (hx(area.subarray(0, 8)) !== hx(u64(height))) return "the coinbase's signature area does not start with the block's height";
  if (area[8] !== COINBASE_VERSION_PQ) return `the coinbase's version byte is ${area[8]}, not ${COINBASE_VERSION_PQ}`;
  if (hx(area.subarray(9, COINBASE_FIXED_BYTES_PQ)) !== sigTreeRoot(txs.map((t) => t.tx)))
    return "the coinbase's signature root is not the root of the served transactions";
  return null;
}
function bindBlockTxs(txs, verified, pqHeight = PQ_HEIGHT) {
  checkPqHeight(pqHeight, "bindBlockTxs");
  const h = verified?.height;
  if (!isHeight(h)) return { ok: false, kind: "malformed", reason: `the verified header's height ${String(h)} is not a height` };
  const pq = pqHeight !== null && h >= pqHeight;
  if (pq && verified.header?.version !== HEADER_VERSION_PQ)
    return { ok: false, kind: "malformed", reason: `block ${h}: header version ${String(verified.header?.version)}, and from the fork height it must be ${HEADER_VERSION_PQ}` };
  if (!Array.isArray(txs)) return { ok: false, kind: "malformed", reason: `block ${h}: the body has no tx list` };
  const out = [];
  for (let pos = 0; pos < txs.length; pos++) {
    const j = txs[pos];
    const json = j && typeof j === "object" && !j.app ? { ...j, app: { type: "None" } } : j;
    let tx, id;
    try {
      tx = rpcTxToTx(json);
      id = txid(tx);
    } catch (e) {
      return { ok: false, kind: "malformed", reason: `block ${h}: tx ${pos} does not decode (${e?.message ?? e})` };
    }
    const field = nonCanonicalField(json, id);
    if (field !== null) return { ok: false, kind: "body-mismatch", reason: `block ${h}: tx ${pos} serves ${field} not as the node writes it` };
    out.push({ pos, txid: id, tx, json });
  }
  const ids = out.map((t) => t.txid.toLowerCase());
  if (new Set(ids).size !== ids.length)
    return { ok: false, kind: "duplicate-txid", reason: `block ${h} repeats a txid (a malleated body)` };
  if (merkleRoot(ids).toLowerCase() !== String(verified.header.merkle).toLowerCase())
    return { ok: false, kind: "body-mismatch", reason: `block ${h} does not match its verified merkle root` };
  if (pq) {
    const breach = coinbaseRuleBreach(out, h);
    if (breach !== null) return { ok: false, kind: "body-mismatch", reason: `block ${h}: ${breach}` };
  }
  return { ok: true, txs: out };
}
function bindBlockBody(bodyText, verified, pqHeight = PQ_HEIGHT) {
  checkPqHeight(pqHeight, "bindBlockBody");
  let body;
  try {
    body = parseJsonExact(bodyText);
  } catch (e) {
    return { ok: false, kind: "malformed", reason: `block ${verified.height}: the body is not JSON (${e?.message ?? e})` };
  }
  const b = body;
  if (!b || typeof b !== "object" || b.ok === false) return { ok: false, kind: "malformed", reason: `block ${verified.height}: the node returned no block` };
  return bindBlockTxs(b.txs, verified, pqHeight);
}
var satAddWork = (a, bits) => {
  const s = a + workForBitsMemo(bits);
  return s > MAX_U128 ? MAX_U128 : s;
};
var sameBytes = (a, b) => {
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return false;
  return true;
};
var hash32 = (hex2, what) => {
  const b = hb(hex2);
  if (b.length !== 32) throw new Error(`${what} must be a 32-byte hash`);
  return b;
};
var recordCount = (records) => {
  if (!records.length || records.length % HEADER_BYTES !== 0) throw new Error(`records: ${records.length} bytes is not a whole number of ${HEADER_BYTES}-byte records`);
  return records.length / HEADER_BYTES;
};
function verifyLinkedRecords(records, ends) {
  const { firstHeight } = ends;
  if (!Number.isSafeInteger(firstHeight) || firstHeight < 0) throw new Error(`records: bad firstHeight ${firstHeight}`);
  const n = recordCount(records);
  if (ends.lastHeight !== void 0 && ends.lastHeight - firstHeight + 1 !== n) throw new Error(`records: ${n} records from ${firstHeight} do not end at lastHeight ${ends.lastHeight}`);
  if (ends.firstHash === void 0 && ends.prevHash === void 0) throw new Error("records: firstHash or prevHash is required to bind the first record");
  const firstHash = ends.firstHash === void 0 ? void 0 : hash32(ends.firstHash, "firstHash");
  const lastHash = hash32(ends.lastHash, "lastHash");
  let prev = ends.prevHash === void 0 ? void 0 : hash32(ends.prevHash, "prevHash");
  for (let i = 0; i < n; i++) {
    const rec = records.subarray(i * HEADER_BYTES, (i + 1) * HEADER_BYTES);
    if (prev && !sameBytes(rec.subarray(4, 36), prev)) throw new Error(`records: prev link broken at ${firstHeight + i}`);
    prev = sha256d(rec);
    if (i === 0 && firstHash && !sameBytes(prev, firstHash)) throw new Error(`records: first record at ${firstHeight} does not match firstHash`);
  }
  if (!sameBytes(prev, lastHash)) throw new Error(`records: last record at ${firstHeight + n - 1} does not match lastHash`);
}
function taskYielder() {
  const mc = new MessageChannel();
  let wake;
  mc.port1.onmessage = () => {
    const w = wake;
    wake = void 0;
    w?.();
  };
  return {
    yieldTask: () => new Promise((r) => {
      wake = r;
      mc.port2.postMessage(0);
    }),
    close: () => {
      mc.port1.close();
      mc.port2.close();
    }
  };
}
var LightClient = class _LightClient {
  client;
  provider;
  checkpoints;
  /** Verified header chain. chain[i].height = baseHeight + i. */
  chain = [];
  /** Height of chain[0]: 0 for genesis-start, the seed start for checkpoint-start. */
  baseHeight = 0;
  /** H as given to the constructor, null while unnamed. */
  pqHeight;
  batch;
  /** Whether a real per-height source exists (vs the default provider that can only throw). */
  hasHeaderSource;
  constructor(opts = {}) {
    this.client = opts.client ?? (opts.baseUrl ? new CsdClient({ baseUrl: opts.baseUrl }) : void 0);
    this.batch = opts.headersBatchProvider;
    this.hasHeaderSource = !!(opts.headerProvider ?? this.client);
    this.checkpoints = opts.checkpoints ?? {};
    const h = opts.pqHeight === void 0 ? PQ_HEIGHT : opts.pqHeight;
    checkPqHeight(h, "LightClient");
    this.pqHeight = h;
    this.provider = opts.headerProvider ?? (async (h2) => {
      if (!this.client) throw new Error("LightClient needs a client/baseUrl or a headerProvider");
      const b = await this.client.blockByHeight(h2);
      return { header: rpcHeaderToHeader(b.header), hash: b.hash, txids: b.txs.map((t) => t.txid) };
    });
  }
  get tip() {
    return this.chain[this.chain.length - 1];
  }
  get chainwork() {
    return this.tip?.chainwork ?? 0n;
  }
  /** Whether every header back to genesis was verified (vs trusted from a checkpoint). */
  get fullyVerified() {
    return this.baseHeight === 0;
  }
  at(height) {
    return this.chain[height - this.baseHeight];
  }
  /** The chronological LWMA window (≤ LWMA_WINDOW headers) immediately preceding `height`. */
  windowBefore(height) {
    const startIdx = Math.max(0, height - this.baseHeight - LWMA_WINDOW);
    const endIdx = height - this.baseHeight;
    return this.chain.slice(startIdx, endIdx).map((c) => c.header);
  }
  /** Enforce a pinned checkpoint hash, if one is configured for this height (the only trust anchor). */
  pinCheckpoint(height, hash) {
    const cp = this.checkpoints[height];
    if (cp && cp.toLowerCase() !== hash.toLowerCase()) throw new Error(`checkpoint mismatch at ${height}`);
  }
  /** Sync + VERIFY headers [from..to] from genesis (or contiguous to the current tip). */
  async sync(to, from = this.baseHeight + this.chain.length) {
    if (from !== this.baseHeight + this.chain.length) throw new Error(`non-contiguous sync: tip ${this.baseHeight + this.chain.length - 1}, asked from ${from}`);
    if (this.batch) {
      for (let h = from; h <= to; ) {
        const want = Math.min(512, to - h + 1);
        const rows = await this.batch(h, want);
        if (!rows.length) throw new Error(`batch provider returned no headers at ${h}`);
        for (const r of rows.slice(0, want)) {
          this.ingest(h, r.header, r.hash);
          h++;
        }
      }
    } else {
      for (let h = from; h <= to; h++) {
        const { header, hash } = await this.provider(h);
        this.ingest(h, header, hash);
      }
    }
    if (!this.tip) throw new Error("sync produced no tip");
    return this.tip;
  }
  /** Verify a single header at `height` and append it (full consensus checks). */
  ingest(height, header, claimedHash) {
    return this.append(height, header, claimedHash, false);
  }
  /** ingest, with `stored` choosing the clock bound of a stored header (checkTimeRules). */
  append(height, header, claimedHash, stored) {
    if (height !== this.baseHeight + this.chain.length) throw new Error(`out-of-order ingest at ${height} (tip ${this.baseHeight + this.chain.length - 1})`);
    const vh = this.verifyOne(height, header, this.windowBefore(height), this.at(height - 1), claimedHash, stored);
    this.chain.push(vh);
    return vh;
  }
  /** Whether `height` is under the rules of H. */
  pqAt(height) {
    return this.pqHeight !== null && height >= this.pqHeight;
  }
  /** From H a header's version is exactly HEADER_VERSION_PQ; before H it is not checked. */
  checkVersion(height, header) {
    if (this.pqAt(height) && header.version !== HEADER_VERSION_PQ)
      throw new Error(`header version at ${height} is ${header.version}, and from the fork height ${this.pqHeight} it must be ${HEADER_VERSION_PQ}`);
  }
  /** Pure verification of one header against a window + parent (no mutation). */
  verifyOne(height, header, window, parent, claimedHash, stored = false) {
    const hashBytes = headerHashBytes(header);
    const hash = hx(hashBytes);
    if (claimedHash && claimedHash.toLowerCase() !== hash.toLowerCase()) throw new Error(`header hash mismatch at ${height}`);
    if (height === 0) {
      if (hash.toLowerCase() !== GENESIS_HASH.toLowerCase()) throw new Error(`foreign genesis: ${hash}`);
      if (header.bits !== INITIAL_BITS) throw new Error("genesis bits != INITIAL_BITS");
    } else {
      if (!parent) throw new Error(`no parent context for height ${height}`);
      if (header.prev.toLowerCase() !== parent.hash.toLowerCase()) throw new Error(`broken prev link at ${height}`);
      this.checkVersion(height, header);
      this.checkTimeRules(height, header, window, parent, stored);
      const exp = expectedBitsFromWindow(window, height);
      if (header.bits !== exp) throw new Error(`bad bits at ${height}: header ${header.bits.toString(16)} != LWMA ${exp.toString(16)}`);
    }
    if (!powOkMemo(hashBytes, header.bits)) throw new Error(`invalid PoW at ${height}`);
    this.pinCheckpoint(height, hash);
    return { height, hash, header, chainwork: satAddWork(parent?.chainwork ?? 0n, header.bits) };
  }
  /**
   * Timestamp consensus rules (H3), a faithful port of chain/index.rs + chain/time.rs:
   *   • min spacing:  time ≥ parent.time + MIN_BLOCK_SPACING_SECS
   *   • MTP:          time > median of the last MTP_WINDOW header times ending at parent (inclusive)
   *   • future drift: time ≤ now() + MAX_FUTURE_DRIFT_SECS   (wall-clock, as the node does); from H the bound is
   *                   MAX_FUTURE_DRIFT_SECS_PQ, and a time of exactly parent.time + MIN_BLOCK_SPACING_SECS passes
   *                   whatever the clock says. A `stored` header, checked when it was fresh, keeps MAX_FUTURE_DRIFT_SECS
   *                   at every height, with that exception from H, so a clock set back ten minutes does not fail a
   *                   restore.
   * `window` is the chronological run preceding `height`; its last element IS the parent, so its
   * tail of MTP_WINDOW headers is exactly the node's MTP walk. Without these, a branch's times could run ahead of the
   * clock; with them a branch timed at the LWMA's solvetime clamp, which lowers its difficulty, must fork far enough
   * back to stay within MAX_FUTURE_DRIFT_SECS (README.md).
   *
   * Edge (safe-direction): right after a checkpoint seed shorter than MTP_WINDOW, the available window
   * can be shorter than the node's full MTP walk (which would reach below baseHeight). A truncated
   * median over ascending times is ≥ the node's, so the `time > mtp` gate is only ever STRICTER here:
   * it can reject a header the node accepts, never accept one the node rejects. The standard API
   * (`syncFromCheckpoint`, context = LWMA_WINDOW = 45 ≥ MTP_WINDOW) always supplies a full window.
   */
  checkTimeRules(height, header, window, parent, stored) {
    const time = Number(header.time);
    const minAllowed = Number(parent.header.time) + MIN_BLOCK_SPACING_SECS;
    if (time < minAllowed) throw new Error(`time too early at ${height}: ${time} < parent+${MIN_BLOCK_SPACING_SECS} (${minAllowed})`);
    const recent = window.slice(Math.max(0, window.length - MTP_WINDOW)).map((h) => Number(h.time)).sort((a, b) => a - b);
    const mtp = recent.length ? recent[Math.floor(recent.length / 2)] : 0;
    if (time <= mtp) throw new Error(`time <= MTP at ${height}: ${time} <= ${mtp}`);
    const pq = this.pqAt(height);
    const drift = pq && !stored ? MAX_FUTURE_DRIFT_SECS_PQ : MAX_FUTURE_DRIFT_SECS;
    const maxAllowed = Math.floor(Date.now() / 1e3) + drift;
    if (time > maxAllowed && !(pq && time === minAllowed)) throw new Error(`time too far in future at ${height}: ${time} > now+${drift}`);
  }
  /**
   * Seed a TRUSTED, contiguous header run ending at a pinned checkpoint, so forward sync needs
   * only a small window, not a 27k-block genesis fetch. The seed is the trust anchor (PoW links
   * are still spot-checked, but seed bits aren't LWMA-re-derived; that's the explicit trade for
   * not syncing from genesis). chainwork becomes RELATIVE to the seed. `checkpointHash` MUST match
   * the last seeded header. That match is checked once, here: the seeded top is not pinned unless
   * `checkpoints` lists its height, so without that entry `tryReorg` replaces it with a branch forking
   * below it that carries more work than the chain it replaces.
   */
  seedTrusted(seed, checkpointHash) {
    if (this.chain.length) throw new Error("seedTrusted must be called on a fresh client");
    if (!seed.length) throw new Error("empty seed");
    this.baseHeight = seed[0].height;
    let prevHash = null;
    for (let i = 0; i < seed.length; i++) {
      const s = seed[i];
      if (s.height !== this.baseHeight + i) throw new Error("seed not contiguous");
      const hashBytes = headerHashBytes(s.header);
      const hash = hx(hashBytes);
      if (s.hash && s.hash.toLowerCase() !== hash.toLowerCase()) throw new Error(`seed header hash mismatch at ${s.height}`);
      if (prevHash && s.header.prev.toLowerCase() !== prevHash.toLowerCase()) throw new Error(`seed prev link broken at ${s.height}`);
      this.checkVersion(s.height, s.header);
      if (!powOkMemo(hashBytes, s.header.bits)) throw new Error(`seed PoW invalid at ${s.height}`);
      this.pinCheckpoint(s.height, hash);
      this.chain.push({ height: s.height, hash, header: s.header, chainwork: satAddWork(this.chain[i - 1]?.chainwork ?? 0n, s.header.bits), trusted: true });
      prevHash = hash;
    }
    if (this.tip.hash.toLowerCase() !== checkpointHash.toLowerCase()) throw new Error(`checkpoint hash mismatch: seeded tip ${this.tip.hash} != ${checkpointHash}`);
  }
  /** Fetch + seed the LWMA window ending at `checkpointHeight`, asserting its hash, then ready to sync forward. */
  async syncFromCheckpoint(checkpointHeight, checkpointHash, context = LWMA_WINDOW) {
    const ctx = Math.min(context, LWMA_WINDOW);
    const start = Math.max(0, checkpointHeight - ctx);
    let seed = [];
    if (this.batch) {
      try {
        for (let h = start; h <= checkpointHeight; ) {
          const want = Math.min(512, checkpointHeight - h + 1);
          const rows = await this.batch(h, want);
          if (!rows.length) throw new Error(`batch provider returned no headers at ${h}`);
          for (const r of rows.slice(0, want)) {
            seed.push({ height: h, header: r.header, hash: r.hash });
            h++;
          }
        }
      } catch (e) {
        if (!this.hasHeaderSource) throw e;
        seed = [];
      }
    }
    if (!seed.length) {
      for (let h = start; h <= checkpointHeight; h++) {
        const { header, hash } = await this.provider(h);
        seed.push({ height: h, header, hash });
      }
    }
    this.seedTrusted(seed, checkpointHash);
  }
  /**
   * Offer a competing branch (contiguous headers starting one above a common ancestor we hold).
   * Verifies it from the ancestor; if its cumulative chainwork EXCEEDS our current tip, we roll
   * back to the ancestor and adopt it (max-work rule). Otherwise we keep our chain.
   * A header of the branch at a height in `checkpoints` must match it, so a branch through a checkpoint
   * is refused. A branch that ends below a checkpoint never meets it and is adopted on work alone: a
   * reorg below a checkpoint needs more work than the whole chain it replaces, the blocks above the
   * checkpoint included. A seeded top not listed in `checkpoints` is no checkpoint here.
   */
  tryReorg(alt) {
    if (!alt.length) return { adopted: false, reason: "empty branch" };
    const ancestorHeight = alt[0].height - 1;
    const ancestor = this.at(ancestorHeight);
    if (!ancestor) return { adopted: false, reason: `no common ancestor at ${ancestorHeight}` };
    const verified = [];
    let prev = ancestor;
    const baseWindow = this.windowBefore(ancestorHeight + 1);
    const window = [...baseWindow];
    for (let i = 0; i < alt.length; i++) {
      const a = alt[i];
      if (a.height !== ancestorHeight + 1 + i) return { adopted: false, reason: "alt not contiguous" };
      let vh;
      try {
        vh = this.verifyOne(a.height, a.header, window, prev, a.hash);
      } catch (e) {
        return { adopted: false, reason: `alt invalid at ${a.height}: ${e?.message}` };
      }
      verified.push(vh);
      prev = vh;
      window.push(a.header);
      if (window.length > LWMA_WINDOW) window.shift();
    }
    const altTip = verified[verified.length - 1];
    if (altTip.chainwork <= this.chainwork) return { adopted: false, reason: `alt work ${altTip.chainwork} \u2264 current ${this.chainwork}` };
    const rolledBack = this.baseHeight + this.chain.length - 1 - ancestorHeight;
    this.chain.length = ancestorHeight - this.baseHeight + 1;
    for (const v of verified) this.chain.push(v);
    return { adopted: true, rolledBack, newTip: altTip.height };
  }
  /**
   * Verify a tx's inclusion against a verified header, through the block bind (bind.ts): every txid re-derived
   * from its body, no repeated txid, the set hashing to the verified merkle root. On success it surfaces the
   * proven body (`tx`) and, for a Propose, its committed `appPayloadHash`, so a caller binds an offer to the
   * on-chain commitment rather than a served `/proposal`. The body's scriptSigs are not committed by the txid.
   */
  async verifyTxInclusion(txidHex) {
    if (!this.client) return { trustLevel: "rpc-trusted", included: false, reason: "no client for proof fetch" };
    const t = await this.client.tx(txidHex);
    if (!t.ok || t.height == null) return { trustLevel: "rpc-trusted", included: false, reason: "tx not in a block (mempool/unknown)" };
    const height = t.height;
    let tipHeight = this.baseHeight + this.chain.length - 1;
    if (height < this.baseHeight) return { trustLevel: "rpc-trusted", included: false, reason: `tx below the synced base (${this.baseHeight})` };
    if (height > tipHeight) {
      const gap = height - tipHeight;
      if (gap > 256) return { trustLevel: "rpc-trusted", included: false, reason: `tx at ${height} is ${gap} blocks beyond tip; sync(${height}) first` };
      await this.sync(height);
      tipHeight = this.baseHeight + this.chain.length - 1;
    }
    const verified = this.at(height);
    if (!verified) return { trustLevel: "rpc-trusted", included: false, reason: "could not verify the containing header" };
    const b = await this.client.blockByHeight(height);
    const bound = bindBlockTxs(b.txs, verified, this.pqHeight);
    if (!bound.ok) return { trustLevel: "rpc-trusted", included: false, reason: bound.reason };
    const hit = bound.txs.find((t2) => t2.txid.toLowerCase() === txidHex.toLowerCase());
    if (!hit) return { trustLevel: "rpc-trusted", included: false, reason: "tx body not found in block (or re-derived txid mismatch)" };
    const provenTx = hit.json;
    const appPayloadHash = provenTx.app.type === "Propose" ? provenTx.app.payload_hash : void 0;
    return { trustLevel: "verified-inclusion", included: true, blockHeight: height, confirmations: tipHeight - height + 1, tx: provenTx, appPayloadHash };
  }
  /**
   * Balance for an address. HONEST: `rpc-trusted`; a header chain cannot prove an output is still
   * unspent (no UTXO commitment). A future Neutrino-style scan would yield `trustLevel:'scanned'`.
   */
  async balance(addr) {
    if (!this.client) throw new Error("no client");
    const u = await this.client.utxos(addr);
    return { confirmed: u.confirmed_balance, trustLevel: "rpc-trusted", note: "balance is RPC-trusted; a header chain cannot prove non-spend (no UTXO commitment)" };
  }
  /**
   * Serialize the verified chain for persistence. A long-lived consumer (wallet, bridge differ)
   * snapshots on shutdown and `fromSnapshot`s on boot instead of re-fetching FULL BLOCK BODIES
   * for the whole window every restart (the default provider's per-header cost). Headers only:
   * tiny (≈100 bytes/height as JSON).
   */
  toSnapshot() {
    return {
      v: 1,
      baseHeight: this.baseHeight,
      headers: this.chain.map((c) => ({ height: c.height, hash: c.hash, header: c.header, chainwork: c.chainwork.toString(), trusted: c.trusted ?? false }))
    };
  }
  /** Serialized records for heights [fromHeight .. tip], 84 bytes each; empty when fromHeight is above the tip. */
  toRecords(fromHeight) {
    if (!Number.isSafeInteger(fromHeight) || fromHeight < this.baseHeight) throw new Error(`toRecords: ${fromHeight} is below the held base ${this.baseHeight}`);
    const rows = this.chain.slice(fromHeight - this.baseHeight);
    const out = new Uint8Array(rows.length * HEADER_BYTES);
    rows.forEach((r, i) => out.set(serializeHeader(r.header), i * HEADER_BYTES));
    return out;
  }
  /**
   * Restore from a snapshot. The load RE-VERIFIES: hash recomputation, prev links, timestamp
   * rules, PoW on every header, AND `bits` re-derived from the LWMA window for every NON-trusted
   * (forward-synced) header, exactly as the live `sync`/`verifyOne` path accepted it. Only the
   * original seed window (`trusted`) skips the time/LWMA re-derivation, the same posture
   * `seedTrusted` allows for the checkpoint trade. A checkpoint-configured client additionally
   * refuses ANY snapshot, genesis-rooted included, unless a pinned checkpoint COVERS the whole
   * trusted seed prefix: `baseHeight + LWMA_WINDOW - 1 <= cp <= last` for some configured `cp`
   * (see the containment block for why, and for what it means for a genesis-rooted file).
   * Without that, a poisoned snapshot could place forged min-difficulty headers inside the
   * LWMA-skipping prefix and restore them as verified (grindable at POW_LIMIT). With it, a
   * localStorage-poisoned snapshot is REJECTED here, not restored as verified. chainwork is
   * recomputed, never read from the file.
   */
  /** Shared restore setup (containment + baseHeight normalisation) for fromSnapshot /
      fromSnapshotAsync: one copy, so the two entry points can never drift on the anchor rules. */
  static prepareRestore(s, opts) {
    if (s.v !== 1 || !Array.isArray(s.headers) || !s.headers.length) throw new Error("bad snapshot");
    const lc2 = new _LightClient(opts);
    const baseHeight = Number(s.baseHeight);
    if (!Number.isSafeInteger(baseHeight) || baseHeight < 0) throw new Error(`snapshot bad baseHeight: ${baseHeight}`);
    const pinnedHeights = Object.keys(lc2.checkpoints).map(Number);
    if (pinnedHeights.length) {
      const last = baseHeight + s.headers.length - 1;
      const anchored = pinnedHeights.some((cp) => baseHeight + LWMA_WINDOW - 1 <= cp && cp <= last);
      if (!anchored) {
        throw new Error(`snapshot not anchored: no checkpoint in [${baseHeight + LWMA_WINDOW - 1}..${last}] to cover the trusted seed prefix`);
      }
    }
    lc2.baseHeight = baseHeight;
    return { lc: lc2, baseHeight };
  }
  /** The per-header restore step, shared VERBATIM by fromSnapshot (sync) and fromSnapshotAsync
      (chunked): a second verifier copy could drift (S5-a). Carries (prevHash, work) across. */
  static restoreOne(lc2, baseHeight, e, i, prevHash, work) {
    const height = Number(e.height);
    if (!Number.isSafeInteger(height) || height < 0) throw new Error(`snapshot bad height at index ${i}: ${height}`);
    if (height !== baseHeight + i) throw new Error(`snapshot not contiguous at ${height}`);
    const hashBytes = headerHashBytes(e.header);
    const hash = hx(hashBytes);
    if (hash.toLowerCase() !== e.hash.toLowerCase()) throw new Error(`snapshot hash mismatch at ${height}`);
    if (i === 0 && baseHeight === 0) {
      if (hash.toLowerCase() !== GENESIS_HASH.toLowerCase()) throw new Error(`snapshot foreign genesis: ${hash}`);
      if (e.header.bits !== INITIAL_BITS) throw new Error("snapshot genesis bits != INITIAL_BITS");
    }
    if (prevHash && e.header.prev.toLowerCase() !== prevHash) throw new Error(`snapshot prev link broken at ${height}`);
    lc2.checkVersion(height, e.header);
    const fullWindowAvailable = baseHeight === 0 || height - baseHeight >= LWMA_WINDOW;
    if (height > 0 && (!e.trusted || fullWindowAvailable)) {
      const window = lc2.windowBefore(height);
      const parent = lc2.chain[i - 1];
      if (parent) lc2.checkTimeRules(height, e.header, window, parent, true);
      const exp = expectedBitsFromWindow(window, height);
      if (e.header.bits !== exp) throw new Error(`snapshot bad bits at ${height}: ${e.header.bits.toString(16)} != LWMA ${exp.toString(16)}`);
    }
    if (!powOkMemo(hashBytes, e.header.bits)) throw new Error(`snapshot PoW invalid at ${height}`);
    lc2.pinCheckpoint(height, hash);
    work = satAddWork(work, e.header.bits);
    lc2.chain.push({ height, hash, header: e.header, chainwork: work, ...e.trusted ? { trusted: true } : {} });
    return { prevHash: hash.toLowerCase(), work };
  }
  static fromSnapshot(s, opts = {}) {
    const { lc: lc2, baseHeight } = _LightClient.prepareRestore(s, opts);
    let prevHash = null, work = 0n;
    for (let i = 0; i < s.headers.length; i++) {
      const r = _LightClient.restoreOne(lc2, baseHeight, s.headers[i], i, prevHash, work);
      prevHash = r.prevHash;
      work = r.work;
    }
    return lc2;
  }
  /** S5-a (register Phase 4, 2026-09-12): the CHUNKED async restore, the IDENTICAL per-header
      verification (restoreOne, shared with the sync path), but yields to the event loop every
      `chunk` headers so a long snapshot restore doesn't freeze the MV3 UI thread on slow hardware.
      The consumer view stays atomic: the wallet holds the PROMISE (`_spvSrc`) and only the resolved
      client is ever read. The checkpoint is NEVER bumped and the rejection semantics are unchanged
      (a hostile snapshot is still refused whole; the throw just happens at a later await). */
  static async fromSnapshotAsync(s, opts = {}, chunk = 2e3) {
    const { lc: lc2, baseHeight } = _LightClient.prepareRestore(s, opts);
    let prevHash = null, work = 0n;
    for (let i = 0; i < s.headers.length; i++) {
      const r = _LightClient.restoreOne(lc2, baseHeight, s.headers[i], i, prevHash, work);
      prevHash = r.prevHash;
      work = r.work;
      if (i % chunk === chunk - 1) await new Promise((res) => setTimeout(res, 0));
    }
    return lc2;
  }
  /**
   * Builds a client from stored records contiguous from `firstHeight`. Records up to `anchorHeight`
   * (LWMA_WINDOW or LWMA_WINDOW + 1 of them, a full window for the first ingest) go through `seedTrusted` against `opts.checkpoints[anchorHeight]`,
   * which must be configured; a seed failure throws. Records above go through `ingest` (the wall-clock
   * drift bound included), and the first that fails stops the restore: the client keeps the records
   * below it and `failed` names it. `at.stored: true` says the records were verified when fresh (a
   * wallet's own store): their clock bound is then the stored one of checkTimeRules, MAX_FUTURE_DRIFT_SECS
   * at every height; without it, records at or above H are held to the bound of a fresh header.
   */
  static async fromRecords(records, at, opts = {}, yieldEvery = 512) {
    const n = recordCount(records);
    const { firstHeight, anchorHeight } = at;
    const seedLen = anchorHeight - firstHeight + 1;
    if (!Number.isSafeInteger(firstHeight) || firstHeight < 0 || !Number.isSafeInteger(anchorHeight) || seedLen > n || seedLen < LWMA_WINDOW || seedLen > LWMA_WINDOW + 1) {
      throw new Error(`fromRecords: the seed from ${firstHeight} to anchor ${anchorHeight} must be ${LWMA_WINDOW} or ${LWMA_WINDOW + 1} of the ${n} records`);
    }
    if (!Number.isSafeInteger(yieldEvery) || yieldEvery < 1) throw new Error(`fromRecords: yieldEvery must be a positive integer, got ${yieldEvery}`);
    const lc2 = new _LightClient(opts);
    const anchorHash = lc2.checkpoints[anchorHeight];
    if (!anchorHash) throw new Error(`fromRecords: no checkpoint configured at anchor ${anchorHeight}`);
    const rec = (i) => deserializeHeader(records.subarray(i * HEADER_BYTES, (i + 1) * HEADER_BYTES));
    lc2.seedTrusted(Array.from({ length: seedLen }, (_, i) => ({ height: firstHeight + i, header: rec(i) })), anchorHash);
    const { yieldTask, close } = taskYielder();
    try {
      for (let i = seedLen; i < n; i++) {
        try {
          lc2.append(firstHeight + i, rec(i), void 0, at.stored === true);
        } catch (e) {
          return { client: lc2, failed: { height: firstHeight + i, reason: e instanceof Error ? e.message : String(e) } };
        }
        if ((i - seedLen) % yieldEvery === yieldEvery - 1) await yieldTask();
      }
    } finally {
      close();
    }
    return { client: lc2 };
  }
};

// node_modules/@noble/hashes/esm/hmac.js
var HMAC = class extends Hash {
  constructor(hash, _key) {
    super();
    this.finished = false;
    this.destroyed = false;
    ahash(hash);
    const key = toBytes(_key);
    this.iHash = hash.create();
    if (typeof this.iHash.update !== "function")
      throw new Error("Expected instance of class which extends utils.Hash");
    this.blockLen = this.iHash.blockLen;
    this.outputLen = this.iHash.outputLen;
    const blockLen = this.blockLen;
    const pad = new Uint8Array(blockLen);
    pad.set(key.length > blockLen ? hash.create().update(key).digest() : key);
    for (let i = 0; i < pad.length; i++)
      pad[i] ^= 54;
    this.iHash.update(pad);
    this.oHash = hash.create();
    for (let i = 0; i < pad.length; i++)
      pad[i] ^= 54 ^ 92;
    this.oHash.update(pad);
    clean(pad);
  }
  update(buf) {
    aexists(this);
    this.iHash.update(buf);
    return this;
  }
  digestInto(out) {
    aexists(this);
    abytes(out, this.outputLen);
    this.finished = true;
    this.iHash.digestInto(out);
    this.oHash.update(out);
    this.oHash.digestInto(out);
    this.destroy();
  }
  digest() {
    const out = new Uint8Array(this.oHash.outputLen);
    this.digestInto(out);
    return out;
  }
  _cloneInto(to) {
    to || (to = Object.create(Object.getPrototypeOf(this), {}));
    const { oHash, iHash, finished, destroyed, blockLen, outputLen } = this;
    to = to;
    to.finished = finished;
    to.destroyed = destroyed;
    to.blockLen = blockLen;
    to.outputLen = outputLen;
    to.oHash = oHash._cloneInto(to.oHash);
    to.iHash = iHash._cloneInto(to.iHash);
    return to;
  }
  clone() {
    return this._cloneInto();
  }
  destroy() {
    this.destroyed = true;
    this.oHash.destroy();
    this.iHash.destroy();
  }
};
var hmac = (hash, key, message) => new HMAC(hash, key).update(message).digest();
hmac.create = (hash, key) => new HMAC(hash, key);

// node_modules/@noble/curves/esm/utils.js
var _0n = /* @__PURE__ */ BigInt(0);
var _1n = /* @__PURE__ */ BigInt(1);
function _abool2(value, title = "") {
  if (typeof value !== "boolean") {
    const prefix = title && `"${title}"`;
    throw new Error(prefix + "expected boolean, got type=" + typeof value);
  }
  return value;
}
function _abytes2(value, length, title = "") {
  const bytes = isBytes(value);
  const len = value?.length;
  const needsLen = length !== void 0;
  if (!bytes || needsLen && len !== length) {
    const prefix = title && `"${title}" `;
    const ofLen = needsLen ? ` of length ${length}` : "";
    const got = bytes ? `length=${len}` : `type=${typeof value}`;
    throw new Error(prefix + "expected Uint8Array" + ofLen + ", got " + got);
  }
  return value;
}
function numberToHexUnpadded(num) {
  const hex2 = num.toString(16);
  return hex2.length & 1 ? "0" + hex2 : hex2;
}
function hexToNumber(hex2) {
  if (typeof hex2 !== "string")
    throw new Error("hex string expected, got " + typeof hex2);
  return hex2 === "" ? _0n : BigInt("0x" + hex2);
}
function bytesToNumberBE(bytes) {
  return hexToNumber(bytesToHex(bytes));
}
function bytesToNumberLE(bytes) {
  abytes(bytes);
  return hexToNumber(bytesToHex(Uint8Array.from(bytes).reverse()));
}
function numberToBytesBE(n, len) {
  return hexToBytes(n.toString(16).padStart(len * 2, "0"));
}
function numberToBytesLE(n, len) {
  return numberToBytesBE(n, len).reverse();
}
function ensureBytes(title, hex2, expectedLength) {
  let res;
  if (typeof hex2 === "string") {
    try {
      res = hexToBytes(hex2);
    } catch (e) {
      throw new Error(title + " must be hex string or Uint8Array, cause: " + e);
    }
  } else if (isBytes(hex2)) {
    res = Uint8Array.from(hex2);
  } else {
    throw new Error(title + " must be hex string or Uint8Array");
  }
  const len = res.length;
  if (typeof expectedLength === "number" && len !== expectedLength)
    throw new Error(title + " of length " + expectedLength + " expected, got " + len);
  return res;
}
var isPosBig = (n) => typeof n === "bigint" && _0n <= n;
function inRange(n, min, max) {
  return isPosBig(n) && isPosBig(min) && isPosBig(max) && min <= n && n < max;
}
function aInRange(title, n, min, max) {
  if (!inRange(n, min, max))
    throw new Error("expected valid " + title + ": " + min + " <= n < " + max + ", got " + n);
}
function bitLen(n) {
  let len;
  for (len = 0; n > _0n; n >>= _1n, len += 1)
    ;
  return len;
}
var bitMask = (n) => (_1n << BigInt(n)) - _1n;
function createHmacDrbg(hashLen, qByteLen, hmacFn) {
  if (typeof hashLen !== "number" || hashLen < 2)
    throw new Error("hashLen must be a number");
  if (typeof qByteLen !== "number" || qByteLen < 2)
    throw new Error("qByteLen must be a number");
  if (typeof hmacFn !== "function")
    throw new Error("hmacFn must be a function");
  const u8n = (len) => new Uint8Array(len);
  const u8of = (byte) => Uint8Array.of(byte);
  let v = u8n(hashLen);
  let k = u8n(hashLen);
  let i = 0;
  const reset = () => {
    v.fill(1);
    k.fill(0);
    i = 0;
  };
  const h = (...b) => hmacFn(k, v, ...b);
  const reseed = (seed = u8n(0)) => {
    k = h(u8of(0), seed);
    v = h();
    if (seed.length === 0)
      return;
    k = h(u8of(1), seed);
    v = h();
  };
  const gen = () => {
    if (i++ >= 1e3)
      throw new Error("drbg: tried 1000 values");
    let len = 0;
    const out = [];
    while (len < qByteLen) {
      v = h();
      const sl = v.slice();
      out.push(sl);
      len += v.length;
    }
    return concatBytes(...out);
  };
  const genUntil = (seed, pred) => {
    reset();
    reseed(seed);
    let res = void 0;
    while (!(res = pred(gen())))
      reseed();
    reset();
    return res;
  };
  return genUntil;
}
function _validateObject(object, fields, optFields = {}) {
  if (!object || typeof object !== "object")
    throw new Error("expected valid options object");
  function checkField(fieldName, expectedType, isOpt) {
    const val = object[fieldName];
    if (isOpt && val === void 0)
      return;
    const current = typeof val;
    if (current !== expectedType || val === null)
      throw new Error(`param "${fieldName}" is invalid: expected ${expectedType}, got ${current}`);
  }
  Object.entries(fields).forEach(([k, v]) => checkField(k, v, false));
  Object.entries(optFields).forEach(([k, v]) => checkField(k, v, true));
}
function memoized(fn) {
  const map = /* @__PURE__ */ new WeakMap();
  return (arg, ...args) => {
    const val = map.get(arg);
    if (val !== void 0)
      return val;
    const computed = fn(arg, ...args);
    map.set(arg, computed);
    return computed;
  };
}

// node_modules/@noble/curves/esm/abstract/modular.js
var _0n2 = BigInt(0);
var _1n2 = BigInt(1);
var _2n = /* @__PURE__ */ BigInt(2);
var _3n = /* @__PURE__ */ BigInt(3);
var _4n = /* @__PURE__ */ BigInt(4);
var _5n = /* @__PURE__ */ BigInt(5);
var _7n = /* @__PURE__ */ BigInt(7);
var _8n = /* @__PURE__ */ BigInt(8);
var _9n = /* @__PURE__ */ BigInt(9);
var _16n = /* @__PURE__ */ BigInt(16);
function mod(a, b) {
  const result = a % b;
  return result >= _0n2 ? result : b + result;
}
function pow2(x, power, modulo) {
  let res = x;
  while (power-- > _0n2) {
    res *= res;
    res %= modulo;
  }
  return res;
}
function invert(number, modulo) {
  if (number === _0n2)
    throw new Error("invert: expected non-zero number");
  if (modulo <= _0n2)
    throw new Error("invert: expected positive modulus, got " + modulo);
  let a = mod(number, modulo);
  let b = modulo;
  let x = _0n2, y = _1n2, u = _1n2, v = _0n2;
  while (a !== _0n2) {
    const q = b / a;
    const r = b % a;
    const m = x - u * q;
    const n = y - v * q;
    b = a, a = r, x = u, y = v, u = m, v = n;
  }
  const gcd = b;
  if (gcd !== _1n2)
    throw new Error("invert: does not exist");
  return mod(x, modulo);
}
function assertIsSquare(Fp, root, n) {
  if (!Fp.eql(Fp.sqr(root), n))
    throw new Error("Cannot find square root");
}
function sqrt3mod4(Fp, n) {
  const p1div4 = (Fp.ORDER + _1n2) / _4n;
  const root = Fp.pow(n, p1div4);
  assertIsSquare(Fp, root, n);
  return root;
}
function sqrt5mod8(Fp, n) {
  const p5div8 = (Fp.ORDER - _5n) / _8n;
  const n2 = Fp.mul(n, _2n);
  const v = Fp.pow(n2, p5div8);
  const nv = Fp.mul(n, v);
  const i = Fp.mul(Fp.mul(nv, _2n), v);
  const root = Fp.mul(nv, Fp.sub(i, Fp.ONE));
  assertIsSquare(Fp, root, n);
  return root;
}
function sqrt9mod16(P) {
  const Fp_ = Field(P);
  const tn = tonelliShanks(P);
  const c1 = tn(Fp_, Fp_.neg(Fp_.ONE));
  const c2 = tn(Fp_, c1);
  const c3 = tn(Fp_, Fp_.neg(c1));
  const c4 = (P + _7n) / _16n;
  return (Fp, n) => {
    let tv1 = Fp.pow(n, c4);
    let tv2 = Fp.mul(tv1, c1);
    const tv3 = Fp.mul(tv1, c2);
    const tv4 = Fp.mul(tv1, c3);
    const e1 = Fp.eql(Fp.sqr(tv2), n);
    const e2 = Fp.eql(Fp.sqr(tv3), n);
    tv1 = Fp.cmov(tv1, tv2, e1);
    tv2 = Fp.cmov(tv4, tv3, e2);
    const e3 = Fp.eql(Fp.sqr(tv2), n);
    const root = Fp.cmov(tv1, tv2, e3);
    assertIsSquare(Fp, root, n);
    return root;
  };
}
function tonelliShanks(P) {
  if (P < _3n)
    throw new Error("sqrt is not defined for small field");
  let Q = P - _1n2;
  let S = 0;
  while (Q % _2n === _0n2) {
    Q /= _2n;
    S++;
  }
  let Z = _2n;
  const _Fp = Field(P);
  while (FpLegendre(_Fp, Z) === 1) {
    if (Z++ > 1e3)
      throw new Error("Cannot find square root: probably non-prime P");
  }
  if (S === 1)
    return sqrt3mod4;
  let cc = _Fp.pow(Z, Q);
  const Q1div2 = (Q + _1n2) / _2n;
  return function tonelliSlow(Fp, n) {
    if (Fp.is0(n))
      return n;
    if (FpLegendre(Fp, n) !== 1)
      throw new Error("Cannot find square root");
    let M = S;
    let c = Fp.mul(Fp.ONE, cc);
    let t = Fp.pow(n, Q);
    let R = Fp.pow(n, Q1div2);
    while (!Fp.eql(t, Fp.ONE)) {
      if (Fp.is0(t))
        return Fp.ZERO;
      let i = 1;
      let t_tmp = Fp.sqr(t);
      while (!Fp.eql(t_tmp, Fp.ONE)) {
        i++;
        t_tmp = Fp.sqr(t_tmp);
        if (i === M)
          throw new Error("Cannot find square root");
      }
      const exponent = _1n2 << BigInt(M - i - 1);
      const b = Fp.pow(c, exponent);
      M = i;
      c = Fp.sqr(b);
      t = Fp.mul(t, c);
      R = Fp.mul(R, b);
    }
    return R;
  };
}
function FpSqrt(P) {
  if (P % _4n === _3n)
    return sqrt3mod4;
  if (P % _8n === _5n)
    return sqrt5mod8;
  if (P % _16n === _9n)
    return sqrt9mod16(P);
  return tonelliShanks(P);
}
var FIELD_FIELDS = [
  "create",
  "isValid",
  "is0",
  "neg",
  "inv",
  "sqrt",
  "sqr",
  "eql",
  "add",
  "sub",
  "mul",
  "pow",
  "div",
  "addN",
  "subN",
  "mulN",
  "sqrN"
];
function validateField(field) {
  const initial = {
    ORDER: "bigint",
    MASK: "bigint",
    BYTES: "number",
    BITS: "number"
  };
  const opts = FIELD_FIELDS.reduce((map, val) => {
    map[val] = "function";
    return map;
  }, initial);
  _validateObject(field, opts);
  return field;
}
function FpPow(Fp, num, power) {
  if (power < _0n2)
    throw new Error("invalid exponent, negatives unsupported");
  if (power === _0n2)
    return Fp.ONE;
  if (power === _1n2)
    return num;
  let p = Fp.ONE;
  let d = num;
  while (power > _0n2) {
    if (power & _1n2)
      p = Fp.mul(p, d);
    d = Fp.sqr(d);
    power >>= _1n2;
  }
  return p;
}
function FpInvertBatch(Fp, nums, passZero = false) {
  const inverted = new Array(nums.length).fill(passZero ? Fp.ZERO : void 0);
  const multipliedAcc = nums.reduce((acc, num, i) => {
    if (Fp.is0(num))
      return acc;
    inverted[i] = acc;
    return Fp.mul(acc, num);
  }, Fp.ONE);
  const invertedAcc = Fp.inv(multipliedAcc);
  nums.reduceRight((acc, num, i) => {
    if (Fp.is0(num))
      return acc;
    inverted[i] = Fp.mul(acc, inverted[i]);
    return Fp.mul(acc, num);
  }, invertedAcc);
  return inverted;
}
function FpLegendre(Fp, n) {
  const p1mod2 = (Fp.ORDER - _1n2) / _2n;
  const powered = Fp.pow(n, p1mod2);
  const yes = Fp.eql(powered, Fp.ONE);
  const zero = Fp.eql(powered, Fp.ZERO);
  const no = Fp.eql(powered, Fp.neg(Fp.ONE));
  if (!yes && !zero && !no)
    throw new Error("invalid Legendre symbol result");
  return yes ? 1 : zero ? 0 : -1;
}
function nLength(n, nBitLength) {
  if (nBitLength !== void 0)
    anumber(nBitLength);
  const _nBitLength = nBitLength !== void 0 ? nBitLength : n.toString(2).length;
  const nByteLength = Math.ceil(_nBitLength / 8);
  return { nBitLength: _nBitLength, nByteLength };
}
function Field(ORDER, bitLenOrOpts, isLE = false, opts = {}) {
  if (ORDER <= _0n2)
    throw new Error("invalid field: expected ORDER > 0, got " + ORDER);
  let _nbitLength = void 0;
  let _sqrt = void 0;
  let modFromBytes = false;
  let allowedLengths = void 0;
  if (typeof bitLenOrOpts === "object" && bitLenOrOpts != null) {
    if (opts.sqrt || isLE)
      throw new Error("cannot specify opts in two arguments");
    const _opts = bitLenOrOpts;
    if (_opts.BITS)
      _nbitLength = _opts.BITS;
    if (_opts.sqrt)
      _sqrt = _opts.sqrt;
    if (typeof _opts.isLE === "boolean")
      isLE = _opts.isLE;
    if (typeof _opts.modFromBytes === "boolean")
      modFromBytes = _opts.modFromBytes;
    allowedLengths = _opts.allowedLengths;
  } else {
    if (typeof bitLenOrOpts === "number")
      _nbitLength = bitLenOrOpts;
    if (opts.sqrt)
      _sqrt = opts.sqrt;
  }
  const { nBitLength: BITS, nByteLength: BYTES2 } = nLength(ORDER, _nbitLength);
  if (BYTES2 > 2048)
    throw new Error("invalid field: expected ORDER of <= 2048 bytes");
  let sqrtP;
  const f = Object.freeze({
    ORDER,
    isLE,
    BITS,
    BYTES: BYTES2,
    MASK: bitMask(BITS),
    ZERO: _0n2,
    ONE: _1n2,
    allowedLengths,
    create: (num) => mod(num, ORDER),
    isValid: (num) => {
      if (typeof num !== "bigint")
        throw new Error("invalid field element: expected bigint, got " + typeof num);
      return _0n2 <= num && num < ORDER;
    },
    is0: (num) => num === _0n2,
    // is valid and invertible
    isValidNot0: (num) => !f.is0(num) && f.isValid(num),
    isOdd: (num) => (num & _1n2) === _1n2,
    neg: (num) => mod(-num, ORDER),
    eql: (lhs, rhs) => lhs === rhs,
    sqr: (num) => mod(num * num, ORDER),
    add: (lhs, rhs) => mod(lhs + rhs, ORDER),
    sub: (lhs, rhs) => mod(lhs - rhs, ORDER),
    mul: (lhs, rhs) => mod(lhs * rhs, ORDER),
    pow: (num, power) => FpPow(f, num, power),
    div: (lhs, rhs) => mod(lhs * invert(rhs, ORDER), ORDER),
    // Same as above, but doesn't normalize
    sqrN: (num) => num * num,
    addN: (lhs, rhs) => lhs + rhs,
    subN: (lhs, rhs) => lhs - rhs,
    mulN: (lhs, rhs) => lhs * rhs,
    inv: (num) => invert(num, ORDER),
    sqrt: _sqrt || ((n) => {
      if (!sqrtP)
        sqrtP = FpSqrt(ORDER);
      return sqrtP(f, n);
    }),
    toBytes: (num) => isLE ? numberToBytesLE(num, BYTES2) : numberToBytesBE(num, BYTES2),
    fromBytes: (bytes, skipValidation = true) => {
      if (allowedLengths) {
        if (!allowedLengths.includes(bytes.length) || bytes.length > BYTES2) {
          throw new Error("Field.fromBytes: expected " + allowedLengths + " bytes, got " + bytes.length);
        }
        const padded = new Uint8Array(BYTES2);
        padded.set(bytes, isLE ? 0 : padded.length - bytes.length);
        bytes = padded;
      }
      if (bytes.length !== BYTES2)
        throw new Error("Field.fromBytes: expected " + BYTES2 + " bytes, got " + bytes.length);
      let scalar = isLE ? bytesToNumberLE(bytes) : bytesToNumberBE(bytes);
      if (modFromBytes)
        scalar = mod(scalar, ORDER);
      if (!skipValidation) {
        if (!f.isValid(scalar))
          throw new Error("invalid field element: outside of range 0..ORDER");
      }
      return scalar;
    },
    // TODO: we don't need it here, move out to separate fn
    invertBatch: (lst) => FpInvertBatch(f, lst),
    // We can't move this out because Fp6, Fp12 implement it
    // and it's unclear what to return in there.
    cmov: (a, b, c) => c ? b : a
  });
  return Object.freeze(f);
}
function getFieldBytesLength(fieldOrder) {
  if (typeof fieldOrder !== "bigint")
    throw new Error("field order must be bigint");
  const bitLength = fieldOrder.toString(2).length;
  return Math.ceil(bitLength / 8);
}
function getMinHashLength(fieldOrder) {
  const length = getFieldBytesLength(fieldOrder);
  return length + Math.ceil(length / 2);
}
function mapHashToField(key, fieldOrder, isLE = false) {
  const len = key.length;
  const fieldLen = getFieldBytesLength(fieldOrder);
  const minLen = getMinHashLength(fieldOrder);
  if (len < 16 || len < minLen || len > 1024)
    throw new Error("expected " + minLen + "-1024 bytes of input, got " + len);
  const num = isLE ? bytesToNumberLE(key) : bytesToNumberBE(key);
  const reduced = mod(num, fieldOrder - _1n2) + _1n2;
  return isLE ? numberToBytesLE(reduced, fieldLen) : numberToBytesBE(reduced, fieldLen);
}

// node_modules/@noble/curves/esm/abstract/curve.js
var _0n3 = BigInt(0);
var _1n3 = BigInt(1);
function negateCt(condition, item) {
  const neg = item.negate();
  return condition ? neg : item;
}
function normalizeZ(c, points) {
  const invertedZs = FpInvertBatch(c.Fp, points.map((p) => p.Z));
  return points.map((p, i) => c.fromAffine(p.toAffine(invertedZs[i])));
}
function validateW(W, bits) {
  if (!Number.isSafeInteger(W) || W <= 0 || W > bits)
    throw new Error("invalid window size, expected [1.." + bits + "], got W=" + W);
}
function calcWOpts(W, scalarBits) {
  validateW(W, scalarBits);
  const windows = Math.ceil(scalarBits / W) + 1;
  const windowSize = 2 ** (W - 1);
  const maxNumber = 2 ** W;
  const mask = bitMask(W);
  const shiftBy = BigInt(W);
  return { windows, windowSize, mask, maxNumber, shiftBy };
}
function calcOffsets(n, window, wOpts) {
  const { windowSize, mask, maxNumber, shiftBy } = wOpts;
  let wbits = Number(n & mask);
  let nextN = n >> shiftBy;
  if (wbits > windowSize) {
    wbits -= maxNumber;
    nextN += _1n3;
  }
  const offsetStart = window * windowSize;
  const offset = offsetStart + Math.abs(wbits) - 1;
  const isZero = wbits === 0;
  const isNeg = wbits < 0;
  const isNegF = window % 2 !== 0;
  const offsetF = offsetStart;
  return { nextN, offset, isZero, isNeg, isNegF, offsetF };
}
function validateMSMPoints(points, c) {
  if (!Array.isArray(points))
    throw new Error("array expected");
  points.forEach((p, i) => {
    if (!(p instanceof c))
      throw new Error("invalid point at index " + i);
  });
}
function validateMSMScalars(scalars, field) {
  if (!Array.isArray(scalars))
    throw new Error("array of scalars expected");
  scalars.forEach((s, i) => {
    if (!field.isValid(s))
      throw new Error("invalid scalar at index " + i);
  });
}
var pointPrecomputes = /* @__PURE__ */ new WeakMap();
var pointWindowSizes = /* @__PURE__ */ new WeakMap();
function getW(P) {
  return pointWindowSizes.get(P) || 1;
}
function assert0(n) {
  if (n !== _0n3)
    throw new Error("invalid wNAF");
}
var wNAF = class {
  // Parametrized with a given Point class (not individual point)
  constructor(Point, bits) {
    this.BASE = Point.BASE;
    this.ZERO = Point.ZERO;
    this.Fn = Point.Fn;
    this.bits = bits;
  }
  // non-const time multiplication ladder
  _unsafeLadder(elm, n, p = this.ZERO) {
    let d = elm;
    while (n > _0n3) {
      if (n & _1n3)
        p = p.add(d);
      d = d.double();
      n >>= _1n3;
    }
    return p;
  }
  /**
   * Creates a wNAF precomputation window. Used for caching.
   * Default window size is set by `utils.precompute()` and is equal to 8.
   * Number of precomputed points depends on the curve size:
   * 2^(𝑊−1) * (Math.ceil(𝑛 / 𝑊) + 1), where:
   * - 𝑊 is the window size
   * - 𝑛 is the bitlength of the curve order.
   * For a 256-bit curve and window size 8, the number of precomputed points is 128 * 33 = 4224.
   * @param point Point instance
   * @param W window size
   * @returns precomputed point tables flattened to a single array
   */
  precomputeWindow(point, W) {
    const { windows, windowSize } = calcWOpts(W, this.bits);
    const points = [];
    let p = point;
    let base = p;
    for (let window = 0; window < windows; window++) {
      base = p;
      points.push(base);
      for (let i = 1; i < windowSize; i++) {
        base = base.add(p);
        points.push(base);
      }
      p = base.double();
    }
    return points;
  }
  /**
   * Implements ec multiplication using precomputed tables and w-ary non-adjacent form.
   * More compact implementation:
   * https://github.com/paulmillr/noble-secp256k1/blob/47cb1669b6e506ad66b35fe7d76132ae97465da2/index.ts#L502-L541
   * @returns real and fake (for const-time) points
   */
  wNAF(W, precomputes, n) {
    if (!this.Fn.isValid(n))
      throw new Error("invalid scalar");
    let p = this.ZERO;
    let f = this.BASE;
    const wo = calcWOpts(W, this.bits);
    for (let window = 0; window < wo.windows; window++) {
      const { nextN, offset, isZero, isNeg, isNegF, offsetF } = calcOffsets(n, window, wo);
      n = nextN;
      if (isZero) {
        f = f.add(negateCt(isNegF, precomputes[offsetF]));
      } else {
        p = p.add(negateCt(isNeg, precomputes[offset]));
      }
    }
    assert0(n);
    return { p, f };
  }
  /**
   * Implements ec unsafe (non const-time) multiplication using precomputed tables and w-ary non-adjacent form.
   * @param acc accumulator point to add result of multiplication
   * @returns point
   */
  wNAFUnsafe(W, precomputes, n, acc = this.ZERO) {
    const wo = calcWOpts(W, this.bits);
    for (let window = 0; window < wo.windows; window++) {
      if (n === _0n3)
        break;
      const { nextN, offset, isZero, isNeg } = calcOffsets(n, window, wo);
      n = nextN;
      if (isZero) {
        continue;
      } else {
        const item = precomputes[offset];
        acc = acc.add(isNeg ? item.negate() : item);
      }
    }
    assert0(n);
    return acc;
  }
  getPrecomputes(W, point, transform) {
    let comp = pointPrecomputes.get(point);
    if (!comp) {
      comp = this.precomputeWindow(point, W);
      if (W !== 1) {
        if (typeof transform === "function")
          comp = transform(comp);
        pointPrecomputes.set(point, comp);
      }
    }
    return comp;
  }
  cached(point, scalar, transform) {
    const W = getW(point);
    return this.wNAF(W, this.getPrecomputes(W, point, transform), scalar);
  }
  unsafe(point, scalar, transform, prev) {
    const W = getW(point);
    if (W === 1)
      return this._unsafeLadder(point, scalar, prev);
    return this.wNAFUnsafe(W, this.getPrecomputes(W, point, transform), scalar, prev);
  }
  // We calculate precomputes for elliptic curve point multiplication
  // using windowed method. This specifies window size and
  // stores precomputed values. Usually only base point would be precomputed.
  createCache(P, W) {
    validateW(W, this.bits);
    pointWindowSizes.set(P, W);
    pointPrecomputes.delete(P);
  }
  hasCache(elm) {
    return getW(elm) !== 1;
  }
};
function mulEndoUnsafe(Point, point, k1, k2) {
  let acc = point;
  let p1 = Point.ZERO;
  let p2 = Point.ZERO;
  while (k1 > _0n3 || k2 > _0n3) {
    if (k1 & _1n3)
      p1 = p1.add(acc);
    if (k2 & _1n3)
      p2 = p2.add(acc);
    acc = acc.double();
    k1 >>= _1n3;
    k2 >>= _1n3;
  }
  return { p1, p2 };
}
function pippenger(c, fieldN, points, scalars) {
  validateMSMPoints(points, c);
  validateMSMScalars(scalars, fieldN);
  const plength = points.length;
  const slength = scalars.length;
  if (plength !== slength)
    throw new Error("arrays of points and scalars must have equal length");
  const zero = c.ZERO;
  const wbits = bitLen(BigInt(plength));
  let windowSize = 1;
  if (wbits > 12)
    windowSize = wbits - 3;
  else if (wbits > 4)
    windowSize = wbits - 2;
  else if (wbits > 0)
    windowSize = 2;
  const MASK = bitMask(windowSize);
  const buckets = new Array(Number(MASK) + 1).fill(zero);
  const lastBits = Math.floor((fieldN.BITS - 1) / windowSize) * windowSize;
  let sum = zero;
  for (let i = lastBits; i >= 0; i -= windowSize) {
    buckets.fill(zero);
    for (let j = 0; j < slength; j++) {
      const scalar = scalars[j];
      const wbits2 = Number(scalar >> BigInt(i) & MASK);
      buckets[wbits2] = buckets[wbits2].add(points[j]);
    }
    let resI = zero;
    for (let j = buckets.length - 1, sumI = zero; j > 0; j--) {
      sumI = sumI.add(buckets[j]);
      resI = resI.add(sumI);
    }
    sum = sum.add(resI);
    if (i !== 0)
      for (let j = 0; j < windowSize; j++)
        sum = sum.double();
  }
  return sum;
}
function createField(order, field, isLE) {
  if (field) {
    if (field.ORDER !== order)
      throw new Error("Field.ORDER must match order: Fp == p, Fn == n");
    validateField(field);
    return field;
  } else {
    return Field(order, { isLE });
  }
}
function _createCurveFields(type, CURVE, curveOpts = {}, FpFnLE) {
  if (FpFnLE === void 0)
    FpFnLE = type === "edwards";
  if (!CURVE || typeof CURVE !== "object")
    throw new Error(`expected valid ${type} CURVE object`);
  for (const p of ["p", "n", "h"]) {
    const val = CURVE[p];
    if (!(typeof val === "bigint" && val > _0n3))
      throw new Error(`CURVE.${p} must be positive bigint`);
  }
  const Fp = createField(CURVE.p, curveOpts.Fp, FpFnLE);
  const Fn = createField(CURVE.n, curveOpts.Fn, FpFnLE);
  const _b = type === "weierstrass" ? "b" : "d";
  const params = ["Gx", "Gy", "a", _b];
  for (const p of params) {
    if (!Fp.isValid(CURVE[p]))
      throw new Error(`CURVE.${p} must be valid field element of CURVE.Fp`);
  }
  CURVE = Object.freeze(Object.assign({}, CURVE));
  return { CURVE, Fp, Fn };
}

// node_modules/@noble/curves/esm/abstract/weierstrass.js
var divNearest = (num, den) => (num + (num >= 0 ? den : -den) / _2n2) / den;
function _splitEndoScalar(k, basis, n) {
  const [[a1, b1], [a2, b2]] = basis;
  const c1 = divNearest(b2 * k, n);
  const c2 = divNearest(-b1 * k, n);
  let k1 = k - c1 * a1 - c2 * a2;
  let k2 = -c1 * b1 - c2 * b2;
  const k1neg = k1 < _0n4;
  const k2neg = k2 < _0n4;
  if (k1neg)
    k1 = -k1;
  if (k2neg)
    k2 = -k2;
  const MAX_NUM = bitMask(Math.ceil(bitLen(n) / 2)) + _1n4;
  if (k1 < _0n4 || k1 >= MAX_NUM || k2 < _0n4 || k2 >= MAX_NUM) {
    throw new Error("splitScalar (endomorphism): failed, k=" + k);
  }
  return { k1neg, k1, k2neg, k2 };
}
function validateSigFormat(format) {
  if (!["compact", "recovered", "der"].includes(format))
    throw new Error('Signature format must be "compact", "recovered", or "der"');
  return format;
}
function validateSigOpts(opts, def) {
  const optsn = {};
  for (let optName of Object.keys(def)) {
    optsn[optName] = opts[optName] === void 0 ? def[optName] : opts[optName];
  }
  _abool2(optsn.lowS, "lowS");
  _abool2(optsn.prehash, "prehash");
  if (optsn.format !== void 0)
    validateSigFormat(optsn.format);
  return optsn;
}
var DERErr = class extends Error {
  constructor(m = "") {
    super(m);
  }
};
var DER = {
  // asn.1 DER encoding utils
  Err: DERErr,
  // Basic building block is TLV (Tag-Length-Value)
  _tlv: {
    encode: (tag, data) => {
      const { Err: E } = DER;
      if (tag < 0 || tag > 256)
        throw new E("tlv.encode: wrong tag");
      if (data.length & 1)
        throw new E("tlv.encode: unpadded data");
      const dataLen = data.length / 2;
      const len = numberToHexUnpadded(dataLen);
      if (len.length / 2 & 128)
        throw new E("tlv.encode: long form length too big");
      const lenLen = dataLen > 127 ? numberToHexUnpadded(len.length / 2 | 128) : "";
      const t = numberToHexUnpadded(tag);
      return t + lenLen + len + data;
    },
    // v - value, l - left bytes (unparsed)
    decode(tag, data) {
      const { Err: E } = DER;
      let pos = 0;
      if (tag < 0 || tag > 256)
        throw new E("tlv.encode: wrong tag");
      if (data.length < 2 || data[pos++] !== tag)
        throw new E("tlv.decode: wrong tlv");
      const first = data[pos++];
      const isLong = !!(first & 128);
      let length = 0;
      if (!isLong)
        length = first;
      else {
        const lenLen = first & 127;
        if (!lenLen)
          throw new E("tlv.decode(long): indefinite length not supported");
        if (lenLen > 4)
          throw new E("tlv.decode(long): byte length is too big");
        const lengthBytes = data.subarray(pos, pos + lenLen);
        if (lengthBytes.length !== lenLen)
          throw new E("tlv.decode: length bytes not complete");
        if (lengthBytes[0] === 0)
          throw new E("tlv.decode(long): zero leftmost byte");
        for (const b of lengthBytes)
          length = length << 8 | b;
        pos += lenLen;
        if (length < 128)
          throw new E("tlv.decode(long): not minimal encoding");
      }
      const v = data.subarray(pos, pos + length);
      if (v.length !== length)
        throw new E("tlv.decode: wrong value length");
      return { v, l: data.subarray(pos + length) };
    }
  },
  // https://crypto.stackexchange.com/a/57734 Leftmost bit of first byte is 'negative' flag,
  // since we always use positive integers here. It must always be empty:
  // - add zero byte if exists
  // - if next byte doesn't have a flag, leading zero is not allowed (minimal encoding)
  _int: {
    encode(num) {
      const { Err: E } = DER;
      if (num < _0n4)
        throw new E("integer: negative integers are not allowed");
      let hex2 = numberToHexUnpadded(num);
      if (Number.parseInt(hex2[0], 16) & 8)
        hex2 = "00" + hex2;
      if (hex2.length & 1)
        throw new E("unexpected DER parsing assertion: unpadded hex");
      return hex2;
    },
    decode(data) {
      const { Err: E } = DER;
      if (data[0] & 128)
        throw new E("invalid signature integer: negative");
      if (data[0] === 0 && !(data[1] & 128))
        throw new E("invalid signature integer: unnecessary leading zero");
      return bytesToNumberBE(data);
    }
  },
  toSig(hex2) {
    const { Err: E, _int: int, _tlv: tlv } = DER;
    const data = ensureBytes("signature", hex2);
    const { v: seqBytes, l: seqLeftBytes } = tlv.decode(48, data);
    if (seqLeftBytes.length)
      throw new E("invalid signature: left bytes after parsing");
    const { v: rBytes, l: rLeftBytes } = tlv.decode(2, seqBytes);
    const { v: sBytes, l: sLeftBytes } = tlv.decode(2, rLeftBytes);
    if (sLeftBytes.length)
      throw new E("invalid signature: left bytes after parsing");
    return { r: int.decode(rBytes), s: int.decode(sBytes) };
  },
  hexFromSig(sig) {
    const { _tlv: tlv, _int: int } = DER;
    const rs = tlv.encode(2, int.encode(sig.r));
    const ss = tlv.encode(2, int.encode(sig.s));
    const seq = rs + ss;
    return tlv.encode(48, seq);
  }
};
var _0n4 = BigInt(0);
var _1n4 = BigInt(1);
var _2n2 = BigInt(2);
var _3n2 = BigInt(3);
var _4n2 = BigInt(4);
function _normFnElement(Fn, key) {
  const { BYTES: expected } = Fn;
  let num;
  if (typeof key === "bigint") {
    num = key;
  } else {
    let bytes = ensureBytes("private key", key);
    try {
      num = Fn.fromBytes(bytes);
    } catch (error) {
      throw new Error(`invalid private key: expected ui8a of size ${expected}, got ${typeof key}`);
    }
  }
  if (!Fn.isValidNot0(num))
    throw new Error("invalid private key: out of range [1..N-1]");
  return num;
}
function weierstrassN(params, extraOpts = {}) {
  const validated = _createCurveFields("weierstrass", params, extraOpts);
  const { Fp, Fn } = validated;
  let CURVE = validated.CURVE;
  const { h: cofactor, n: CURVE_ORDER } = CURVE;
  _validateObject(extraOpts, {}, {
    allowInfinityPoint: "boolean",
    clearCofactor: "function",
    isTorsionFree: "function",
    fromBytes: "function",
    toBytes: "function",
    endo: "object",
    wrapPrivateKey: "boolean"
  });
  const { endo } = extraOpts;
  if (endo) {
    if (!Fp.is0(CURVE.a) || typeof endo.beta !== "bigint" || !Array.isArray(endo.basises)) {
      throw new Error('invalid endo: expected "beta": bigint and "basises": array');
    }
  }
  const lengths = getWLengths(Fp, Fn);
  function assertCompressionIsSupported() {
    if (!Fp.isOdd)
      throw new Error("compression is not supported: Field does not have .isOdd()");
  }
  function pointToBytes(_c, point, isCompressed) {
    const { x, y } = point.toAffine();
    const bx = Fp.toBytes(x);
    _abool2(isCompressed, "isCompressed");
    if (isCompressed) {
      assertCompressionIsSupported();
      const hasEvenY = !Fp.isOdd(y);
      return concatBytes(pprefix(hasEvenY), bx);
    } else {
      return concatBytes(Uint8Array.of(4), bx, Fp.toBytes(y));
    }
  }
  function pointFromBytes(bytes) {
    _abytes2(bytes, void 0, "Point");
    const { publicKey: comp, publicKeyUncompressed: uncomp } = lengths;
    const length = bytes.length;
    const head = bytes[0];
    const tail = bytes.subarray(1);
    if (length === comp && (head === 2 || head === 3)) {
      const x = Fp.fromBytes(tail);
      if (!Fp.isValid(x))
        throw new Error("bad point: is not on curve, wrong x");
      const y2 = weierstrassEquation(x);
      let y;
      try {
        y = Fp.sqrt(y2);
      } catch (sqrtError) {
        const err = sqrtError instanceof Error ? ": " + sqrtError.message : "";
        throw new Error("bad point: is not on curve, sqrt error" + err);
      }
      assertCompressionIsSupported();
      const isYOdd = Fp.isOdd(y);
      const isHeadOdd = (head & 1) === 1;
      if (isHeadOdd !== isYOdd)
        y = Fp.neg(y);
      return { x, y };
    } else if (length === uncomp && head === 4) {
      const L = Fp.BYTES;
      const x = Fp.fromBytes(tail.subarray(0, L));
      const y = Fp.fromBytes(tail.subarray(L, L * 2));
      if (!isValidXY(x, y))
        throw new Error("bad point: is not on curve");
      return { x, y };
    } else {
      throw new Error(`bad point: got length ${length}, expected compressed=${comp} or uncompressed=${uncomp}`);
    }
  }
  const encodePoint = extraOpts.toBytes || pointToBytes;
  const decodePoint = extraOpts.fromBytes || pointFromBytes;
  function weierstrassEquation(x) {
    const x2 = Fp.sqr(x);
    const x3 = Fp.mul(x2, x);
    return Fp.add(Fp.add(x3, Fp.mul(x, CURVE.a)), CURVE.b);
  }
  function isValidXY(x, y) {
    const left = Fp.sqr(y);
    const right = weierstrassEquation(x);
    return Fp.eql(left, right);
  }
  if (!isValidXY(CURVE.Gx, CURVE.Gy))
    throw new Error("bad curve params: generator point");
  const _4a3 = Fp.mul(Fp.pow(CURVE.a, _3n2), _4n2);
  const _27b2 = Fp.mul(Fp.sqr(CURVE.b), BigInt(27));
  if (Fp.is0(Fp.add(_4a3, _27b2)))
    throw new Error("bad curve params: a or b");
  function acoord(title, n, banZero = false) {
    if (!Fp.isValid(n) || banZero && Fp.is0(n))
      throw new Error(`bad point coordinate ${title}`);
    return n;
  }
  function aprjpoint(other) {
    if (!(other instanceof Point))
      throw new Error("ProjectivePoint expected");
  }
  function splitEndoScalarN(k) {
    if (!endo || !endo.basises)
      throw new Error("no endo");
    return _splitEndoScalar(k, endo.basises, Fn.ORDER);
  }
  const toAffineMemo = memoized((p, iz) => {
    const { X, Y, Z } = p;
    if (Fp.eql(Z, Fp.ONE))
      return { x: X, y: Y };
    const is0 = p.is0();
    if (iz == null)
      iz = is0 ? Fp.ONE : Fp.inv(Z);
    const x = Fp.mul(X, iz);
    const y = Fp.mul(Y, iz);
    const zz = Fp.mul(Z, iz);
    if (is0)
      return { x: Fp.ZERO, y: Fp.ZERO };
    if (!Fp.eql(zz, Fp.ONE))
      throw new Error("invZ was invalid");
    return { x, y };
  });
  const assertValidMemo = memoized((p) => {
    if (p.is0()) {
      if (extraOpts.allowInfinityPoint && !Fp.is0(p.Y))
        return;
      throw new Error("bad point: ZERO");
    }
    const { x, y } = p.toAffine();
    if (!Fp.isValid(x) || !Fp.isValid(y))
      throw new Error("bad point: x or y not field elements");
    if (!isValidXY(x, y))
      throw new Error("bad point: equation left != right");
    if (!p.isTorsionFree())
      throw new Error("bad point: not in prime-order subgroup");
    return true;
  });
  function finishEndo(endoBeta, k1p, k2p, k1neg, k2neg) {
    k2p = new Point(Fp.mul(k2p.X, endoBeta), k2p.Y, k2p.Z);
    k1p = negateCt(k1neg, k1p);
    k2p = negateCt(k2neg, k2p);
    return k1p.add(k2p);
  }
  class Point {
    /** Does NOT validate if the point is valid. Use `.assertValidity()`. */
    constructor(X, Y, Z) {
      this.X = acoord("x", X);
      this.Y = acoord("y", Y, true);
      this.Z = acoord("z", Z);
      Object.freeze(this);
    }
    static CURVE() {
      return CURVE;
    }
    /** Does NOT validate if the point is valid. Use `.assertValidity()`. */
    static fromAffine(p) {
      const { x, y } = p || {};
      if (!p || !Fp.isValid(x) || !Fp.isValid(y))
        throw new Error("invalid affine point");
      if (p instanceof Point)
        throw new Error("projective point not allowed");
      if (Fp.is0(x) && Fp.is0(y))
        return Point.ZERO;
      return new Point(x, y, Fp.ONE);
    }
    static fromBytes(bytes) {
      const P = Point.fromAffine(decodePoint(_abytes2(bytes, void 0, "point")));
      P.assertValidity();
      return P;
    }
    static fromHex(hex2) {
      return Point.fromBytes(ensureBytes("pointHex", hex2));
    }
    get x() {
      return this.toAffine().x;
    }
    get y() {
      return this.toAffine().y;
    }
    /**
     *
     * @param windowSize
     * @param isLazy true will defer table computation until the first multiplication
     * @returns
     */
    precompute(windowSize = 8, isLazy = true) {
      wnaf.createCache(this, windowSize);
      if (!isLazy)
        this.multiply(_3n2);
      return this;
    }
    // TODO: return `this`
    /** A point on curve is valid if it conforms to equation. */
    assertValidity() {
      assertValidMemo(this);
    }
    hasEvenY() {
      const { y } = this.toAffine();
      if (!Fp.isOdd)
        throw new Error("Field doesn't support isOdd");
      return !Fp.isOdd(y);
    }
    /** Compare one point to another. */
    equals(other) {
      aprjpoint(other);
      const { X: X1, Y: Y1, Z: Z1 } = this;
      const { X: X2, Y: Y2, Z: Z2 } = other;
      const U1 = Fp.eql(Fp.mul(X1, Z2), Fp.mul(X2, Z1));
      const U2 = Fp.eql(Fp.mul(Y1, Z2), Fp.mul(Y2, Z1));
      return U1 && U2;
    }
    /** Flips point to one corresponding to (x, -y) in Affine coordinates. */
    negate() {
      return new Point(this.X, Fp.neg(this.Y), this.Z);
    }
    // Renes-Costello-Batina exception-free doubling formula.
    // There is 30% faster Jacobian formula, but it is not complete.
    // https://eprint.iacr.org/2015/1060, algorithm 3
    // Cost: 8M + 3S + 3*a + 2*b3 + 15add.
    double() {
      const { a, b } = CURVE;
      const b3 = Fp.mul(b, _3n2);
      const { X: X1, Y: Y1, Z: Z1 } = this;
      let X3 = Fp.ZERO, Y3 = Fp.ZERO, Z3 = Fp.ZERO;
      let t0 = Fp.mul(X1, X1);
      let t1 = Fp.mul(Y1, Y1);
      let t2 = Fp.mul(Z1, Z1);
      let t3 = Fp.mul(X1, Y1);
      t3 = Fp.add(t3, t3);
      Z3 = Fp.mul(X1, Z1);
      Z3 = Fp.add(Z3, Z3);
      X3 = Fp.mul(a, Z3);
      Y3 = Fp.mul(b3, t2);
      Y3 = Fp.add(X3, Y3);
      X3 = Fp.sub(t1, Y3);
      Y3 = Fp.add(t1, Y3);
      Y3 = Fp.mul(X3, Y3);
      X3 = Fp.mul(t3, X3);
      Z3 = Fp.mul(b3, Z3);
      t2 = Fp.mul(a, t2);
      t3 = Fp.sub(t0, t2);
      t3 = Fp.mul(a, t3);
      t3 = Fp.add(t3, Z3);
      Z3 = Fp.add(t0, t0);
      t0 = Fp.add(Z3, t0);
      t0 = Fp.add(t0, t2);
      t0 = Fp.mul(t0, t3);
      Y3 = Fp.add(Y3, t0);
      t2 = Fp.mul(Y1, Z1);
      t2 = Fp.add(t2, t2);
      t0 = Fp.mul(t2, t3);
      X3 = Fp.sub(X3, t0);
      Z3 = Fp.mul(t2, t1);
      Z3 = Fp.add(Z3, Z3);
      Z3 = Fp.add(Z3, Z3);
      return new Point(X3, Y3, Z3);
    }
    // Renes-Costello-Batina exception-free addition formula.
    // There is 30% faster Jacobian formula, but it is not complete.
    // https://eprint.iacr.org/2015/1060, algorithm 1
    // Cost: 12M + 0S + 3*a + 3*b3 + 23add.
    add(other) {
      aprjpoint(other);
      const { X: X1, Y: Y1, Z: Z1 } = this;
      const { X: X2, Y: Y2, Z: Z2 } = other;
      let X3 = Fp.ZERO, Y3 = Fp.ZERO, Z3 = Fp.ZERO;
      const a = CURVE.a;
      const b3 = Fp.mul(CURVE.b, _3n2);
      let t0 = Fp.mul(X1, X2);
      let t1 = Fp.mul(Y1, Y2);
      let t2 = Fp.mul(Z1, Z2);
      let t3 = Fp.add(X1, Y1);
      let t4 = Fp.add(X2, Y2);
      t3 = Fp.mul(t3, t4);
      t4 = Fp.add(t0, t1);
      t3 = Fp.sub(t3, t4);
      t4 = Fp.add(X1, Z1);
      let t5 = Fp.add(X2, Z2);
      t4 = Fp.mul(t4, t5);
      t5 = Fp.add(t0, t2);
      t4 = Fp.sub(t4, t5);
      t5 = Fp.add(Y1, Z1);
      X3 = Fp.add(Y2, Z2);
      t5 = Fp.mul(t5, X3);
      X3 = Fp.add(t1, t2);
      t5 = Fp.sub(t5, X3);
      Z3 = Fp.mul(a, t4);
      X3 = Fp.mul(b3, t2);
      Z3 = Fp.add(X3, Z3);
      X3 = Fp.sub(t1, Z3);
      Z3 = Fp.add(t1, Z3);
      Y3 = Fp.mul(X3, Z3);
      t1 = Fp.add(t0, t0);
      t1 = Fp.add(t1, t0);
      t2 = Fp.mul(a, t2);
      t4 = Fp.mul(b3, t4);
      t1 = Fp.add(t1, t2);
      t2 = Fp.sub(t0, t2);
      t2 = Fp.mul(a, t2);
      t4 = Fp.add(t4, t2);
      t0 = Fp.mul(t1, t4);
      Y3 = Fp.add(Y3, t0);
      t0 = Fp.mul(t5, t4);
      X3 = Fp.mul(t3, X3);
      X3 = Fp.sub(X3, t0);
      t0 = Fp.mul(t3, t1);
      Z3 = Fp.mul(t5, Z3);
      Z3 = Fp.add(Z3, t0);
      return new Point(X3, Y3, Z3);
    }
    subtract(other) {
      return this.add(other.negate());
    }
    is0() {
      return this.equals(Point.ZERO);
    }
    /**
     * Constant time multiplication.
     * Uses wNAF method. Windowed method may be 10% faster,
     * but takes 2x longer to generate and consumes 2x memory.
     * Uses precomputes when available.
     * Uses endomorphism for Koblitz curves.
     * @param scalar by which the point would be multiplied
     * @returns New point
     */
    multiply(scalar) {
      const { endo: endo2 } = extraOpts;
      if (!Fn.isValidNot0(scalar))
        throw new Error("invalid scalar: out of range");
      let point, fake;
      const mul = (n) => wnaf.cached(this, n, (p) => normalizeZ(Point, p));
      if (endo2) {
        const { k1neg, k1, k2neg, k2 } = splitEndoScalarN(scalar);
        const { p: k1p, f: k1f } = mul(k1);
        const { p: k2p, f: k2f } = mul(k2);
        fake = k1f.add(k2f);
        point = finishEndo(endo2.beta, k1p, k2p, k1neg, k2neg);
      } else {
        const { p, f } = mul(scalar);
        point = p;
        fake = f;
      }
      return normalizeZ(Point, [point, fake])[0];
    }
    /**
     * Non-constant-time multiplication. Uses double-and-add algorithm.
     * It's faster, but should only be used when you don't care about
     * an exposed secret key e.g. sig verification, which works over *public* keys.
     */
    multiplyUnsafe(sc) {
      const { endo: endo2 } = extraOpts;
      const p = this;
      if (!Fn.isValid(sc))
        throw new Error("invalid scalar: out of range");
      if (sc === _0n4 || p.is0())
        return Point.ZERO;
      if (sc === _1n4)
        return p;
      if (wnaf.hasCache(this))
        return this.multiply(sc);
      if (endo2) {
        const { k1neg, k1, k2neg, k2 } = splitEndoScalarN(sc);
        const { p1, p2 } = mulEndoUnsafe(Point, p, k1, k2);
        return finishEndo(endo2.beta, p1, p2, k1neg, k2neg);
      } else {
        return wnaf.unsafe(p, sc);
      }
    }
    multiplyAndAddUnsafe(Q, a, b) {
      const sum = this.multiplyUnsafe(a).add(Q.multiplyUnsafe(b));
      return sum.is0() ? void 0 : sum;
    }
    /**
     * Converts Projective point to affine (x, y) coordinates.
     * @param invertedZ Z^-1 (inverted zero) - optional, precomputation is useful for invertBatch
     */
    toAffine(invertedZ) {
      return toAffineMemo(this, invertedZ);
    }
    /**
     * Checks whether Point is free of torsion elements (is in prime subgroup).
     * Always torsion-free for cofactor=1 curves.
     */
    isTorsionFree() {
      const { isTorsionFree } = extraOpts;
      if (cofactor === _1n4)
        return true;
      if (isTorsionFree)
        return isTorsionFree(Point, this);
      return wnaf.unsafe(this, CURVE_ORDER).is0();
    }
    clearCofactor() {
      const { clearCofactor } = extraOpts;
      if (cofactor === _1n4)
        return this;
      if (clearCofactor)
        return clearCofactor(Point, this);
      return this.multiplyUnsafe(cofactor);
    }
    isSmallOrder() {
      return this.multiplyUnsafe(cofactor).is0();
    }
    toBytes(isCompressed = true) {
      _abool2(isCompressed, "isCompressed");
      this.assertValidity();
      return encodePoint(Point, this, isCompressed);
    }
    toHex(isCompressed = true) {
      return bytesToHex(this.toBytes(isCompressed));
    }
    toString() {
      return `<Point ${this.is0() ? "ZERO" : this.toHex()}>`;
    }
    // TODO: remove
    get px() {
      return this.X;
    }
    get py() {
      return this.X;
    }
    get pz() {
      return this.Z;
    }
    toRawBytes(isCompressed = true) {
      return this.toBytes(isCompressed);
    }
    _setWindowSize(windowSize) {
      this.precompute(windowSize);
    }
    static normalizeZ(points) {
      return normalizeZ(Point, points);
    }
    static msm(points, scalars) {
      return pippenger(Point, Fn, points, scalars);
    }
    static fromPrivateKey(privateKey) {
      return Point.BASE.multiply(_normFnElement(Fn, privateKey));
    }
  }
  Point.BASE = new Point(CURVE.Gx, CURVE.Gy, Fp.ONE);
  Point.ZERO = new Point(Fp.ZERO, Fp.ONE, Fp.ZERO);
  Point.Fp = Fp;
  Point.Fn = Fn;
  const bits = Fn.BITS;
  const wnaf = new wNAF(Point, extraOpts.endo ? Math.ceil(bits / 2) : bits);
  Point.BASE.precompute(8);
  return Point;
}
function pprefix(hasEvenY) {
  return Uint8Array.of(hasEvenY ? 2 : 3);
}
function getWLengths(Fp, Fn) {
  return {
    secretKey: Fn.BYTES,
    publicKey: 1 + Fp.BYTES,
    publicKeyUncompressed: 1 + 2 * Fp.BYTES,
    publicKeyHasPrefix: true,
    signature: 2 * Fn.BYTES
  };
}
function ecdh(Point, ecdhOpts = {}) {
  const { Fn } = Point;
  const randomBytes_ = ecdhOpts.randomBytes || randomBytes;
  const lengths = Object.assign(getWLengths(Point.Fp, Fn), { seed: getMinHashLength(Fn.ORDER) });
  function isValidSecretKey(secretKey) {
    try {
      return !!_normFnElement(Fn, secretKey);
    } catch (error) {
      return false;
    }
  }
  function isValidPublicKey(publicKey, isCompressed) {
    const { publicKey: comp, publicKeyUncompressed } = lengths;
    try {
      const l = publicKey.length;
      if (isCompressed === true && l !== comp)
        return false;
      if (isCompressed === false && l !== publicKeyUncompressed)
        return false;
      return !!Point.fromBytes(publicKey);
    } catch (error) {
      return false;
    }
  }
  function randomSecretKey(seed = randomBytes_(lengths.seed)) {
    return mapHashToField(_abytes2(seed, lengths.seed, "seed"), Fn.ORDER);
  }
  function getPublicKey(secretKey, isCompressed = true) {
    return Point.BASE.multiply(_normFnElement(Fn, secretKey)).toBytes(isCompressed);
  }
  function keygen(seed) {
    const secretKey = randomSecretKey(seed);
    return { secretKey, publicKey: getPublicKey(secretKey) };
  }
  function isProbPub(item) {
    if (typeof item === "bigint")
      return false;
    if (item instanceof Point)
      return true;
    const { secretKey, publicKey, publicKeyUncompressed } = lengths;
    if (Fn.allowedLengths || secretKey === publicKey)
      return void 0;
    const l = ensureBytes("key", item).length;
    return l === publicKey || l === publicKeyUncompressed;
  }
  function getSharedSecret(secretKeyA, publicKeyB, isCompressed = true) {
    if (isProbPub(secretKeyA) === true)
      throw new Error("first arg must be private key");
    if (isProbPub(publicKeyB) === false)
      throw new Error("second arg must be public key");
    const s = _normFnElement(Fn, secretKeyA);
    const b = Point.fromHex(publicKeyB);
    return b.multiply(s).toBytes(isCompressed);
  }
  const utils = {
    isValidSecretKey,
    isValidPublicKey,
    randomSecretKey,
    // TODO: remove
    isValidPrivateKey: isValidSecretKey,
    randomPrivateKey: randomSecretKey,
    normPrivateKeyToScalar: (key) => _normFnElement(Fn, key),
    precompute(windowSize = 8, point = Point.BASE) {
      return point.precompute(windowSize, false);
    }
  };
  return Object.freeze({ getPublicKey, getSharedSecret, keygen, Point, utils, lengths });
}
function ecdsa(Point, hash, ecdsaOpts = {}) {
  ahash(hash);
  _validateObject(ecdsaOpts, {}, {
    hmac: "function",
    lowS: "boolean",
    randomBytes: "function",
    bits2int: "function",
    bits2int_modN: "function"
  });
  const randomBytes2 = ecdsaOpts.randomBytes || randomBytes;
  const hmac2 = ecdsaOpts.hmac || ((key, ...msgs) => hmac(hash, key, concatBytes(...msgs)));
  const { Fp, Fn } = Point;
  const { ORDER: CURVE_ORDER, BITS: fnBits } = Fn;
  const { keygen, getPublicKey, getSharedSecret, utils, lengths } = ecdh(Point, ecdsaOpts);
  const defaultSigOpts = {
    prehash: false,
    lowS: typeof ecdsaOpts.lowS === "boolean" ? ecdsaOpts.lowS : false,
    format: void 0,
    //'compact' as ECDSASigFormat,
    extraEntropy: false
  };
  const defaultSigOpts_format = "compact";
  function isBiggerThanHalfOrder(number) {
    const HALF = CURVE_ORDER >> _1n4;
    return number > HALF;
  }
  function validateRS(title, num) {
    if (!Fn.isValidNot0(num))
      throw new Error(`invalid signature ${title}: out of range 1..Point.Fn.ORDER`);
    return num;
  }
  function validateSigLength(bytes, format) {
    validateSigFormat(format);
    const size = lengths.signature;
    const sizer = format === "compact" ? size : format === "recovered" ? size + 1 : void 0;
    return _abytes2(bytes, sizer, `${format} signature`);
  }
  class Signature {
    constructor(r, s, recovery) {
      this.r = validateRS("r", r);
      this.s = validateRS("s", s);
      if (recovery != null)
        this.recovery = recovery;
      Object.freeze(this);
    }
    static fromBytes(bytes, format = defaultSigOpts_format) {
      validateSigLength(bytes, format);
      let recid;
      if (format === "der") {
        const { r: r2, s: s2 } = DER.toSig(_abytes2(bytes));
        return new Signature(r2, s2);
      }
      if (format === "recovered") {
        recid = bytes[0];
        format = "compact";
        bytes = bytes.subarray(1);
      }
      const L = Fn.BYTES;
      const r = bytes.subarray(0, L);
      const s = bytes.subarray(L, L * 2);
      return new Signature(Fn.fromBytes(r), Fn.fromBytes(s), recid);
    }
    static fromHex(hex2, format) {
      return this.fromBytes(hexToBytes(hex2), format);
    }
    addRecoveryBit(recovery) {
      return new Signature(this.r, this.s, recovery);
    }
    recoverPublicKey(messageHash) {
      const FIELD_ORDER = Fp.ORDER;
      const { r, s, recovery: rec } = this;
      if (rec == null || ![0, 1, 2, 3].includes(rec))
        throw new Error("recovery id invalid");
      const hasCofactor = CURVE_ORDER * _2n2 < FIELD_ORDER;
      if (hasCofactor && rec > 1)
        throw new Error("recovery id is ambiguous for h>1 curve");
      const radj = rec === 2 || rec === 3 ? r + CURVE_ORDER : r;
      if (!Fp.isValid(radj))
        throw new Error("recovery id 2 or 3 invalid");
      const x = Fp.toBytes(radj);
      const R = Point.fromBytes(concatBytes(pprefix((rec & 1) === 0), x));
      const ir = Fn.inv(radj);
      const h = bits2int_modN(ensureBytes("msgHash", messageHash));
      const u1 = Fn.create(-h * ir);
      const u2 = Fn.create(s * ir);
      const Q = Point.BASE.multiplyUnsafe(u1).add(R.multiplyUnsafe(u2));
      if (Q.is0())
        throw new Error("point at infinify");
      Q.assertValidity();
      return Q;
    }
    // Signatures should be low-s, to prevent malleability.
    hasHighS() {
      return isBiggerThanHalfOrder(this.s);
    }
    toBytes(format = defaultSigOpts_format) {
      validateSigFormat(format);
      if (format === "der")
        return hexToBytes(DER.hexFromSig(this));
      const r = Fn.toBytes(this.r);
      const s = Fn.toBytes(this.s);
      if (format === "recovered") {
        if (this.recovery == null)
          throw new Error("recovery bit must be present");
        return concatBytes(Uint8Array.of(this.recovery), r, s);
      }
      return concatBytes(r, s);
    }
    toHex(format) {
      return bytesToHex(this.toBytes(format));
    }
    // TODO: remove
    assertValidity() {
    }
    static fromCompact(hex2) {
      return Signature.fromBytes(ensureBytes("sig", hex2), "compact");
    }
    static fromDER(hex2) {
      return Signature.fromBytes(ensureBytes("sig", hex2), "der");
    }
    normalizeS() {
      return this.hasHighS() ? new Signature(this.r, Fn.neg(this.s), this.recovery) : this;
    }
    toDERRawBytes() {
      return this.toBytes("der");
    }
    toDERHex() {
      return bytesToHex(this.toBytes("der"));
    }
    toCompactRawBytes() {
      return this.toBytes("compact");
    }
    toCompactHex() {
      return bytesToHex(this.toBytes("compact"));
    }
  }
  const bits2int = ecdsaOpts.bits2int || function bits2int_def(bytes) {
    if (bytes.length > 8192)
      throw new Error("input is too large");
    const num = bytesToNumberBE(bytes);
    const delta = bytes.length * 8 - fnBits;
    return delta > 0 ? num >> BigInt(delta) : num;
  };
  const bits2int_modN = ecdsaOpts.bits2int_modN || function bits2int_modN_def(bytes) {
    return Fn.create(bits2int(bytes));
  };
  const ORDER_MASK = bitMask(fnBits);
  function int2octets(num) {
    aInRange("num < 2^" + fnBits, num, _0n4, ORDER_MASK);
    return Fn.toBytes(num);
  }
  function validateMsgAndHash(message, prehash) {
    _abytes2(message, void 0, "message");
    return prehash ? _abytes2(hash(message), void 0, "prehashed message") : message;
  }
  function prepSig(message, privateKey, opts) {
    if (["recovered", "canonical"].some((k) => k in opts))
      throw new Error("sign() legacy options not supported");
    const { lowS, prehash, extraEntropy } = validateSigOpts(opts, defaultSigOpts);
    message = validateMsgAndHash(message, prehash);
    const h1int = bits2int_modN(message);
    const d = _normFnElement(Fn, privateKey);
    const seedArgs = [int2octets(d), int2octets(h1int)];
    if (extraEntropy != null && extraEntropy !== false) {
      const e = extraEntropy === true ? randomBytes2(lengths.secretKey) : extraEntropy;
      seedArgs.push(ensureBytes("extraEntropy", e));
    }
    const seed = concatBytes(...seedArgs);
    const m = h1int;
    function k2sig(kBytes) {
      const k = bits2int(kBytes);
      if (!Fn.isValidNot0(k))
        return;
      const ik = Fn.inv(k);
      const q = Point.BASE.multiply(k).toAffine();
      const r = Fn.create(q.x);
      if (r === _0n4)
        return;
      const s = Fn.create(ik * Fn.create(m + r * d));
      if (s === _0n4)
        return;
      let recovery = (q.x === r ? 0 : 2) | Number(q.y & _1n4);
      let normS = s;
      if (lowS && isBiggerThanHalfOrder(s)) {
        normS = Fn.neg(s);
        recovery ^= 1;
      }
      return new Signature(r, normS, recovery);
    }
    return { seed, k2sig };
  }
  function sign(message, secretKey, opts = {}) {
    message = ensureBytes("message", message);
    const { seed, k2sig } = prepSig(message, secretKey, opts);
    const drbg = createHmacDrbg(hash.outputLen, Fn.BYTES, hmac2);
    const sig = drbg(seed, k2sig);
    return sig;
  }
  function tryParsingSig(sg) {
    let sig = void 0;
    const isHex = typeof sg === "string" || isBytes(sg);
    const isObj = !isHex && sg !== null && typeof sg === "object" && typeof sg.r === "bigint" && typeof sg.s === "bigint";
    if (!isHex && !isObj)
      throw new Error("invalid signature, expected Uint8Array, hex string or Signature instance");
    if (isObj) {
      sig = new Signature(sg.r, sg.s);
    } else if (isHex) {
      try {
        sig = Signature.fromBytes(ensureBytes("sig", sg), "der");
      } catch (derError) {
        if (!(derError instanceof DER.Err))
          throw derError;
      }
      if (!sig) {
        try {
          sig = Signature.fromBytes(ensureBytes("sig", sg), "compact");
        } catch (error) {
          return false;
        }
      }
    }
    if (!sig)
      return false;
    return sig;
  }
  function verify(signature, message, publicKey, opts = {}) {
    const { lowS, prehash, format } = validateSigOpts(opts, defaultSigOpts);
    publicKey = ensureBytes("publicKey", publicKey);
    message = validateMsgAndHash(ensureBytes("message", message), prehash);
    if ("strict" in opts)
      throw new Error("options.strict was renamed to lowS");
    const sig = format === void 0 ? tryParsingSig(signature) : Signature.fromBytes(ensureBytes("sig", signature), format);
    if (sig === false)
      return false;
    try {
      const P = Point.fromBytes(publicKey);
      if (lowS && sig.hasHighS())
        return false;
      const { r, s } = sig;
      const h = bits2int_modN(message);
      const is = Fn.inv(s);
      const u1 = Fn.create(h * is);
      const u2 = Fn.create(r * is);
      const R = Point.BASE.multiplyUnsafe(u1).add(P.multiplyUnsafe(u2));
      if (R.is0())
        return false;
      const v = Fn.create(R.x);
      return v === r;
    } catch (e) {
      return false;
    }
  }
  function recoverPublicKey(signature, message, opts = {}) {
    const { prehash } = validateSigOpts(opts, defaultSigOpts);
    message = validateMsgAndHash(message, prehash);
    return Signature.fromBytes(signature, "recovered").recoverPublicKey(message).toBytes();
  }
  return Object.freeze({
    keygen,
    getPublicKey,
    getSharedSecret,
    utils,
    lengths,
    Point,
    sign,
    verify,
    recoverPublicKey,
    Signature,
    hash
  });
}
function _weierstrass_legacy_opts_to_new(c) {
  const CURVE = {
    a: c.a,
    b: c.b,
    p: c.Fp.ORDER,
    n: c.n,
    h: c.h,
    Gx: c.Gx,
    Gy: c.Gy
  };
  const Fp = c.Fp;
  let allowedLengths = c.allowedPrivateKeyLengths ? Array.from(new Set(c.allowedPrivateKeyLengths.map((l) => Math.ceil(l / 2)))) : void 0;
  const Fn = Field(CURVE.n, {
    BITS: c.nBitLength,
    allowedLengths,
    modFromBytes: c.wrapPrivateKey
  });
  const curveOpts = {
    Fp,
    Fn,
    allowInfinityPoint: c.allowInfinityPoint,
    endo: c.endo,
    isTorsionFree: c.isTorsionFree,
    clearCofactor: c.clearCofactor,
    fromBytes: c.fromBytes,
    toBytes: c.toBytes
  };
  return { CURVE, curveOpts };
}
function _ecdsa_legacy_opts_to_new(c) {
  const { CURVE, curveOpts } = _weierstrass_legacy_opts_to_new(c);
  const ecdsaOpts = {
    hmac: c.hmac,
    randomBytes: c.randomBytes,
    lowS: c.lowS,
    bits2int: c.bits2int,
    bits2int_modN: c.bits2int_modN
  };
  return { CURVE, curveOpts, hash: c.hash, ecdsaOpts };
}
function _ecdsa_new_output_to_legacy(c, _ecdsa) {
  const Point = _ecdsa.Point;
  return Object.assign({}, _ecdsa, {
    ProjectivePoint: Point,
    CURVE: Object.assign({}, c, nLength(Point.Fn.ORDER, Point.Fn.BITS))
  });
}
function weierstrass(c) {
  const { CURVE, curveOpts, hash, ecdsaOpts } = _ecdsa_legacy_opts_to_new(c);
  const Point = weierstrassN(CURVE, curveOpts);
  const signs = ecdsa(Point, hash, ecdsaOpts);
  return _ecdsa_new_output_to_legacy(c, signs);
}

// node_modules/@noble/curves/esm/_shortw_utils.js
function createCurve(curveDef, defHash) {
  const create = (hash) => weierstrass({ ...curveDef, hash });
  return { ...create(defHash), create };
}

// node_modules/@noble/curves/esm/secp256k1.js
var secp256k1_CURVE = {
  p: BigInt("0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2f"),
  n: BigInt("0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141"),
  h: BigInt(1),
  a: BigInt(0),
  b: BigInt(7),
  Gx: BigInt("0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"),
  Gy: BigInt("0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8")
};
var secp256k1_ENDO = {
  beta: BigInt("0x7ae96a2b657c07106e64479eac3434e99cf0497512f58995c1396c28719501ee"),
  basises: [
    [BigInt("0x3086d221a7d46bcde86c90e49284eb15"), -BigInt("0xe4437ed6010e88286f547fa90abfe4c3")],
    [BigInt("0x114ca50f7a8e2f3f657c1108d9d44cfd8"), BigInt("0x3086d221a7d46bcde86c90e49284eb15")]
  ]
};
var _2n3 = /* @__PURE__ */ BigInt(2);
function sqrtMod(y) {
  const P = secp256k1_CURVE.p;
  const _3n3 = BigInt(3), _6n = BigInt(6), _11n = BigInt(11), _22n = BigInt(22);
  const _23n = BigInt(23), _44n = BigInt(44), _88n = BigInt(88);
  const b2 = y * y * y % P;
  const b3 = b2 * b2 * y % P;
  const b6 = pow2(b3, _3n3, P) * b3 % P;
  const b9 = pow2(b6, _3n3, P) * b3 % P;
  const b11 = pow2(b9, _2n3, P) * b2 % P;
  const b22 = pow2(b11, _11n, P) * b11 % P;
  const b44 = pow2(b22, _22n, P) * b22 % P;
  const b88 = pow2(b44, _44n, P) * b44 % P;
  const b176 = pow2(b88, _88n, P) * b88 % P;
  const b220 = pow2(b176, _44n, P) * b44 % P;
  const b223 = pow2(b220, _3n3, P) * b3 % P;
  const t1 = pow2(b223, _23n, P) * b22 % P;
  const t2 = pow2(t1, _6n, P) * b2 % P;
  const root = pow2(t2, _2n3, P);
  if (!Fpk1.eql(Fpk1.sqr(root), y))
    throw new Error("Cannot find square root");
  return root;
}
var Fpk1 = Field(secp256k1_CURVE.p, { sqrt: sqrtMod });
var secp256k1 = createCurve({ ...secp256k1_CURVE, Fp: Fpk1, lowS: true, endo: secp256k1_ENDO }, sha256);

// node_modules/@noble/hashes/esm/legacy.js
var Rho160 = /* @__PURE__ */ Uint8Array.from([
  7,
  4,
  13,
  1,
  10,
  6,
  15,
  3,
  12,
  0,
  9,
  5,
  2,
  14,
  11,
  8
]);
var Id160 = /* @__PURE__ */ (() => Uint8Array.from(new Array(16).fill(0).map((_, i) => i)))();
var Pi160 = /* @__PURE__ */ (() => Id160.map((i) => (9 * i + 5) % 16))();
var idxLR = /* @__PURE__ */ (() => {
  const L = [Id160];
  const R = [Pi160];
  const res = [L, R];
  for (let i = 0; i < 4; i++)
    for (let j of res)
      j.push(j[i].map((k) => Rho160[k]));
  return res;
})();
var idxL = /* @__PURE__ */ (() => idxLR[0])();
var idxR = /* @__PURE__ */ (() => idxLR[1])();
var shifts160 = /* @__PURE__ */ [
  [11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8],
  [12, 13, 11, 15, 6, 9, 9, 7, 12, 15, 11, 13, 7, 8, 7, 7],
  [13, 15, 14, 11, 7, 7, 6, 8, 13, 14, 13, 12, 5, 5, 6, 9],
  [14, 11, 12, 14, 8, 6, 5, 5, 15, 12, 15, 14, 9, 9, 8, 6],
  [15, 12, 13, 13, 9, 5, 8, 6, 14, 11, 12, 11, 8, 6, 5, 5]
].map((i) => Uint8Array.from(i));
var shiftsL160 = /* @__PURE__ */ idxL.map((idx, i) => idx.map((j) => shifts160[i][j]));
var shiftsR160 = /* @__PURE__ */ idxR.map((idx, i) => idx.map((j) => shifts160[i][j]));
var Kl160 = /* @__PURE__ */ Uint32Array.from([
  0,
  1518500249,
  1859775393,
  2400959708,
  2840853838
]);
var Kr160 = /* @__PURE__ */ Uint32Array.from([
  1352829926,
  1548603684,
  1836072691,
  2053994217,
  0
]);
function ripemd_f(group, x, y, z) {
  if (group === 0)
    return x ^ y ^ z;
  if (group === 1)
    return x & y | ~x & z;
  if (group === 2)
    return (x | ~y) ^ z;
  if (group === 3)
    return x & z | y & ~z;
  return x ^ (y | ~z);
}
var BUF_160 = /* @__PURE__ */ new Uint32Array(16);
var RIPEMD160 = class extends HashMD {
  constructor() {
    super(64, 20, 8, true);
    this.h0 = 1732584193 | 0;
    this.h1 = 4023233417 | 0;
    this.h2 = 2562383102 | 0;
    this.h3 = 271733878 | 0;
    this.h4 = 3285377520 | 0;
  }
  get() {
    const { h0, h1, h2, h3, h4 } = this;
    return [h0, h1, h2, h3, h4];
  }
  set(h0, h1, h2, h3, h4) {
    this.h0 = h0 | 0;
    this.h1 = h1 | 0;
    this.h2 = h2 | 0;
    this.h3 = h3 | 0;
    this.h4 = h4 | 0;
  }
  process(view, offset) {
    for (let i = 0; i < 16; i++, offset += 4)
      BUF_160[i] = view.getUint32(offset, true);
    let al = this.h0 | 0, ar = al, bl = this.h1 | 0, br = bl, cl = this.h2 | 0, cr = cl, dl = this.h3 | 0, dr = dl, el = this.h4 | 0, er = el;
    for (let group = 0; group < 5; group++) {
      const rGroup = 4 - group;
      const hbl = Kl160[group], hbr = Kr160[group];
      const rl = idxL[group], rr = idxR[group];
      const sl = shiftsL160[group], sr = shiftsR160[group];
      for (let i = 0; i < 16; i++) {
        const tl = rotl(al + ripemd_f(group, bl, cl, dl) + BUF_160[rl[i]] + hbl, sl[i]) + el | 0;
        al = el, el = dl, dl = rotl(cl, 10) | 0, cl = bl, bl = tl;
      }
      for (let i = 0; i < 16; i++) {
        const tr = rotl(ar + ripemd_f(rGroup, br, cr, dr) + BUF_160[rr[i]] + hbr, sr[i]) + er | 0;
        ar = er, er = dr, dr = rotl(cr, 10) | 0, cr = br, br = tr;
      }
    }
    this.set(this.h1 + cl + dr | 0, this.h2 + dl + er | 0, this.h3 + el + ar | 0, this.h4 + al + br | 0, this.h0 + bl + cr | 0);
  }
  roundClean() {
    clean(BUF_160);
  }
  destroy() {
    this.destroyed = true;
    clean(this.buffer);
    this.set(0, 0, 0, 0, 0);
  }
};
var ripemd160 = /* @__PURE__ */ createHasher(() => new RIPEMD160());

// node_modules/@noble/hashes/esm/ripemd160.js
var ripemd1602 = ripemd160;

// node_modules/@inversealtruism/csd-crypto/dist/index.js
function hash160(bytes) {
  return hx(ripemd1602(sha2562(bytes)));
}
function addrFromPub(pub33) {
  return hash160(hb(pub33));
}
var HEX40 = /^[0-9a-fA-F]{40}$/;
function addrFromScriptPubkey(spk) {
  if (typeof spk !== "string") return null;
  const t = rustTrim(spk);
  const h = t.startsWith("0x") ? t.slice(2) : t;
  return HEX40.test(h) ? "0x" + h.toLowerCase() : null;
}
function verifyDigest(sig64, pub33, digestHex) {
  try {
    const s = hb(sig64), p = hb(pub33), d = hb(digestHex);
    if (s.length !== 64 || p.length !== 33 || d.length !== 32) return false;
    if (secp256k1.Signature.fromCompact(s).hasHighS()) return false;
    return secp256k1.verify(s, d, p, { lowS: true, format: "compact" });
  } catch {
    return false;
  }
}
function parseScriptSig(scriptSig) {
  if (typeof scriptSig !== "string") return null;
  const h = strip0x(scriptSig).toLowerCase();
  if (h.length < 2 + 128 + 2 + 66) return null;
  if (h.slice(0, 2) !== "40") return null;
  if (h.slice(130, 132) !== "21") return null;
  const sig = h.slice(2, 130), pub = h.slice(132, 198);
  if (!/^[0-9a-f]{128}$/.test(sig) || !/^[0-9a-f]{66}$/.test(pub)) return null;
  return { sig64: "0x" + sig, pub33: "0x" + pub };
}
function recoverSigner(scriptSig, digestHex) {
  if (typeof scriptSig !== "string") return null;
  const h = strip0x(scriptSig).toLowerCase();
  if (h.length !== 198) return null;
  const p = parseScriptSig(h);
  if (!p) return null;
  try {
    if (!verifyDigest(p.sig64, p.pub33, digestHex)) return null;
    return addrFromPub(p.pub33).toLowerCase();
  } catch {
    return null;
  }
}
function authorOf(tx, prevoutScriptPubkey) {
  const in0 = tx.inputs?.[0];
  if (!in0) return null;
  const owner = addrFromScriptPubkey(prevoutScriptPubkey);
  if (!owner) return null;
  let digest;
  try {
    digest = sighash(tx);
  } catch {
    return null;
  }
  return recoverSigner(in0.scriptSig, digest) === owner ? owner : null;
}
var TXID = /^0x[0-9a-f]{64}$/;
function recordAuthor(tx, sourceTx, at) {
  if (!isHeight(at?.height) || !isPqHeight(at.pqHeight)) return null;
  const in0 = tx?.inputs?.[0];
  if (!in0) return null;
  if (isCoinbaseInput(in0)) return null;
  if (typeof in0.prevTxid !== "string" || !TXID.test(in0.prevTxid)) return null;
  if (!Number.isSafeInteger(in0.vout) || in0.vout < 0 || in0.vout > 4294967295) return null;
  if (!sourceTx) return null;
  let sourceId;
  try {
    serialize(tx);
    sourceId = txid(sourceTx);
  } catch {
    return null;
  }
  if (sourceId !== in0.prevTxid) return null;
  const spk = sourceTx.outputs[in0.vout]?.scriptPubkey;
  const owner = addrFromScriptPubkey(spk);
  if (!owner) return null;
  if (at.pqHeight !== null && at.height >= at.pqHeight && isNewSigArea(hb(in0.scriptSig))) return owner;
  return authorOf(tx, spk);
}
var PUB32 = new RegExp(`^0x[0-9a-f]{${2 * SLH_PUB_BYTES}}$`);
var taggedPub = (pub32) => {
  if (typeof pub32 !== "string" || !PUB32.test(pub32)) throw new Error(`an SLH-DSA public key is 0x and ${2 * SLH_PUB_BYTES} lower-case hex digits`);
  return concatBytes(Uint8Array.of(SCRIPTSIG_NEW_TAG), hb(pub32));
};
function keyCommitment(pub32) {
  return hx(taggedHash(KEY_COMMIT_TAG, taggedPub(pub32)));
}

// node_modules/@inversealtruism/csd-tx/dist/index.js
function rulesAt(at) {
  const h = at.pqHeight === void 0 ? PQ_HEIGHT : at.pqHeight;
  if (!isPqHeight(h)) return { error: `pqHeight must be a height above 0 or null, not ${String(h)}` };
  if (h === null) return { pq: false };
  const height = at.height;
  if (!isHeight(height))
    return { error: `the fork height ${h} is named, so height, the height of the block the transaction is built for, is required (not ${String(height)}): the rules differ on its two sides` };
  return { pq: height >= h };
}
var LEAST_CHANGE = DEFAULT_MIN_FEE_TX + MIN_OUTPUT_VALUE;
var soleFloor = (pq) => pq ? MIN_OUTPUT_VALUE : 1;
function settle(change, fee, cap, outputs, pq) {
  if (!pq || outputs === 0 || change <= 0 || change >= LEAST_CHANGE) return { change, fee };
  if (fee + change <= cap) return { change: 0, fee: fee + change };
  return change < MIN_OUTPUT_VALUE ? null : { change, fee };
}
var amount = (name, v) => {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) throw new RangeError(`${name} must be a non-negative safe integer, not ${String(v)}`);
  return v;
};
var pqAt = (fn, at) => {
  const rules = rulesAt(at);
  if ("error" in rules) throw new RangeError(`${fn}: ${rules.error}`);
  return rules.pq;
};
function settleChange(p, at) {
  const pq = pqAt("settleChange", at);
  return settle(amount("change", p.change), amount("fee", p.fee), amount("cap", p.cap), amount("outputs", p.outputs), pq);
}
function soleOutputFloor(at) {
  return soleFloor(pqAt("soleOutputFloor", at));
}
function selectInputs(utxos, need, exclude, height, pqHeight = PQ_HEIGHT) {
  const rules = rulesAt({ height, pqHeight });
  if ("error" in rules) throw new RangeError(`selectInputs: ${rules.error}`);
  return select(utxos, need, exclude, rules.pq);
}
function select(utxos, need, exclude, pq) {
  const take = (pool) => {
    const inputs = [];
    let total = 0;
    for (const x of [...pool].sort((a, b) => Number(b.value) - Number(a.value))) {
      const v = Number(x.value);
      total += v;
      if (!Number.isSafeInteger(total)) return null;
      inputs.push({ txid: x.txid, vout: Number(x.vout), value: v });
      if (inputs.length > MAX_TX_INPUTS) return null;
      if (total >= need) return { inputs, total };
    }
    return null;
  };
  return inPools(spendable(utxos, exclude, pq), take);
}
function inPools(coins, take) {
  return take(coins.filter((x) => !x.coinbase)) ?? take(coins);
}
function spendable(utxos, exclude, pq) {
  const seen = /* @__PURE__ */ new Set();
  return utxos.filter((x) => {
    const c = Number(x.confirmations ?? 0);
    if (!Number.isFinite(c) || c < 1) return false;
    if (pq && x.coinbase && c < COINBASE_MATURITY) return false;
    const v = Number(x.value);
    if (!Number.isFinite(v) || v <= 0 || !Number.isSafeInteger(v)) return false;
    const key = `${strip0x(String(x.txid).toLowerCase())}:${Number(x.vout)}`;
    if (exclude && (exclude.has(key) || exclude.has(`0x${key}`))) return false;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
var bytesArr = (hex2) => Array.from(hb(hex2));
function u64Json(v, field) {
  if (typeof v === "number" && !Number.isInteger(v)) throw new Error(`${field} must be an integer, got ${v}`);
  const n = typeof v === "bigint" ? v : BigInt(v);
  if (n < 0n) throw new Error(`${field} must be non-negative, got ${v}`);
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`${field}=${v} exceeds JSON-safe u64 range (2^53-1); cannot submit without value corruption`);
  return Number(n);
}
function appToJson(app) {
  if (app.type === "None") return "None";
  if (app.type === "Propose") return { Propose: { domain: app.domain, payload_hash: bytesArr(app.payloadHash), uri: app.uri, expires_epoch: u64Json(app.expiresEpoch, "expires_epoch") } };
  return { Attest: { proposal_id: bytesArr(app.proposalId), score: app.score, confidence: app.confidence } };
}
function txToNodeJson(tx) {
  return {
    version: tx.version,
    locktime: tx.locktime,
    app: appToJson(tx.app),
    inputs: tx.inputs.map((i) => ({ prevout: { txid: bytesArr(i.prevTxid), vout: i.vout }, script_sig: bytesArr(i.scriptSig) })),
    outputs: tx.outputs.map((o) => ({ value: u64Json(o.value, "output.value"), script_pubkey: bytesArr(o.scriptPubkey) }))
  };
}
var DRY_DIGEST = `0x${"00".repeat(32)}`;
var MAX_FEE_BACKSTOP = 1e8;
var MAX_FEE_INPUT_FRACTION = 0.1;
function feeCap(inTotal) {
  return Math.max(MAX_FEE_BACKSTOP, Math.floor(inTotal * MAX_FEE_INPUT_FRACTION));
}
function keyRecordTiming(next, keyRecordsFrom = KEY_RECORDS_FROM) {
  const height = next?.height, k = next?.keyRecordsFrom;
  if (!next || !isHeight(height) || !(k === null || isHeight(k)))
    return { ok: false, error: "key record: next.height must be the next block's height and next.keyRecordsFrom a height or null" };
  if (k === 0)
    return { ok: false, error: "next.keyRecordsFrom is 0, which no node names (an unnamed height reads as null): a record made now may bind nothing. Nothing was signed." };
  if (k === null)
    return { ok: false, error: "no height that key records count from is named, so a record made now may bind nothing. Nothing was signed." };
  if (!isKeyRecordsFrom(keyRecordsFrom))
    return { ok: false, error: `key record: keyRecordsFrom must be a height from 1 to 2^32 - 1 or null, not ${String(keyRecordsFrom)}. Nothing was signed.` };
  if (keyRecordsFrom !== null && k !== keyRecordsFrom)
    return { ok: false, error: `next.keyRecordsFrom is ${k} and this build counts key records from block ${keyRecordsFrom}: a record carries only the height this build names. Nothing was signed.` };
  if (!isKeyRecordsFrom(k))
    return { ok: false, error: `next.keyRecordsFrom ${k} does not fit a transaction's 32-bit locktime, which a key record carries it in. Nothing was signed.` };
  if (height <= k)
    return { ok: false, error: `key records count from block ${k} and the next block is ${height}: a key record signs only once the tip has reached block ${k}. Nothing was signed.` };
  return { ok: true, keyRecordsFrom: k, height };
}
var KEY_RECORD_EXPIRY_EPOCHS = 24;
function keyRecordExpiry(nextHeight) {
  if (!isHeight(nextHeight)) throw new RangeError(`keyRecordExpiry: ${String(nextHeight)} is not a height`);
  return epochOf(nextHeight) + KEY_RECORD_EXPIRY_EPOCHS;
}

// node_modules/@inversealtruism/cairnx-core/dist/index.js
var DOMAIN = "cairnx:v1";
var ACTIVATION_HEIGHT = 29860;
var beforeActivation = (height) => height < ACTIVATION_HEIGHT;
var isChainHeight = (height) => Number.isSafeInteger(height);
var V11_HEIGHT = 29960;
var V12_HEIGHT = 30300;
var V13_HEIGHT = 31100;
var V14_HEIGHT = 31400;
var V15_HEIGHT = 32e3;
var V16_HEIGHT = 33600;
var V17_HEIGHT = 34e3;
var NAME_TERM_EPOCHS = 8760;
var NAME_GRACE_EPOCHS = 720;
var NAME_PREMIUM_START = 20n;
var NAME_PREMIUM_DECAY_EPOCHS = 720;
function expiredClaimFee(name, epochsPastGraceEnd, height) {
  const base = nameRegFee(name, height);
  if (epochsPastGraceEnd >= NAME_PREMIUM_DECAY_EPOCHS) return base;
  const left = BigInt(NAME_PREMIUM_DECAY_EPOCHS - epochsPastGraceEnd);
  const mult = 1n + (NAME_PREMIUM_START - 1n) * left / BigInt(NAME_PREMIUM_DECAY_EPOCHS);
  return base * mult;
}
var MAX_RECORD_BYTES = MAX_URI_BYTES;
var MAX_AMOUNT = (1n << 96n) - 1n;
var MAX_TOKEN_DECIMALS = 8;
var SCORE_FILL = 100;
var SCORE_CANCEL = 0;
var SCORE_CLAIM = 50;
var CLAIM_WINDOW_BLOCKS = 15;
var CLAIM_WINDOW_BLOCKS_V20 = 40;
var CLAIM_FILL_GRACE_BLOCKS = 5;
var MAX_ACTIVE_CLAIMS = 3;
var CLAIM_COOLDOWN_BLOCKS = 15;
var FCLAIM_MAX_EPOCH_AHEAD = 2;
var FILL_TIP_MARGIN = 4;
var CONF_TOKEN_FILL = 1e6;
var TREASURY_ADDR = "0x6b09ce74e6070ebc982ab0fb793a211c4d24f016";
var FEE_BPS = 100;
var FEE_BPS_V16 = 150;
var REBATE_FLAT = 25000000n;
var REBATE_BPS = 50;
var DEPLOY_FEE = 1e8;
var CONVENTION_MIN_FEE_PROPOSE = 25000000n;
var CONVENTION_MIN_FEE_ATTEST = 5000000n;
var V18_HEIGHT = 4e4;
var NAME_FEE_SHORT_V18 = 670000000n;
var NAME_FEE_V18 = 300000000n;
var V24_HEIGHT = 46400;
var NAME_FEE_LEN3_V24 = 1500000000n;
var NAME_FEE_LEN4_V24 = 1000000000n;
var NAME_FEE_MID_V24 = 500000000n;
var NAME_FEE_LONG_V24 = 300000000n;
var V19_HEIGHT = 36700;
var V20_HEIGHT = 38400;
var V21_HEIGHT = 40100;
var MAX_OFFER_EPOCHS = 168;
var V22_HEIGHT = 41300;
var V23_HEIGHT = 52e3;
var ZERO_ADDR = "0x" + "00".repeat(20);
var PKEY = /^[a-z0-9](?:[a-z0-9.-]{0,30}[a-z0-9])?$/;
var PROFILE_MAX_KEYS = 16;
var PROFILE_MAX_VALUE_BYTES = 256;
function nameRegFee(name, height) {
  if (height >= V24_HEIGHT) {
    const ln = name.length;
    if (ln <= 3) return NAME_FEE_LEN3_V24;
    if (ln === 4) return NAME_FEE_LEN4_V24;
    if (ln <= 9) return NAME_FEE_MID_V24;
    return NAME_FEE_LONG_V24;
  }
  if (height >= V18_HEIGHT) return name.length <= 4 ? NAME_FEE_SHORT_V18 : NAME_FEE_V18;
  const n = name.length;
  if (n <= 3) return 500000000n;
  if (n === 4) return 200000000n;
  if (n === 5) return 100000000n;
  if (n <= 9) return 50000000n;
  return 10000000n;
}
var tradeFee = (want, bps = FEE_BPS) => (want * BigInt(bps) + 9999n) / 10000n;
var makerRebate = (value) => REBATE_FLAT + (value * BigInt(REBATE_BPS) + 9999n) / 10000n;
var TICKER_RE = /^[A-Z][A-Z0-9]{2,11}$/;
var ADDR_RE = /^0x[0-9a-f]{40}$/;
var AMOUNT_RE = /^(0|[1-9][0-9]*)$/;
var isFee = (v) => typeof v === "string" && v.length <= 20 && AMOUNT_RE.test(v) && BigInt(v) < 1n << 64n;
var NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
var HASH_RE = /^0x[0-9a-f]{64}$/;
var SALT_RE = /^[0-9a-fA-F]{16,128}$/;
var RESERVED_NAMES = /* @__PURE__ */ new Set(["csd", "treasury", "admin", "official", "root", "www", "support"]);
var COMMIT_MAX_BLOCKS = 8 * EPOCH_LEN;
var V25_HEIGHT = 46440;
var REG_COMMIT_MAX_BLOCKS = 8;
var REG_FINALIZE_GRACE_BLOCKS = 20;
var MAX_PENDING_REG = 3;
var FINALIZE_TIP_MARGIN = 2;
var V26_HEIGHT = 46480;
var V27_HEIGHT = 46520;
var V28_HEIGHT = 6e4;
var V29_HEIGHT = 88e3;
var claimWindowAt = (height) => height >= V20_HEIGHT ? CLAIM_WINDOW_BLOCKS_V20 : CLAIM_WINDOW_BLOCKS;
var FCLAIM_WINDOW_MIN = CLAIM_WINDOW_BLOCKS_V20 + CLAIM_FILL_GRACE_BLOCKS + 1;
var claimWindowOf = (claimUntilHeight, claimTxid) => {
  if (claimTxid !== void 0) return FCLAIM_WINDOW_MIN;
  return claimUntilHeight - CLAIM_WINDOW_BLOCKS_V20 >= V20_HEIGHT ? CLAIM_WINDOW_BLOCKS_V20 : CLAIM_WINDOW_BLOCKS;
};
var claimGraceOf = (claimUntilHeight, claimTxid) => claimTxid !== void 0 ? 0 : claimUntilHeight - CLAIM_WINDOW_BLOCKS_V20 >= V20_HEIGHT ? CLAIM_FILL_GRACE_BLOCKS : 0;
var fclaimEpochFor = (tipHeight, offerExpiresEpoch) => Math.min(epochOf(tipHeight + CLAIM_WINDOW_BLOCKS_V20 + CLAIM_FILL_GRACE_BLOCKS), offerExpiresEpoch);
var fclaimHoldEnd = (expiresEpoch) => (expiresEpoch + 1) * EPOCH_LEN - 1;
var offerExpiryHeightOf = (expiresEpoch, anchorHeight) => {
  const raw = (Number(expiresEpoch ?? 0) + 1) * EPOCH_LEN;
  if (anchorHeight >= V22_HEIGHT) return raw;
  const capped = (epochOf(anchorHeight) + MAX_OFFER_EPOCHS + 1) * EPOCH_LEN;
  return Math.min(raw, Math.max(V21_HEIGHT, capped));
};
var offerFillTooLate = (expiresAt, tip) => expiresAt - 1 < tip + FILL_TIP_MARGIN;
var isNameGive = (g) => typeof g.name === "string";
var isTokenWant = (w) => typeof w.ticker === "string";
function amountOrCode(s, allowZero) {
  if (typeof s !== "string" || !AMOUNT_RE.test(s)) return "RECORD_BAD_AMOUNT";
  const v = BigInt(s);
  if (v > MAX_AMOUNT) return "RECORD_AMOUNT_TOO_LARGE";
  if (v === 0n && !allowZero) return "RECORD_AMOUNT_ZERO";
  return v;
}
function parseAmount(s, opts = {}) {
  const v = amountOrCode(s, Boolean(opts.allowZero));
  return typeof v === "bigint" ? v : null;
}
var amountFault = (s, allowZero = false) => {
  const v = amountOrCode(s, allowZero);
  return typeof v === "bigint" ? null : v;
};
var isAddr = (a) => typeof a === "string" && ADDR_RE.test(a);
var isTicker = (t) => typeof t === "string" && TICKER_RE.test(t);
var isHash = (h) => typeof h === "string" && HASH_RE.test(h);
var nameFault = (n) => typeof n !== "string" || !NAME_RE.test(n) ? "RECORD_BAD_NAME" : RESERVED_NAMES.has(n) ? "RECORD_NAME_RESERVED" : null;
var isName = (n) => nameFault(n) === null;
function nameCommit(name, salt, owner) {
  return payloadHash({ t: "cairnx:name:commit:v1", name, salt, owner: owner.toLowerCase() });
}
function isWellFormedDeep(v) {
  if (typeof v === "string") return isWellFormedUtf16(v);
  if (Array.isArray(v)) return v.every(isWellFormedDeep);
  if (v && typeof v === "object") {
    for (const [k, val] of Object.entries(v)) {
      if (!isWellFormedUtf16(k)) return false;
      if (!isWellFormedDeep(val)) return false;
    }
  }
  return true;
}
var onlyKeys = (r, allowed) => Object.keys(r).every((k) => allowed.has(k));
var DEPLOY_KEYS = /* @__PURE__ */ new Set(["v", "t", "ticker", "name", "decimals", "supply", "mint", "mintLimit"]);
var MINT_KEYS = /* @__PURE__ */ new Set(["v", "t", "ticker", "amount"]);
var TRANSFER_KEYS = /* @__PURE__ */ new Set(["v", "t", "ticker", "to", "amount", "memo", "ts"]);
var OFFER_KEYS = /* @__PURE__ */ new Set(["v", "t", "give", "want", "min", "bid", "taker", "memo", "ts"]);
var BID_KEYS = /* @__PURE__ */ new Set(["v", "t", "want", "give", "memo", "ts"]);
var NAME_KEYS = /* @__PURE__ */ new Set(["v", "t", "name", "salt"]);
var NFINALIZE_KEYS = /* @__PURE__ */ new Set(["v", "t", "name", "salt"]);
var NPROFILE_KEYS = /* @__PURE__ */ new Set(["v", "t", "name", "p"]);
var FCLAIM_KEYS = /* @__PURE__ */ new Set(["v", "t", "offer"]);
function parseRecord(uri, payloadHashHex) {
  const r = recordOrCode(uri, payloadHashHex);
  return typeof r === "string" ? null : r;
}
function explainRecord(uri, payloadHashHex) {
  const r = recordOrCode(uri, payloadHashHex);
  return typeof r === "string" ? { ok: false, code: r } : { ok: true, record: r };
}
function recordOrCode(uri, payloadHashHex) {
  if (new TextEncoder().encode(uri).length > MAX_RECORD_BYTES) return "RECORD_TOO_LARGE";
  let obj;
  try {
    obj = JSON.parse(uri);
  } catch {
    return "RECORD_NOT_OBJECT";
  }
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) return "RECORD_NOT_OBJECT";
  try {
    if (canonicalJson(obj) !== uri) return "RECORD_NOT_CANONICAL";
  } catch {
    return "RECORD_NOT_CANONICAL";
  }
  try {
    if (payloadHash(obj).toLowerCase() !== payloadHashHex.toLowerCase()) return "RECORD_HASH_MISMATCH";
  } catch {
    return "RECORD_HASH_MISMATCH";
  }
  if (!isWellFormedDeep(obj)) return "RECORD_LONE_SURROGATE";
  const r = obj;
  if (r.v !== 1 || typeof r.t !== "string") return "RECORD_NOT_V1";
  let fault;
  switch (r.t) {
    case "deploy": {
      if (!onlyKeys(r, DEPLOY_KEYS)) return "RECORD_EXTRA_KEY";
      if (!isTicker(r.ticker)) return "RECORD_BAD_TICKER";
      if (r.name !== void 0 && (typeof r.name !== "string" || r.name.length > 32)) return "RECORD_BAD_TEXT";
      if (typeof r.decimals !== "number" || !Number.isInteger(r.decimals) || r.decimals < 0 || r.decimals > MAX_TOKEN_DECIMALS) return "RECORD_BAD_DECIMALS";
      if (fault = amountFault(r.supply)) return fault;
      if (r.mint !== "open" && r.mint !== "issuer") return "RECORD_BAD_MINT_MODE";
      if (r.mint === "open" && (fault = amountFault(r.mintLimit))) return fault;
      if (r.mint === "issuer" && r.mintLimit !== void 0) return "RECORD_BAD_SHAPE";
      return r;
    }
    case "mint": {
      if (!onlyKeys(r, MINT_KEYS)) return "RECORD_EXTRA_KEY";
      if (!isTicker(r.ticker)) return "RECORD_BAD_TICKER";
      if (r.amount !== void 0 && (fault = amountFault(r.amount))) return fault;
      return r;
    }
    case "transfer": {
      if (!onlyKeys(r, TRANSFER_KEYS)) return "RECORD_EXTRA_KEY";
      if (!isTicker(r.ticker)) return "RECORD_BAD_TICKER";
      if (!isAddr(r.to)) return "RECORD_BAD_ADDRESS";
      if (fault = amountFault(r.amount)) return fault;
      if (r.memo !== void 0 && (typeof r.memo !== "string" || r.memo.length > 64)) return "RECORD_BAD_TEXT";
      if (r.ts !== void 0 && (typeof r.ts !== "number" || !Number.isSafeInteger(r.ts))) return "RECORD_BAD_TS";
      return r;
    }
    case "offer": {
      if (!onlyKeys(r, OFFER_KEYS)) return "RECORD_EXTRA_KEY";
      const g = r.give;
      const w = r.want;
      if (!g || !w || typeof g !== "object" || Array.isArray(g) || typeof w !== "object" || Array.isArray(w)) return "RECORD_BAD_SHAPE";
      const gKeys = Object.keys(g).sort().join(",");
      if (gKeys === "amount,ticker") {
        if (!isTicker(g.ticker)) return "RECORD_BAD_TICKER";
        if (fault = amountFault(g.amount)) return fault;
      } else if (gKeys === "name") {
        if (fault = nameFault(g.name)) return fault;
      } else return "RECORD_BAD_SHAPE";
      const wKeys = Object.keys(w).filter((k) => k !== "payto").sort().join(",");
      if (wKeys === "value") {
        if (fault = amountFault(w.value, true)) return fault;
      } else if (wKeys === "amount,ticker") {
        if (!isTicker(w.ticker)) return "RECORD_BAD_TICKER";
        if (fault = amountFault(w.amount, true)) return fault;
        if (gKeys === "amount,ticker" && w.ticker === g.ticker) return "RECORD_SAME_TOKEN";
        if (r.min !== void 0) return "RECORD_BAD_SHAPE";
      } else return "RECORD_BAD_SHAPE";
      if (w.payto !== void 0 && !isAddr(w.payto)) return "RECORD_BAD_ADDRESS";
      if (r.min !== void 0) {
        if (gKeys !== "amount,ticker" || wKeys !== "value") return "RECORD_BAD_SHAPE";
        if (fault = amountFault(r.min)) return fault;
        if (parseAmount(r.min) > parseAmount(w.value, { allowZero: true })) return "RECORD_MIN_ABOVE_WANT";
      }
      if (r.bid !== void 0 && !isHash(r.bid)) return "RECORD_BAD_HASH";
      if (r.taker !== void 0 && !isAddr(r.taker)) return "RECORD_BAD_ADDRESS";
      if (r.memo !== void 0 && (typeof r.memo !== "string" || r.memo.length > 64)) return "RECORD_BAD_TEXT";
      if (r.ts !== void 0 && (typeof r.ts !== "number" || !Number.isSafeInteger(r.ts))) return "RECORD_BAD_TS";
      return r;
    }
    case "ocancel": {
      if (r.ticker !== void 0 && r.name !== void 0) return "RECORD_BAD_SHAPE";
      if (r.ticker !== void 0 && !isTicker(r.ticker)) return "RECORD_BAD_TICKER";
      if (r.name !== void 0 && (fault = nameFault(r.name))) return fault;
      const n = Object.keys(r).length;
      if (n !== 2 + (r.ticker !== void 0 ? 1 : 0) + (r.name !== void 0 ? 1 : 0)) return "RECORD_EXTRA_KEY";
      return r;
    }
    case "bid": {
      if (!onlyKeys(r, BID_KEYS)) return "RECORD_EXTRA_KEY";
      const w = r.want;
      const g = r.give;
      if (!w || !g || typeof w !== "object" || Array.isArray(w) || typeof g !== "object" || Array.isArray(g)) return "RECORD_BAD_SHAPE";
      const wKeys = Object.keys(w).sort().join(",");
      if (wKeys === "amount,ticker") {
        if (!isTicker(w.ticker)) return "RECORD_BAD_TICKER";
        if (fault = amountFault(w.amount)) return fault;
      } else if (wKeys === "name") {
        if (fault = nameFault(w.name)) return fault;
      } else return "RECORD_BAD_SHAPE";
      if (Object.keys(g).sort().join(",") !== "value") return "RECORD_BAD_SHAPE";
      if (fault = amountFault(g.value)) return fault;
      if (r.memo !== void 0 && (typeof r.memo !== "string" || r.memo.length > 64)) return "RECORD_BAD_TEXT";
      if (r.ts !== void 0 && (typeof r.ts !== "number" || !Number.isSafeInteger(r.ts))) return "RECORD_BAD_TS";
      return r;
    }
    // ── names (v1.1) ──
    case "ncommit": {
      if (!isHash(r.commit)) return "RECORD_BAD_HASH";
      if (Object.keys(r).length !== 3) return "RECORD_EXTRA_KEY";
      return r;
    }
    case "name": {
      if (!onlyKeys(r, NAME_KEYS)) return "RECORD_EXTRA_KEY";
      if (fault = nameFault(r.name)) return fault;
      if (r.salt !== void 0 && (typeof r.salt !== "string" || !SALT_RE.test(r.salt))) return "RECORD_BAD_SALT";
      return r;
    }
    case "nfinalize": {
      if (!onlyKeys(r, NFINALIZE_KEYS)) return "RECORD_EXTRA_KEY";
      if (fault = nameFault(r.name)) return fault;
      if (typeof r.salt !== "string" || !SALT_RE.test(r.salt)) return "RECORD_BAD_SALT";
      return r;
    }
    case "nxfer": {
      if (fault = nameFault(r.name)) return fault;
      if (!isAddr(r.to)) return "RECORD_BAD_ADDRESS";
      if (Object.keys(r).length !== 4) return "RECORD_EXTRA_KEY";
      return r;
    }
    case "nset": {
      if (fault = nameFault(r.name)) return fault;
      if (!isAddr(r.addr)) return "RECORD_BAD_ADDRESS";
      if (Object.keys(r).length !== 4) return "RECORD_EXTRA_KEY";
      return r;
    }
    // ── v1.5 ──
    case "nrenew": {
      if (fault = nameFault(r.name)) return fault;
      if (Object.keys(r).length !== 3) return "RECORD_EXTRA_KEY";
      return r;
    }
    case "nprofile": {
      if (!onlyKeys(r, NPROFILE_KEYS)) return "RECORD_EXTRA_KEY";
      if (fault = nameFault(r.name)) return fault;
      const p = r.p;
      if (!p || typeof p !== "object" || Array.isArray(p)) return "RECORD_BAD_SHAPE";
      const keys = Object.keys(p);
      if (keys.length > PROFILE_MAX_KEYS) return "RECORD_PROFILE_TOO_MANY_KEYS";
      for (const k of keys) {
        if (!PKEY.test(k)) return "RECORD_PROFILE_BAD_KEY";
        const val = p[k];
        if (typeof val !== "string") return "RECORD_PROFILE_BAD_VALUE";
        if (new TextEncoder().encode(val).length > PROFILE_MAX_VALUE_BYTES) return "RECORD_PROFILE_VALUE_TOO_LONG";
      }
      return r;
    }
    case "tmeta": {
      if (!isTicker(r.ticker)) return "RECORD_BAD_TICKER";
      if (typeof r.hash !== "string" || !HASH_RE.test(r.hash)) return "RECORD_BAD_HASH";
      if (Object.keys(r).length !== 4) return "RECORD_EXTRA_KEY";
      return r;
    }
    case "fclaim": {
      if (!onlyKeys(r, FCLAIM_KEYS)) return "RECORD_EXTRA_KEY";
      if (!isHash(r.offer)) return "RECORD_BAD_HASH";
      return r;
    }
    default:
      return "RECORD_UNKNOWN_TYPE";
  }
}
var RecordError = class extends Error {
  code;
  constructor(code) {
    super(`record does not validate against CONVENTION.md (${code})`);
    this.name = "RecordError";
    this.code = code;
  }
};
function buildRecord(record) {
  const uri = canonicalJson(record);
  const ph = payloadHash(record);
  const back = explainRecord(uri, ph);
  if (!back.ok) throw new RecordError(back.code);
  return { record, uri, payloadHash: ph };
}
var deploy = (r) => buildRecord({ v: 1, t: "deploy", ...r });
var mint = (r) => buildRecord({ v: 1, t: "mint", ...r });
var transfer = (r) => buildRecord({ v: 1, t: "transfer", ...r });
var offer = (r) => buildRecord({ v: 1, t: "offer", ...r });
var bid = (r) => buildRecord({ v: 1, t: "bid", ...r });
var offerCancelAll = (r = {}) => buildRecord({ v: 1, t: "ocancel", ...r });
var nameCommitRecord = (r) => buildRecord({ v: 1, t: "ncommit", ...r });
var nameClaim = (r) => buildRecord({ v: 1, t: "name", ...r });
var nameFinalize = (r) => buildRecord({ v: 1, t: "nfinalize", ...r });
var nameXfer = (r) => buildRecord({ v: 1, t: "nxfer", ...r });
var nameSet = (r) => buildRecord({ v: 1, t: "nset", ...r });
var nameRenew = (r) => buildRecord({ v: 1, t: "nrenew", ...r });
var tokenMeta = (r) => buildRecord({ v: 1, t: "tmeta", ...r });
var nameProfile = (r) => buildRecord({ v: 1, t: "nprofile", ...r });
var fclaim = (r) => buildRecord({ v: 1, t: "fclaim", ...r });
var TABLE = {
  TOKEN_DEPLOYED: "applied",
  TOKEN_MINTED: "applied",
  TOKEN_TRANSFERRED: "applied",
  TOKEN_META_SET: "applied",
  NAME_COMMITTED: "applied",
  NAME_REGISTERED: "applied",
  NAME_REGISTERED_DISPLACED: "applied",
  NAME_RESERVED: "applied",
  NAME_RESERVED_DISPLACED: "applied",
  NAME_RECAPTURE_RESERVED: "applied",
  NAME_RECAPTURE_RESERVED_DISPLACED: "applied",
  NAME_RECLAIMED: "applied",
  NAME_FINALIZED: "applied",
  NAME_RECAPTURE_FINALIZED: "applied",
  NAME_TRANSFERRED: "applied",
  NAME_ADDR_SET: "applied",
  NAME_PROFILE_SET: "applied",
  NAME_RENEWED: "applied",
  OFFER_CREATED: "applied",
  OFFER_BULK_CANCELLED: "applied",
  OFFER_CANCELLED: "applied",
  BID_CREATED: "applied",
  BID_CANCELLED: "applied",
  FILL_APPLIED: "applied",
  FILL_PARTIAL: "applied",
  CLAIM_GRANTED: "applied",
  GATE_NOT_ACTIVE: "refused",
  CLAIM_LEGACY_SUNSET: "refused",
  TOKEN_TICKER_TAKEN: "refused",
  TOKEN_UNKNOWN: "refused",
  TOKEN_NOT_ISSUER: "refused",
  TOKEN_SUPPLY_EXHAUSTED: "refused",
  TOKEN_MINT_AMOUNT_REQUIRED: "refused",
  TOKEN_BALANCE_LOW: "refused",
  TREASURY_FEE_UNPAID: "refused",
  NAME_NO_COMMIT: "refused",
  NAME_SALT_REQUIRED: "refused",
  NAME_TAKEN_EARLIER: "refused",
  NAME_TAKEN_PURCHASED: "refused",
  NAME_SALT_MISMATCH: "refused",
  NAME_FINALIZE_TOO_EARLY: "refused",
  NAME_RESERVATION_EXPIRED: "refused",
  NAME_NOT_LAPSED: "refused",
  NAME_NO_RESERVATION: "refused",
  NAME_NOT_OWNER: "refused",
  NAME_PENDING: "refused",
  NAME_LAPSED: "refused",
  NAME_NO_LIVE_LEASE: "refused",
  NAME_GRACE_OWNER_ONLY: "refused",
  NAME_LOCKED: "refused",
  NAME_TOO_YOUNG: "refused",
  OFFER_LEASE_TOO_SHORT: "refused",
  OFFER_TAKER_REQUIRED: "refused",
  OFFER_PAYTO_TREASURY: "refused",
  OFFER_UNKNOWN: "refused",
  OFFER_NOT_OPEN: "refused",
  OFFER_NOT_SELLER: "refused",
  OFFER_FIRM_QUOTE: "refused",
  OFFER_CANCEL_HOLD_LIVE: "refused",
  OFFER_CLOSED_BEFORE_CANCEL: "refused",
  BID_NOT_BIDDER: "refused",
  BID_NOT_OPEN: "refused",
  EXPIRY_UNSAFE: "refused",
  EXPIRY_PAST: "refused",
  EXPIRY_TOO_LONG: "refused",
  FILL_FCLAIM_NOT_CURRENT: "refused",
  FILL_NOT_TAKER: "refused",
  FILL_NO_TOKEN_MARKER: "refused",
  FILL_OPEN_LANE_CLOSED: "refused",
  FILL_WRONG_TARGET: "refused",
  FILL_NO_LIVE_CLAIM: "refused",
  FILL_BELOW_MIN: "refused",
  FILL_ZERO_DELIVERY: "refused",
  FILL_UNDERPAID: "refused",
  FILL_REBATE_UNPAID: "refused",
  CLAIM_TAKER_BOUND: "refused",
  CLAIM_TOKEN_PRICED: "refused",
  CLAIM_HOLD_LIVE: "refused",
  CLAIM_COOLDOWN: "refused",
  CLAIM_OUTLIVES_OFFER: "refused",
  CLAIM_TOO_FAR_AHEAD: "refused",
  CAP_PENDING_RESERVATIONS: "refused",
  CAP_PENDING_RECAPTURES: "refused",
  CAP_LIVE_HOLDS: "refused",
  INVARIANT_BROKEN: "refused",
  RECORD_TOO_LARGE: "refused",
  RECORD_NOT_OBJECT: "refused",
  RECORD_NOT_CANONICAL: "refused",
  RECORD_HASH_MISMATCH: "refused",
  RECORD_LONE_SURROGATE: "refused",
  RECORD_NOT_V1: "refused",
  RECORD_UNKNOWN_TYPE: "refused",
  RECORD_EXTRA_KEY: "refused",
  RECORD_BAD_SHAPE: "refused",
  RECORD_SAME_TOKEN: "refused",
  RECORD_BAD_TICKER: "refused",
  RECORD_BAD_NAME: "refused",
  RECORD_NAME_RESERVED: "refused",
  RECORD_BAD_ADDRESS: "refused",
  RECORD_BAD_AMOUNT: "refused",
  RECORD_AMOUNT_TOO_LARGE: "refused",
  RECORD_AMOUNT_ZERO: "refused",
  RECORD_MIN_ABOVE_WANT: "refused",
  RECORD_BAD_HASH: "refused",
  RECORD_BAD_SALT: "refused",
  RECORD_BAD_DECIMALS: "refused",
  RECORD_BAD_MINT_MODE: "refused",
  RECORD_BAD_TEXT: "refused",
  RECORD_BAD_TS: "refused",
  RECORD_PROFILE_TOO_MANY_KEYS: "refused",
  RECORD_PROFILE_BAD_KEY: "refused",
  RECORD_PROFILE_BAD_VALUE: "refused",
  RECORD_PROFILE_VALUE_TOO_LONG: "refused",
  FEE_BELOW_MINIMUM: "refused"
};
var REASON_CODES = Object.freeze(Object.keys(TABLE));
var REASON_CODE_OUTCOME = Object.freeze({ ...TABLE });
var CAP_CODES = Object.freeze(["CAP_PENDING_RESERVATIONS", "CAP_PENDING_RECAPTURES", "CAP_LIVE_HOLDS"]);
var REFUSALS_THAT_WRITE = Object.freeze(["NAME_NOT_LAPSED"]);
var decidesState = (e) => e.ok || REFUSALS_THAT_WRITE.includes(e.code ?? "");
function ptAmt(v) {
  return typeof v === "string" && AMOUNT_RE.test(v) ? BigInt(v) : 0n;
}
var tokenMove = (leg, ticker, from, to, amount2) => ({ leg, ticker, from, to, amount: amount2.toString() });
var effExpiry = (e, height) => e.height >= V22_HEIGHT ? e.expiresEpoch : height >= V21_HEIGHT ? Math.min(e.expiresEpoch, epochOf(e.height) + MAX_OFFER_EPOCHS) : e.expiresEpoch;
var claimGrace = (o) => o.claimUntilHeight !== void 0 ? claimGraceOf(o.claimUntilHeight, o.claimTxid) : 0;
var claimHeld = (o, height) => o.claimedBy !== void 0 && o.claimUntilHeight !== void 0 && height < o.claimUntilHeight + claimGrace(o);
function createContext(store) {
  const tokens = /* @__PURE__ */ new Map();
  const balances = /* @__PURE__ */ new Map();
  const commits = /* @__PURE__ */ new Map();
  const offerLock = /* @__PURE__ */ new Map();
  const { names, recaptures, offers, bids, setOfferStatus, setBidStatus, putName } = store;
  const fclaims = /* @__PURE__ */ new Map();
  const log = [];
  const bal = (ticker, addr) => {
    let m = balances.get(ticker);
    if (!m) {
      m = /* @__PURE__ */ new Map();
      balances.set(ticker, m);
    }
    let b = m.get(addr);
    if (!b) {
      b = { available: 0n, locked: 0n };
      m.set(addr, b);
    }
    return b;
  };
  const releaseGive = (o) => {
    if (isNameGive(o.give)) {
      const n = names.get(o.give.name);
      if (n) n.locked = false;
    } else {
      const amt = offerLock.get(o.id) ?? 0n;
      const b = bal(o.give.ticker, o.seller);
      b.locked -= amt;
      b.available += amt;
    }
  };
  const sweepExpired = (height) => store.sweep(height, releaseGive);
  const markBidDone = (o, buyer) => {
    if (!o.bid) return;
    const b = bids.get(o.bid);
    if (b && b.status === "open" && b.bidder === buyer) setBidStatus(b, "done");
  };
  const voidOpenNameOffers = (name, height) => {
    for (const o of store.voidTargets(name, height)) {
      releaseGive(o);
      setOfferStatus(o, "cancelled");
    }
  };
  const releaseGiveLock = (o, who, amt) => {
    const t = o.give.ticker;
    bal(t, o.seller).locked -= amt;
    bal(t, who).available += amt;
    offerLock.delete(o.id);
    return tokenMove("fill", t, o.seller, who, amt);
  };
  const entry = (e, id, kind, ok, code, why, moves) => {
    const written = moves?.filter((m) => m.amount !== "0") ?? [];
    log.push({ height: e.height, pos: e.pos, id, kind, ok, code, ...why ? { note: why } : {}, ...written.length ? { moves: written } : {} });
  };
  const applied = (e, id, kind, code, why, moves) => entry(e, id, kind, true, code, why, moves);
  const refused = (e, id, kind, code, why) => entry(e, id, kind, false, code, why);
  return {
    tokens,
    balances,
    names,
    commits,
    recaptures,
    offers,
    offerLock,
    bids,
    fclaims,
    log,
    store,
    setOfferStatus,
    setBidStatus,
    putName,
    bal,
    applied,
    refused,
    releaseGive,
    sweepExpired,
    markBidDone,
    voidOpenNameOffers,
    releaseGiveLock,
    feesPaid: 0n,
    // v1.4 fill-before-cancel: at V14_HEIGHT+ a cancel/ocancel's EFFECT is deferred to the block
    // boundary, so any same-block fill wins — a seller can no longer snipe a buyer's in-flight
    // payment by front-running the fill with a cheap cancel (cancel applies first in consensus
    // order: proposals before attests, and a paid-up cancel attest can out-pos the fill). A fill
    // that lands = seller got paid = a completed sale; the late cancel then no-ops. Pre-v14 blocks
    // never populate pendingCancels, so all historical replay stays byte-identical.
    pendingCancels: []
  };
}
var openFillReject = (o, height, who, targetId) => {
  if (!(height >= V13_HEIGHT && !o.taker)) return void 0;
  if (height < V17_HEIGHT) return { code: "FILL_OPEN_LANE_CLOSED", note: "v1.3: open CSD-quoted fills disabled (offer must be taker-bound)" };
  if (height >= V28_HEIGHT && o.claimTxid !== void 0 && targetId === o.id) return { code: "FILL_WRONG_TARGET", note: "v2.8: fill the fclaim txid, not the offer" };
  if (!(claimHeld(o, height) && who === o.claimedBy)) return { code: "FILL_NO_LIVE_CLAIM", note: "v1.7: open offer \u2014 claim it first (no live claim by you)" };
  return void 0;
};
var deliverNameToBuyer = (c, name, n, who, ev) => {
  c.store.setNameOwner(name, n, who);
  n.locked = false;
  n.addr = void 0;
  n.profile = void 0;
  if (ev.height >= V13_HEIGHT) {
    n.effHeight = ev.height;
    n.pos = ev.pos;
    n.id = ev.txid;
    n.height = ev.height;
    n.viaFill = true;
  }
};
function applyAttest(c, ev) {
  const { offers, fclaims, bids, applied, refused, setBidStatus } = c;
  const who = ev.attester.toLowerCase();
  let o = offers.get(ev.proposalId);
  if (!o && ev.height >= V28_HEIGHT && ev.score === SCORE_FILL) {
    const fc = fclaims.get(ev.proposalId);
    if (fc && fc.granted) {
      const linked = offers.get(fc.offer);
      if (linked && linked.claimTxid === ev.proposalId) o = linked;
    }
  }
  if (!o) {
    if (ev.height >= V28_HEIGHT && ev.score === SCORE_FILL && fclaims.has(ev.proposalId)) {
      refused(ev, ev.txid, "fill", "FILL_FCLAIM_NOT_CURRENT", "fclaim not current (denied or superseded): no delivery, denied-fclaim fill");
      return;
    }
    const b = bids.get(ev.proposalId);
    if (b && ev.score === SCORE_CANCEL) {
      if (who !== b.bidder) {
        refused(ev, ev.txid, "bidcancel", "BID_NOT_BIDDER", "only bidder may cancel");
        return;
      }
      if (b.status !== "open") {
        refused(ev, ev.txid, "bidcancel", "BID_NOT_OPEN", `bid ${b.status}`);
        return;
      }
      setBidStatus(b, "cancelled");
      applied(ev, ev.txid, "bidcancel", "BID_CANCELLED");
    }
    return;
  }
  if (ev.score === SCORE_CANCEL) applyCancel(c, ev, o, who);
  else if (ev.score === SCORE_FILL && isTokenWant(o.want)) applyTokenFill(c, ev, o, who);
  else if (ev.score === SCORE_FILL && o.min !== void 0 && !isNameGive(o.give)) applyPartialFill(c, ev, o, who);
  else if (ev.score === SCORE_FILL) applyFill(c, ev, o, who);
  else if (ev.height >= V17_HEIGHT && ev.score === SCORE_CLAIM) applyLegacyClaim(c, ev, o, who);
}
function applyCancel(c, ev, o, who) {
  const { applied, refused, releaseGive, setOfferStatus } = c;
  if (who !== o.seller) {
    refused(ev, ev.txid, "cancel", "OFFER_NOT_SELLER", "only seller may cancel");
    return;
  }
  if (o.status !== "open") {
    refused(ev, ev.txid, "cancel", "OFFER_NOT_OPEN", `offer ${o.status}`);
    return;
  }
  if (o.taker !== void 0 && o.height >= V28_HEIGHT) {
    refused(ev, ev.txid, "cancel", "OFFER_FIRM_QUOTE", "v2.8: taker-bound offers are firm quotes (uncancellable)");
    return;
  }
  if (ev.height >= V14_HEIGHT) {
    c.pendingCancels.push(() => {
      if (ev.height >= V28_HEIGHT && o.claimTxid !== void 0 && claimHeld(o, ev.height)) {
        refused(ev, ev.txid, "cancel", "OFFER_CANCEL_HOLD_LIVE", "v2.8: frozen (fclaim hold live)");
        return;
      }
      if (o.status === "open") {
        releaseGive(o);
        setOfferStatus(o, "cancelled");
        applied(ev, ev.txid, "cancel", "OFFER_CANCELLED");
      } else refused(ev, ev.txid, "cancel", "OFFER_CLOSED_BEFORE_CANCEL", "superseded by same-block fill (v1.4)");
    });
  } else {
    releaseGive(o);
    setOfferStatus(o, "cancelled");
    applied(ev, ev.txid, "cancel", "OFFER_CANCELLED");
  }
}
function applyTokenFill(c, ev, o, who) {
  const { tokens, names, offerLock, bal, applied, refused, setOfferStatus, markBidDone, releaseGiveLock } = c;
  if (o.status !== "open") {
    refused(ev, ev.txid, "fill", "OFFER_NOT_OPEN", `offer ${o.status}`);
    return;
  }
  if (o.taker && who !== o.taker) {
    refused(ev, ev.txid, "fill", "FILL_NOT_TAKER", "taker-bound offer");
    return;
  }
  if (ev.confidence !== CONF_TOKEN_FILL) {
    refused(ev, ev.txid, "fill", "FILL_NO_TOKEN_MARKER", "token fill requires confidence marker");
    return;
  }
  if (!tokens.has(o.want.ticker)) {
    refused(ev, ev.txid, "fill", "TOKEN_UNKNOWN", "want ticker does not exist");
    return;
  }
  const amt = BigInt(o.want.amount);
  const fee = o.feeBps ? tradeFee(amt, o.feeBps) : 0n;
  const buyer = bal(o.want.ticker, who);
  if (buyer.available < amt + fee) {
    refused(ev, ev.txid, "fill", "TOKEN_BALANCE_LOW", "insufficient want-token balance");
    return;
  }
  const giveName = isNameGive(o.give) ? names.get(o.give.name) : void 0;
  if (isNameGive(o.give) && !giveName) {
    refused(ev, ev.txid, "fill", "INVARIANT_BROKEN", "name vanished (consensus violation)");
    return;
  }
  const giveLock = isNameGive(o.give) ? void 0 : offerLock.get(o.id);
  if (!isNameGive(o.give) && giveLock === void 0) {
    refused(ev, ev.txid, "fill", "INVARIANT_BROKEN", "offer lock missing");
    return;
  }
  buyer.available -= amt + fee;
  bal(o.want.ticker, o.want.payto).available += amt;
  const moves = [tokenMove("sale", o.want.ticker, who, o.want.payto, amt)];
  if (fee > 0n) {
    bal(o.want.ticker, TREASURY_ADDR).available += fee;
    moves.push(tokenMove("fee", o.want.ticker, who, TREASURY_ADDR, fee));
  }
  if (isNameGive(o.give)) deliverNameToBuyer(c, o.give.name, giveName, who, ev);
  else moves.push(releaseGiveLock(o, who, giveLock));
  setOfferStatus(o, "filled");
  o.fill = { buyer: who, txid: ev.txid, height: ev.height, paid: amt.toString(), fee: fee.toString() };
  markBidDone(o, who);
  applied(ev, ev.txid, "fill", "FILL_APPLIED", void 0, moves);
}
function applyPartialFill(c, ev, o, who) {
  const { offerLock, bal, applied, refused, setOfferStatus, markBidDone } = c;
  if (o.status !== "open") {
    refused(ev, ev.txid, "fill", "OFFER_NOT_OPEN", `offer ${o.status}`);
    return;
  }
  if (o.taker && who !== o.taker) {
    refused(ev, ev.txid, "fill", "FILL_NOT_TAKER", "taker-bound offer");
    return;
  }
  const blk = openFillReject(o, ev.height, who, ev.proposalId);
  if (blk) {
    refused(ev, ev.txid, "fill", blk.code, blk.note);
    return;
  }
  const pt = ev.paidTo ?? {};
  const want = BigInt(o.want.value);
  const paidSoFar = BigInt(o.paid ?? "0");
  const remaining = want - paidSoFar;
  const X = ptAmt(pt[o.want.payto]);
  const minV = BigInt(o.min);
  const effMin = remaining < minV ? remaining : minV;
  if (X < effMin) {
    refused(ev, ev.txid, "fill", "FILL_BELOW_MIN", "payment below offer min");
    return;
  }
  const x = X < remaining ? X : remaining;
  const fee = o.feeBps ? tradeFee(x, o.feeBps) : 0n;
  if (ptAmt(pt[TREASURY_ADDR]) < fee) {
    refused(ev, ev.txid, "fill", "TREASURY_FEE_UNPAID", "protocol fee unpaid");
    return;
  }
  const giveTotal = BigInt(o.give.amount);
  const newPaid = paidSoFar + x;
  const deliveredSoFar = BigInt(o.delivered ?? "0");
  const newDelivered = giveTotal * newPaid / want;
  const out = newDelivered - deliveredSoFar;
  if (out === 0n) {
    refused(ev, ev.txid, "fill", "FILL_ZERO_DELIVERY", "fill too small to deliver any tokens");
    return;
  }
  const lock = offerLock.get(o.id);
  if (lock === void 0) {
    refused(ev, ev.txid, "fill", "INVARIANT_BROKEN", "offer lock missing");
    return;
  }
  bal(o.give.ticker, o.seller).locked -= out;
  bal(o.give.ticker, who).available += out;
  const moves = [tokenMove("fill", o.give.ticker, o.seller, who, out)];
  offerLock.set(o.id, lock - out);
  o.paid = newPaid.toString();
  o.delivered = newDelivered.toString();
  const entry = { buyer: who, txid: ev.txid, height: ev.height, paid: x.toString(), fee: fee.toString(), got: out.toString() };
  (o.fills ??= []).push(entry);
  c.feesPaid += fee;
  if (newPaid === want) {
    setOfferStatus(o, "filled");
    o.fill = entry;
    offerLock.delete(o.id);
    markBidDone(o, who);
  }
  applied(ev, ev.txid, "fill", "FILL_PARTIAL", `partial ${x}/${want}`, moves);
}
function applyFill(c, ev, o, who) {
  const { names, offerLock, applied, refused, setOfferStatus, markBidDone, releaseGiveLock } = c;
  if (o.status !== "open") {
    refused(ev, ev.txid, "fill", "OFFER_NOT_OPEN", `offer ${o.status}`);
    return;
  }
  if (o.taker && who !== o.taker) {
    refused(ev, ev.txid, "fill", "FILL_NOT_TAKER", "taker-bound offer");
    return;
  }
  const blk = openFillReject(o, ev.height, who, ev.proposalId);
  if (blk) {
    refused(ev, ev.txid, "fill", blk.code, blk.note);
    return;
  }
  const pt = ev.paidTo ?? {};
  const want = BigInt(o.want.value);
  const fee = o.feeBps ? tradeFee(want, o.feeBps) : 0n;
  const restingLiquidity = o.taker !== void 0 && o.bid !== void 0 || o.height >= V17_HEIGHT && o.taker === void 0;
  const rebate = o.height >= V16_HEIGHT && restingLiquidity ? makerRebate(want) : 0n;
  const need = /* @__PURE__ */ new Map();
  const addNeed = (a, v) => need.set(a, (need.get(a) ?? 0n) + v);
  addNeed(o.want.payto, want);
  addNeed(TREASURY_ADDR, fee);
  if (rebate > 0n) addNeed(o.seller, rebate);
  let unpaid;
  for (const [addr, amt] of need) if (ptAmt(pt[addr]) < amt) {
    unpaid = addr === TREASURY_ADDR ? { code: "TREASURY_FEE_UNPAID", note: "protocol fee unpaid" } : rebate > 0n && addr === o.seller ? { code: "FILL_REBATE_UNPAID", note: "maker rebate unpaid (v1.6)" } : { code: "FILL_UNDERPAID", note: "payment below want.value" };
    break;
  }
  if (unpaid) {
    refused(ev, ev.txid, "fill", unpaid.code, unpaid.note);
    return;
  }
  const paid = ptAmt(pt[o.want.payto]);
  const moves = [];
  if (isNameGive(o.give)) {
    const n = names.get(o.give.name);
    if (!n) {
      refused(ev, ev.txid, "fill", "INVARIANT_BROKEN", "name vanished (consensus violation)");
      return;
    }
    deliverNameToBuyer(c, o.give.name, n, who, ev);
  } else {
    const amt = offerLock.get(o.id);
    if (amt === void 0) {
      refused(ev, ev.txid, "fill", "INVARIANT_BROKEN", "offer lock missing");
      return;
    }
    moves.push(releaseGiveLock(o, who, amt));
  }
  c.feesPaid += fee;
  setOfferStatus(o, "filled");
  o.fill = { buyer: who, txid: ev.txid, height: ev.height, paid: paid.toString(), fee: fee.toString() };
  markBidDone(o, who);
  applied(ev, ev.txid, "fill", "FILL_APPLIED", void 0, moves);
}
function applyLegacyClaim(c, ev, o, who) {
  const { applied, refused, store } = c;
  if (ev.height >= V28_HEIGHT) {
    refused(ev, ev.txid, "claim", "CLAIM_LEGACY_SUNSET", "v2.8: claims are fclaim proposals now");
    return;
  }
  if (o.status !== "open") {
    refused(ev, ev.txid, "claim", "OFFER_NOT_OPEN", `offer ${o.status}`);
    return;
  }
  if (o.taker) {
    refused(ev, ev.txid, "claim", "CLAIM_TAKER_BOUND", "taker-bound offer needs no claim");
    return;
  }
  if (isTokenWant(o.want)) {
    refused(ev, ev.txid, "claim", "CLAIM_TOKEN_PRICED", "claims are for CSD-priced offers (token offers are no-op-safe)");
    return;
  }
  if (claimHeld(o, ev.height)) {
    refused(ev, ev.txid, "claim", "CLAIM_HOLD_LIVE", "offer already claimed (hold live)");
    return;
  }
  if (o.claimedBy === who && o.claimUntilHeight !== void 0 && ev.height < o.claimUntilHeight + claimGrace(o) + CLAIM_COOLDOWN_BLOCKS) {
    refused(ev, ev.txid, "claim", "CLAIM_COOLDOWN", "claim cooldown (you just held this offer)");
    return;
  }
  if (store.liveHoldCount(who, ev.height) >= MAX_ACTIVE_CLAIMS) {
    refused(ev, ev.txid, "claim", "CAP_LIVE_HOLDS", `max ${MAX_ACTIVE_CLAIMS} live claims per address`);
    return;
  }
  store.setClaim(o, who, ev.height + claimWindowAt(ev.height));
  applied(ev, ev.txid, "claim", "CLAIM_GRANTED");
}
var MinQueue = class {
  keys = [];
  seqs = [];
  ids = [];
  pushed = 0;
  get size() {
    return this.ids.length;
  }
  /** The smallest stored key, or undefined when the queue is empty. */
  peekKey() {
    return this.keys[0];
  }
  /** Adds an entry. A NaN key is not stored: no comparison with NaN is true, so such an item is never due. */
  push(key, id) {
    if (key !== key) return;
    let i = this.ids.length;
    this.keys.push(key);
    this.seqs.push(++this.pushed);
    this.ids.push(id);
    while (i > 0) {
      const p = i - 1 >> 1;
      if (!this.less(i, p)) break;
      this.swap(i, p);
      i = p;
    }
  }
  /** Removes every entry whose key is below `limit` and appends its id to `out`, smallest key first. */
  popBelow(limit, out) {
    while (this.ids.length > 0 && this.keys[0] < limit) {
      out.push(this.ids[0]);
      this.swap(0, this.ids.length - 1);
      this.keys.pop();
      this.seqs.pop();
      this.ids.pop();
      let i = 0;
      for (; ; ) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < this.ids.length && this.less(l, m)) m = l;
        if (r < this.ids.length && this.less(r, m)) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
  }
  /** Every stored (key, id), in no particular order: for the replay's check mode. */
  *entries() {
    for (let i = 0; i < this.ids.length; i++) yield [this.keys[i], this.ids[i]];
  }
  less(i, j) {
    const a = this.keys[i], b = this.keys[j];
    return a < b || a === b && this.seqs[i] < this.seqs[j];
  }
  swap(i, j) {
    const k = this.keys[i], s = this.seqs[i], d = this.ids[i];
    this.keys[i] = this.keys[j];
    this.seqs[i] = this.seqs[j];
    this.ids[i] = this.ids[j];
    this.keys[j] = k;
    this.seqs[j] = s;
    this.ids[j] = d;
  }
};
function createStore(opts = {}) {
  const check = opts.check === true;
  const checkEvery = Math.max(1, Math.floor(opts.checkEvery ?? 1));
  const stats = opts.stats ?? { visits: 0 };
  const offers = /* @__PURE__ */ new Map();
  const bids = /* @__PURE__ */ new Map();
  const names = /* @__PURE__ */ new Map();
  const recaptures = /* @__PURE__ */ new Map();
  const openOffers = /* @__PURE__ */ new Set();
  const openBids = /* @__PURE__ */ new Set();
  const pendingNames = /* @__PURE__ */ new Set();
  let stamp = 0;
  const openOfferAt = /* @__PURE__ */ new Map(), openBidAt = /* @__PURE__ */ new Map();
  const pendingAt = /* @__PURE__ */ new Map(), recaptureAt = /* @__PURE__ */ new Map();
  const offerAt = /* @__PURE__ */ new Map();
  const offerQ = new MinQueue(), bidQ = new MinQueue(), nameQ = new MinQueue(), recaptureQ = new MinQueue();
  let maxSweep = -Infinity;
  const pendingBy = /* @__PURE__ */ new Map(), recaptureBy = /* @__PURE__ */ new Map();
  const holdsBy = /* @__PURE__ */ new Map();
  let maxHoldRead = -Infinity;
  const bySeller = /* @__PURE__ */ new Map(), bySellerAsset = /* @__PURE__ */ new Map(), byName = /* @__PURE__ */ new Map();
  const assetKey = (seller, g) => `${seller}\0${isNameGive(g) ? `n\0${g.name}` : `t\0${g.ticker}`}`;
  const addTo = (m, k, v) => {
    let s = m.get(k);
    if (!s) {
      s = /* @__PURE__ */ new Set();
      m.set(k, s);
    }
    s.add(v);
  };
  const regimeHeight = () => maxSweep >= V21_HEIGHT ? V21_HEIGHT : V21_HEIGHT - 1;
  let splitSweep = true;
  const addOffer = (o) => {
    if (!offers.has(o.id)) offerAt.set(o.id, ++stamp);
    offers.set(o.id, o);
    if (!openOffers.has(o.id)) {
      openOffers.add(o.id);
      openOfferAt.set(o.id, ++stamp);
    }
    offerQ.push(effExpiry(o, regimeHeight()), o.id);
    if (!(o.taker !== void 0 && o.height >= V28_HEIGHT)) {
      addTo(bySeller, o.seller, o.id);
      addTo(bySellerAsset, assetKey(o.seller, o.give), o.id);
    }
    if (isNameGive(o.give)) addTo(byName, o.give.name, o.id);
  };
  const setClaim = (o, who, untilHeight, txid2) => {
    const m = o;
    m.claimedBy = who;
    m.claimUntilHeight = untilHeight;
    if (txid2 !== void 0) m.claimTxid = txid2;
    addTo(holdsBy, who, o.id);
  };
  const setOfferStatus = (o, status) => {
    o.status = status;
    openOffers.delete(o.id);
  };
  const addBid = (b) => {
    bids.set(b.id, b);
    if (!openBids.has(b.id)) {
      openBids.add(b.id);
      openBidAt.set(b.id, ++stamp);
    }
    bidQ.push(effExpiry(b, regimeHeight()), b.id);
  };
  const setBidStatus = (b, status) => {
    b.status = status;
    openBids.delete(b.id);
  };
  const putName = (nm, n) => {
    names.set(nm, n);
    if (n.pending) {
      if (!pendingNames.has(nm)) {
        pendingNames.add(nm);
        pendingAt.set(nm, ++stamp);
      }
      if (n.finalizeBy !== void 0) nameQ.push(n.finalizeBy, nm);
      addTo(pendingBy, n.owner, nm);
    } else pendingNames.delete(nm);
  };
  const setNameOwner = (nm, n, owner) => {
    n.owner = owner;
    if (n.pending) addTo(pendingBy, owner, nm);
  };
  const finalizeName = (nm, n) => {
    delete n.pending;
    delete n.finalizeBy;
    pendingNames.delete(nm);
  };
  const putRecapture = (nm, r) => {
    if (!recaptures.has(nm)) recaptureAt.set(nm, ++stamp);
    recaptures.set(nm, r);
    recaptureQ.push(r.finalizeBy, nm);
    addTo(recaptureBy, r.owner, nm);
  };
  const deleteRecapture = (nm) => {
    recaptures.delete(nm);
  };
  const walkSweep = (height, expireOffer) => {
    const ep = epochOf(height);
    stats.visits += openOffers.size + openBids.size + pendingNames.size + recaptures.size;
    for (const id of [...openOffers]) {
      const o = offers.get(id);
      if (!o || o.status !== "open") {
        openOffers.delete(id);
        continue;
      }
      if (ep > effExpiry(o, height)) {
        expireOffer(o);
        setOfferStatus(o, "expired");
      }
    }
    for (const id of [...openBids]) {
      const b = bids.get(id);
      if (!b || b.status !== "open") {
        openBids.delete(id);
        continue;
      }
      if (ep > effExpiry(b, height)) setBidStatus(b, "expired");
    }
    for (const nm of [...pendingNames]) {
      const n = names.get(nm);
      if (!n || !n.pending) {
        pendingNames.delete(nm);
        continue;
      }
      if (n.finalizeBy !== void 0 && height > n.finalizeBy) {
        names.delete(nm);
        pendingNames.delete(nm);
      }
    }
    for (const nm of [...recaptures.keys()]) {
      const r = recaptures.get(nm);
      if (height > r.finalizeBy) recaptures.delete(nm);
    }
  };
  const offerDue = (o, height) => !!o && o.status === "open" && epochOf(height) > effExpiry(o, height);
  const bidDue = (b, height) => !!b && b.status === "open" && epochOf(height) > effExpiry(b, height);
  const nameDue = (n, height) => !!n && !!n.pending && n.finalizeBy !== void 0 && height > n.finalizeBy;
  const walkDue = (height) => ({
    offers: [...openOffers].filter((id) => offerDue(offers.get(id), height)),
    bids: [...openBids].filter((id) => bidDue(bids.get(id), height)),
    names: [...pendingNames].filter((nm) => nameDue(names.get(nm), height)),
    recaptures: [...recaptures].filter(([, r]) => height > r.finalizeBy).map(([nm]) => nm)
  });
  const walkPending = (who, except, height) => {
    let k = 0;
    for (const [nm, n] of names) if (n.pending && n.owner === who && nm !== except && n.finalizeBy !== void 0 && height <= n.finalizeBy) k++;
    return k;
  };
  const walkRecaptures = (who, except, height) => {
    let k = 0;
    for (const [nm, r] of recaptures) if (r.owner === who && nm !== except && height <= r.finalizeBy) k++;
    return k;
  };
  const holdLive = (x, who, height) => x.claimedBy === who && claimHeld(x, height) && (height < V29_HEIGHT || x.status === "open");
  const walkHolds = (who, height) => {
    let k = 0;
    for (const x of offers.values()) if (holdLive(x, who, height)) k++;
    return k;
  };
  const ocancelMatch = (o, who, ticker, name) => o.status === "open" && o.seller === who && !(o.taker !== void 0 && o.height >= V28_HEIGHT) && !(ticker !== void 0 && !(!isNameGive(o.give) && o.give.ticker === ticker)) && !(name !== void 0 && !(isNameGive(o.give) && o.give.name === name));
  const voidMatch = (o, name, height) => o.status === "open" && isNameGive(o.give) && o.give.name === name && !(height >= V28_HEIGHT && o.claimTxid !== void 0 && claimHeld(o, height));
  const same = (what, index, walk) => {
    if (JSON.stringify(index) !== JSON.stringify(walk)) throw new Error(`replay index check: ${what}: index ${JSON.stringify(index)}, walk ${JSON.stringify(walk)}`);
  };
  const popDue = (q, limit, at, isDue) => {
    const popped = [];
    q.popBelow(limit, popped);
    stats.visits += popped.length;
    return [...new Set(popped)].filter(isDue).sort((a, b) => at.get(a) - at.get(b));
  };
  const nextDue = () => {
    let d = maxSweep >= V21_HEIGHT ? Infinity : V21_HEIGHT;
    const ko = offerQ.peekKey(), kb = bidQ.peekKey(), kn = nameQ.peekKey(), kr = recaptureQ.peekKey();
    if (ko !== void 0) d = Math.min(d, (ko + 1) * EPOCH_LEN);
    if (kb !== void 0) d = Math.min(d, (kb + 1) * EPOCH_LEN);
    if (kn !== void 0) d = Math.min(d, kn + 1);
    if (kr !== void 0) d = Math.min(d, kr + 1);
    return d;
  };
  const sweep = (height, expireOffer) => {
    if (!(height >= maxSweep)) {
      walkSweep(height, expireOffer);
      return;
    }
    if (splitSweep) for (let d = nextDue(); d < height; d = nextDue()) {
      if (!(d > maxSweep)) break;
      sweepAt(d, expireOffer);
    }
    sweepAt(height, expireOffer);
  };
  const sweepAt = (height, expireOffer) => {
    if (!(maxSweep >= V21_HEIGHT) && height >= V21_HEIGHT) {
      stats.visits += openOffers.size + openBids.size;
      for (const id of openOffers) {
        const o = offers.get(id);
        if (o && o.status === "open" && !(o.height >= V22_HEIGHT)) offerQ.push(effExpiry(o, V21_HEIGHT), id);
      }
      for (const id of openBids) {
        const b = bids.get(id);
        if (b && b.status === "open" && !(b.height >= V22_HEIGHT)) bidQ.push(effExpiry(b, V21_HEIGHT), id);
      }
    }
    maxSweep = height;
    const ep = epochOf(height);
    const want = check ? walkDue(height) : void 0;
    const dueOffers = popDue(offerQ, ep, openOfferAt, (id) => openOffers.has(id) && offerDue(offers.get(id), height));
    const dueBids = popDue(bidQ, ep, openBidAt, (id) => openBids.has(id) && bidDue(bids.get(id), height));
    const dueNames = popDue(nameQ, height, pendingAt, (nm) => pendingNames.has(nm) && nameDue(names.get(nm), height));
    const dueRecaptures = popDue(recaptureQ, height, recaptureAt, (nm) => {
      const r = recaptures.get(nm);
      return !!r && height > r.finalizeBy;
    });
    if (want) {
      same(`expired offers at ${height}`, dueOffers, want.offers);
      same(`expired bids at ${height}`, dueBids, want.bids);
      same(`expired reservations at ${height}`, dueNames, want.names);
      same(`expired recaptures at ${height}`, dueRecaptures, want.recaptures);
      const early = !splitSweep ? [] : [
        ...dueOffers.filter((id) => offerDue(offers.get(id), height - 1)),
        ...dueBids.filter((id) => bidDue(bids.get(id), height - 1)),
        ...dueNames.filter((nm) => nameDue(names.get(nm), height - 1)),
        ...dueRecaptures.filter((nm) => height - 1 > recaptures.get(nm).finalizeBy)
      ];
      if (early.length) throw new Error(`replay index check: expired at ${height}, due before it: ${early.join(", ")}`);
    }
    for (const id of dueOffers) {
      const o = offers.get(id);
      expireOffer(o);
      setOfferStatus(o, "expired");
    }
    for (const id of dueBids) setBidStatus(bids.get(id), "expired");
    for (const nm of dueNames) {
      names.delete(nm);
      pendingNames.delete(nm);
    }
    for (const nm of dueRecaptures) recaptures.delete(nm);
  };
  const pendingCount = (who, except, height) => {
    let k = 0;
    const set = pendingBy.get(who);
    if (set) for (const nm of set) {
      stats.visits++;
      const n = names.get(nm);
      if (!n || !n.pending || n.owner !== who) {
        set.delete(nm);
        continue;
      }
      if (nm !== except && n.finalizeBy !== void 0 && height <= n.finalizeBy) k++;
    }
    if (check) same(`reservations of ${who} at ${height}`, k, walkPending(who, except, height));
    return k;
  };
  const recaptureCount = (who, except, height) => {
    let k = 0;
    const set = recaptureBy.get(who);
    if (set) for (const nm of set) {
      stats.visits++;
      const r = recaptures.get(nm);
      if (!r || r.owner !== who) {
        set.delete(nm);
        continue;
      }
      if (nm !== except && height <= r.finalizeBy) k++;
    }
    if (check) same(`recaptures of ${who} at ${height}`, k, walkRecaptures(who, except, height));
    return k;
  };
  const liveHoldCount = (who, height) => {
    if (!(height >= maxHoldRead)) {
      stats.visits += offers.size;
      return walkHolds(who, height);
    }
    maxHoldRead = height;
    let k = 0;
    const set = holdsBy.get(who);
    if (set) for (const id of set) {
      stats.visits++;
      const x = offers.get(id);
      if (x && holdLive(x, who, height)) k++;
      else set.delete(id);
    }
    if (check) same(`live holds of ${who} at ${height}`, k, walkHolds(who, height));
    return k;
  };
  const byInsertion = (a, b) => offerAt.get(a.id) - offerAt.get(b.id);
  const ocancelTargets = (who, ticker, name) => {
    const set = ticker !== void 0 ? bySellerAsset.get(`${who}\0t\0${ticker}`) : name !== void 0 ? bySellerAsset.get(`${who}\0n\0${name}`) : bySeller.get(who);
    const out = [];
    if (set) for (const id of set) {
      stats.visits++;
      const o = offers.get(id);
      if (!o || o.status !== "open" || o.seller !== who) {
        set.delete(id);
        continue;
      }
      if (ocancelMatch(o, who, ticker, name)) out.push(o);
    }
    out.sort(byInsertion);
    if (check) same(`bulk cancel by ${who}`, out.map((o) => o.id), [...offers.values()].filter((o) => ocancelMatch(o, who, ticker, name)).map((o) => o.id));
    return out;
  };
  const voidTargets = (name, height) => {
    const set = byName.get(name);
    const out = [];
    if (set) for (const id of set) {
      stats.visits++;
      const o = offers.get(id);
      if (!o || o.status !== "open" || !isNameGive(o.give) || o.give.name !== name) {
        set.delete(id);
        continue;
      }
      if (voidMatch(o, name, height)) out.push(o);
    }
    out.sort(byInsertion);
    if (check) same(`voids of ${name} at ${height}`, out.map((o) => o.id), [...offers.values()].filter((o) => voidMatch(o, name, height)).map((o) => o.id));
    return out;
  };
  let checked = 0;
  const verify = (height, force = false) => {
    if (!check || !force && ++checked % checkEvery !== 0) return;
    const fail3 = (what) => {
      throw new Error(`replay index check: ${what}`);
    };
    const queued = (q) => new Set([...q.entries()].map(([k, id]) => `${k}\0${id}`));
    const oq = queued(offerQ), bq = queued(bidQ), nq = queued(nameQ), rq = queued(recaptureQ);
    for (const id of openOffers) {
      const o = offers.get(id);
      if (!o || o.status !== "open") fail3(`openOffers names ${id}, which is not open`);
      const k = effExpiry(o, regimeHeight());
      if (k === k && !oq.has(`${k}\0${id}`)) fail3(`open offer ${id} has no queue entry at ${k}`);
    }
    for (const id of openBids) {
      const b = bids.get(id);
      if (!b || b.status !== "open") fail3(`openBids names ${id}, which is not open`);
      const k = effExpiry(b, regimeHeight());
      if (k === k && !bq.has(`${k}\0${id}`)) fail3(`open bid ${id} has no queue entry at ${k}`);
    }
    for (const nm of pendingNames) {
      const n = names.get(nm);
      if (!n || !n.pending) fail3(`pendingNames names ${nm}, which is not pending`);
    }
    for (const [nm, n] of names) {
      if (!n.pending) continue;
      if (!pendingNames.has(nm)) fail3(`pending ${nm} is not in pendingNames`);
      if (!pendingBy.get(n.owner)?.has(nm)) fail3(`pending ${nm} is not a candidate of its owner ${n.owner}`);
      if (n.finalizeBy !== void 0 && !nq.has(`${n.finalizeBy}\0${nm}`)) fail3(`pending ${nm} has no queue entry at ${n.finalizeBy}`);
    }
    for (const [nm, r] of recaptures) {
      if (!recaptureBy.get(r.owner)?.has(nm)) fail3(`recapture ${nm} is not a candidate of its owner ${r.owner}`);
      if (!rq.has(`${r.finalizeBy}\0${nm}`)) fail3(`recapture ${nm} has no queue entry at ${r.finalizeBy}`);
    }
    for (const o of offers.values()) {
      if (o.status === "open" && !(o.taker !== void 0 && o.height >= V28_HEIGHT) && !(bySeller.get(o.seller)?.has(o.id) && bySellerAsset.get(assetKey(o.seller, o.give))?.has(o.id))) fail3(`open offer ${o.id} is not a candidate of its seller`);
      if (o.status === "open" && isNameGive(o.give) && !byName.get(o.give.name)?.has(o.id)) fail3(`open name offer ${o.id} is not a candidate of ${o.give.name}`);
      if (height >= maxHoldRead && o.claimedBy !== void 0 && holdLive(o, o.claimedBy, height) && !holdsBy.get(o.claimedBy)?.has(o.id)) fail3(`live hold on ${o.id} is not a candidate of ${o.claimedBy}`);
    }
  };
  return {
    offers,
    bids,
    names,
    recaptures,
    addOffer,
    setOfferStatus,
    setClaim,
    addBid,
    setBidStatus,
    putName,
    setNameOwner,
    finalizeName,
    putRecapture,
    deleteRecapture,
    sweep,
    endSplit: () => {
      splitSweep = false;
    },
    pendingCount,
    recaptureCount,
    liveHoldCount,
    ocancelTargets,
    voidTargets,
    verify,
    stats
  };
}
var V15_EPOCH = epochOf(V15_HEIGHT);
var paidThrough = (n) => n.paidThroughEpoch ?? V15_EPOCH + NAME_TERM_EPOCHS;
var lapsed = (n, ep) => ep > paidThrough(n) + NAME_GRACE_EPOCHS;
var inGrace = (n, ep) => ep > paidThrough(n) && !lapsed(n, ep);
var earlierAnchor = (effHeight, pos, id, inc) => effHeight < inc.effHeight || effHeight === inc.effHeight && (pos < inc.pos || pos === inc.pos && id < inc.id);
function applyNcommit(c, ev, rec) {
  const { commits, applied, refused } = c;
  const v11 = ev.height >= V11_HEIGHT;
  if (!v11) {
    refused(ev, ev.id, "ncommit", "GATE_NOT_ACTIVE", "before v1.1 activation");
    return;
  }
  const prev = commits.get(rec.commit);
  if (prev === void 0 || ev.height < prev) commits.set(rec.commit, ev.height);
  applied(ev, ev.id, "ncommit", "NAME_COMMITTED");
}
function applyName(c, ev, rec, who, feeToTreasury) {
  const { commits, names, recaptures, applied, refused, putName, voidOpenNameOffers, store } = c;
  const v11 = ev.height >= V11_HEIGHT;
  const v15 = ev.height >= V15_HEIGHT;
  const v25 = ev.height >= V25_HEIGHT;
  const v26 = ev.height >= V26_HEIGHT;
  if (!v11) {
    refused(ev, ev.id, "name", "GATE_NOT_ACTIVE", "before v1.1 activation");
    return;
  }
  const regWindow = v25 || v26 ? REG_COMMIT_MAX_BLOCKS : COMMIT_MAX_BLOCKS;
  let effHeight = ev.height;
  if (rec.salt !== void 0) {
    const ch = nameCommit(rec.name, rec.salt, who);
    const cH = commits.get(ch);
    if (cH === void 0 || cH >= ev.height || ev.height - cH > regWindow) {
      refused(ev, ev.id, "name", "NAME_NO_COMMIT", "no valid in-window commit for this reveal");
      return;
    }
    effHeight = cH;
  }
  const cur = names.get(rec.name);
  const epClaim = epochOf(ev.height);
  const curActive = cur && cur.pending && cur.finalizeBy !== void 0 && ev.height > cur.finalizeBy ? void 0 : cur;
  if (curActive && !curActive.pending && v15 && lapsed(curActive, epClaim)) {
    if (v26) {
      if (rec.salt === void 0) {
        refused(ev, ev.id, "name", "NAME_SALT_REQUIRED", "v2.6: recapture requires a commit-reveal (salt)");
        return;
      }
      const cr = recaptures.get(rec.name);
      const crActive = cr && ev.height > cr.finalizeBy ? void 0 : cr;
      const better2 = !crActive || earlierAnchor(effHeight, ev.pos, ev.id, crActive);
      if (!better2) {
        refused(ev, ev.id, "name", "NAME_TAKEN_EARLIER", "recapture already reserved (earlier anchor wins)");
        return;
      }
      if (store.recaptureCount(who, rec.name, ev.height) >= MAX_PENDING_REG) {
        refused(ev, ev.id, "name", "CAP_PENDING_RECAPTURES", "too many pending recaptures (max reached)");
        return;
      }
      store.putRecapture(rec.name, { owner: who, effHeight, pos: ev.pos, id: ev.id, height: ev.height, finalizeBy: effHeight + REG_COMMIT_MAX_BLOCKS + REG_FINALIZE_GRACE_BLOCKS });
      if (crActive) applied(ev, ev.id, "name", "NAME_RECAPTURE_RESERVED_DISPLACED", "recapture reserved (displaced prior reservation)");
      else applied(ev, ev.id, "name", "NAME_RECAPTURE_RESERVED", "recapture reserved (pending finalize)");
      return;
    }
    const fee = expiredClaimFee(rec.name, epClaim - (paidThrough(curActive) + NAME_GRACE_EPOCHS), ev.height);
    if (feeToTreasury < fee) {
      refused(ev, ev.id, "name", "TREASURY_FEE_UNPAID", "lapsed-name claim fee unpaid (decaying premium)");
      return;
    }
    voidOpenNameOffers(rec.name, ev.height);
    putName(rec.name, { owner: who, effHeight, pos: ev.pos, id: ev.id, height: ev.height, locked: false, viaFill: true, paidThroughEpoch: epClaim + NAME_TERM_EPOCHS });
    c.feesPaid += fee;
    applied(ev, ev.id, "name", "NAME_RECLAIMED", "lapsed lease re-claimed (premium)");
    return;
  }
  if (v25) {
    if (rec.salt === void 0) {
      refused(ev, ev.id, "name", "NAME_SALT_REQUIRED", "v2.5: registration requires a commit-reveal (salt)");
      return;
    }
    const better2 = !curActive || !curActive.viaFill && earlierAnchor(effHeight, ev.pos, ev.id, curActive);
    if (!better2) {
      if (curActive?.viaFill) refused(ev, ev.id, "name", "NAME_TAKEN_PURCHASED", "name taken (purchased \u2014 not displaceable)");
      else refused(ev, ev.id, "name", "NAME_TAKEN_EARLIER", "name taken (earlier anchor wins)");
      return;
    }
    if (store.pendingCount(who, rec.name, ev.height) >= MAX_PENDING_REG) {
      refused(ev, ev.id, "name", "CAP_PENDING_RESERVATIONS", "too many pending reservations (max reached)");
      return;
    }
    if (curActive) {
      voidOpenNameOffers(rec.name, ev.height);
    }
    putName(rec.name, { owner: who, effHeight, pos: ev.pos, id: ev.id, height: ev.height, locked: false, pending: true, finalizeBy: effHeight + REG_COMMIT_MAX_BLOCKS + REG_FINALIZE_GRACE_BLOCKS });
    if (curActive) applied(ev, ev.id, "name", "NAME_RESERVED_DISPLACED", "reserved (displaced prior reservation)");
    else applied(ev, ev.id, "name", "NAME_RESERVED", "reserved (pending finalize)");
    return;
  }
  if (feeToTreasury < nameRegFee(rec.name, ev.height)) {
    refused(ev, ev.id, "name", "TREASURY_FEE_UNPAID", "name registration fee unpaid");
    return;
  }
  const cand = {
    owner: who,
    effHeight,
    pos: ev.pos,
    id: ev.id,
    height: ev.height,
    locked: false,
    ...v15 ? { paidThroughEpoch: epClaim + NAME_TERM_EPOCHS } : {}
  };
  const better = !curActive || !curActive.viaFill && earlierAnchor(effHeight, ev.pos, ev.id, curActive);
  if (!better) {
    if (curActive?.viaFill) refused(ev, ev.id, "name", "NAME_TAKEN_PURCHASED", "name taken (purchased \u2014 not displaceable)");
    else refused(ev, ev.id, "name", "NAME_TAKEN_EARLIER", "name taken (earlier anchor wins)");
    return;
  }
  if (curActive) {
    voidOpenNameOffers(rec.name, ev.height);
  }
  putName(rec.name, cand);
  c.feesPaid += nameRegFee(rec.name, ev.height);
  if (curActive) applied(ev, ev.id, "name", "NAME_REGISTERED_DISPLACED", "displaced prior holder");
  else applied(ev, ev.id, "name", "NAME_REGISTERED");
}
function applyNfinalize(c, ev, rec, who, feeToTreasury) {
  const { commits, names, recaptures, applied, refused, putName, voidOpenNameOffers, store } = c;
  const v25 = ev.height >= V25_HEIGHT;
  const v26 = ev.height >= V26_HEIGHT;
  if (!v25) {
    refused(ev, ev.id, "nfinalize", "GATE_NOT_ACTIVE", "before v2.5 activation");
    return;
  }
  const n = names.get(rec.name);
  if (n && n.pending && n.owner === who) {
    const cH = commits.get(nameCommit(rec.name, rec.salt, who));
    if (cH === void 0 || cH !== n.effHeight) {
      refused(ev, ev.id, "nfinalize", "NAME_SALT_MISMATCH", "salt does not match the reservation commit");
      return;
    }
    if (!(ev.height > n.effHeight + REG_COMMIT_MAX_BLOCKS)) {
      refused(ev, ev.id, "nfinalize", "NAME_FINALIZE_TOO_EARLY", "too early \u2014 displacement contest not yet frozen");
      return;
    }
    if (n.finalizeBy !== void 0 && ev.height > n.finalizeBy) {
      refused(ev, ev.id, "nfinalize", "NAME_RESERVATION_EXPIRED", "reservation expired");
      return;
    }
    if (feeToTreasury < nameRegFee(rec.name, ev.height)) {
      refused(ev, ev.id, "nfinalize", "TREASURY_FEE_UNPAID", "name registration fee unpaid");
      return;
    }
    store.finalizeName(rec.name, n);
    n.paidThroughEpoch = epochOf(ev.height) + NAME_TERM_EPOCHS;
    c.feesPaid += nameRegFee(rec.name, ev.height);
    applied(ev, ev.id, "nfinalize", "NAME_FINALIZED");
    return;
  }
  const r = v26 ? recaptures.get(rec.name) : void 0;
  if (r && r.owner === who) {
    const cH = commits.get(nameCommit(rec.name, rec.salt, who));
    if (cH === void 0 || cH !== r.effHeight) {
      refused(ev, ev.id, "nfinalize", "NAME_SALT_MISMATCH", "salt does not match the recapture commit");
      return;
    }
    if (!(ev.height > r.effHeight + REG_COMMIT_MAX_BLOCKS)) {
      refused(ev, ev.id, "nfinalize", "NAME_FINALIZE_TOO_EARLY", "too early \u2014 recapture contest not yet frozen");
      return;
    }
    if (ev.height > r.finalizeBy) {
      refused(ev, ev.id, "nfinalize", "NAME_RESERVATION_EXPIRED", "recapture reservation expired");
      return;
    }
    const cur = names.get(rec.name);
    const ep = epochOf(ev.height);
    if (!cur || cur.pending || !lapsed(cur, ep)) {
      store.deleteRecapture(rec.name);
      refused(ev, ev.id, "nfinalize", "NAME_NOT_LAPSED", "name is no longer lapsed");
      return;
    }
    const fee = expiredClaimFee(rec.name, ep - (paidThrough(cur) + NAME_GRACE_EPOCHS), ev.height);
    if (feeToTreasury < fee) {
      refused(ev, ev.id, "nfinalize", "TREASURY_FEE_UNPAID", "recapture premium unpaid (decaying)");
      return;
    }
    voidOpenNameOffers(rec.name, ev.height);
    putName(rec.name, { owner: who, effHeight: r.effHeight, pos: r.pos, id: r.id, height: r.height, locked: false, paidThroughEpoch: ep + NAME_TERM_EPOCHS });
    store.deleteRecapture(rec.name);
    c.feesPaid += fee;
    applied(ev, ev.id, "nfinalize", "NAME_RECAPTURE_FINALIZED", "recapture finalized (premium)");
    return;
  }
  refused(ev, ev.id, "nfinalize", "NAME_NO_RESERVATION", "no matching pending reservation you own");
}
function applyNxfer(c, ev, rec, who) {
  const { names, applied, refused, store } = c;
  const v15 = ev.height >= V15_HEIGHT;
  const n = names.get(rec.name);
  if (!n || n.owner !== who) {
    refused(ev, ev.id, "nxfer", "NAME_NOT_OWNER", "not the name owner");
    return;
  }
  if (n.pending) {
    refused(ev, ev.id, "nxfer", "NAME_PENDING", "name reservation not yet finalized");
    return;
  }
  if (v15 && lapsed(n, epochOf(ev.height))) {
    refused(ev, ev.id, "nxfer", "NAME_LAPSED", "lease lapsed \u2014 claim it instead");
    return;
  }
  if (n.locked) {
    refused(ev, ev.id, "nxfer", "NAME_LOCKED", "name is locked by an open offer");
    return;
  }
  store.setNameOwner(rec.name, n, rec.to.toLowerCase());
  n.addr = void 0;
  n.profile = void 0;
  applied(ev, ev.id, "nxfer", "NAME_TRANSFERRED");
}
function applyNset(c, ev, rec, who) {
  const { names, applied, refused } = c;
  const v15 = ev.height >= V15_HEIGHT;
  const v23 = ev.height >= V23_HEIGHT;
  const n = names.get(rec.name);
  if (!n || n.owner !== who) {
    refused(ev, ev.id, "nset", "NAME_NOT_OWNER", "not the name owner");
    return;
  }
  if (n.pending) {
    refused(ev, ev.id, "nset", "NAME_PENDING", "name reservation not yet finalized");
    return;
  }
  if (v15 && lapsed(n, epochOf(ev.height))) {
    refused(ev, ev.id, "nset", "NAME_LAPSED", "lease lapsed \u2014 claim it instead");
    return;
  }
  if (v23 && rec.addr.toLowerCase() === ZERO_ADDR) n.addr = void 0;
  else n.addr = rec.addr.toLowerCase();
  applied(ev, ev.id, "nset", "NAME_ADDR_SET");
}
function applyNprofile(c, ev, rec, who) {
  const { names, applied, refused } = c;
  const v15 = ev.height >= V15_HEIGHT;
  const v19 = ev.height >= V19_HEIGHT;
  if (!v19) {
    refused(ev, ev.id, "nprofile", "GATE_NOT_ACTIVE", "before v1.9 activation");
    return;
  }
  const n = names.get(rec.name);
  if (!n || n.owner !== who) {
    refused(ev, ev.id, "nprofile", "NAME_NOT_OWNER", "not the name owner");
    return;
  }
  if (n.pending) {
    refused(ev, ev.id, "nprofile", "NAME_PENDING", "name reservation not yet finalized");
    return;
  }
  if (v15 && lapsed(n, epochOf(ev.height))) {
    refused(ev, ev.id, "nprofile", "NAME_LAPSED", "lease lapsed \u2014 claim it instead");
    return;
  }
  n.profile = Object.keys(rec.p).length ? { ...rec.p } : void 0;
  applied(ev, ev.id, "nprofile", "NAME_PROFILE_SET");
}
function applyNrenew(c, ev, rec, who, feeToTreasury) {
  const { names, applied, refused } = c;
  const v15 = ev.height >= V15_HEIGHT;
  if (!v15) {
    refused(ev, ev.id, "nrenew", "GATE_NOT_ACTIVE", "nrenew needs v1.5");
    return;
  }
  const n = names.get(rec.name);
  const ep = epochOf(ev.height);
  if (n && n.pending) {
    refused(ev, ev.id, "nrenew", "NAME_PENDING", "name reservation not yet finalized");
    return;
  }
  if (!n || lapsed(n, ep)) {
    refused(ev, ev.id, "nrenew", "NAME_NO_LIVE_LEASE", "no live lease (lapsed names are claimed, not renewed)");
    return;
  }
  if (inGrace(n, ep) && who !== n.owner) {
    refused(ev, ev.id, "nrenew", "NAME_GRACE_OWNER_ONLY", "grace period: only the owner may renew");
    return;
  }
  if (feeToTreasury < nameRegFee(rec.name, ev.height)) {
    refused(ev, ev.id, "nrenew", "TREASURY_FEE_UNPAID", "renewal fee unpaid");
    return;
  }
  n.paidThroughEpoch = paidThrough(n) + NAME_TERM_EPOCHS;
  c.feesPaid += nameRegFee(rec.name, ev.height);
  applied(ev, ev.id, "nrenew", "NAME_RENEWED", `paid through epoch ${n.paidThroughEpoch}`);
}
function applyOffer(c, ev, rec, who) {
  const { tokens, names, offerLock, bids, bal, applied, refused, store } = c;
  const v11 = ev.height >= V11_HEIGHT;
  const v15 = ev.height >= V15_HEIGHT;
  const v16 = ev.height >= V16_HEIGHT;
  const wantIsToken = isTokenWant(rec.want);
  const refusal = offerEnvelopeRefusal(rec, who, ev.height, ev.expiresEpoch);
  if (refusal !== null) {
    refused(ev, ev.id, "offer", refusal.code, refusal.note);
    return;
  }
  const payto = (rec.want.payto ?? who).toLowerCase();
  const give = rec.give;
  if (isNameGive(give)) {
    const n = names.get(give.name);
    if (!n || n.owner !== who) {
      refused(ev, ev.id, "offer", "NAME_NOT_OWNER", "you don't own this name");
      return;
    }
    if (n.pending) {
      refused(ev, ev.id, "offer", "NAME_PENDING", "name reservation not yet finalized");
      return;
    }
    if (n.locked) {
      refused(ev, ev.id, "offer", "NAME_LOCKED", "name already locked by another offer");
      return;
    }
    const saleEmbargo = ev.height >= V27_HEIGHT ? REG_COMMIT_MAX_BLOCKS : COMMIT_MAX_BLOCKS;
    if (ev.height >= V13_HEIGHT && !n.viaFill && ev.height - n.effHeight <= saleEmbargo) {
      refused(ev, ev.id, "offer", "NAME_TOO_YOUNG", "name too young to sell (must out-age the reveal window)");
      return;
    }
    if (v15 && paidThrough(n) < ev.expiresEpoch) {
      refused(ev, ev.id, "offer", "OFFER_LEASE_TOO_SHORT", "v1.5: lease ends inside the offer window (renew first)");
      return;
    }
    n.locked = true;
  } else {
    if (!tokens.has(give.ticker)) {
      refused(ev, ev.id, "offer", "TOKEN_UNKNOWN", "unknown ticker");
      return;
    }
    const amt = parseAmount(give.amount);
    const s = bal(give.ticker, who);
    if (s.available < amt) {
      refused(ev, ev.id, "offer", "TOKEN_BALANCE_LOW", "insufficient available balance");
      return;
    }
    s.available -= amt;
    s.locked += amt;
    offerLock.set(ev.id, amt);
  }
  const o = {
    id: ev.id,
    seller: who,
    give,
    want: wantIsToken ? { ticker: rec.want.ticker, amount: rec.want.amount, payto } : { value: rec.want.value, payto },
    ...rec.taker ? { taker: rec.taker.toLowerCase() } : {},
    ...rec.min !== void 0 ? { min: rec.min, paid: "0", delivered: "0", fills: [] } : {},
    ...rec.bid !== void 0 ? { bid: rec.bid } : {},
    status: "open",
    expiresEpoch: ev.expiresEpoch,
    height: ev.height,
    feeBps: v11 ? v16 ? FEE_BPS_V16 : FEE_BPS : 0
  };
  store.addOffer(o);
  const linked = rec.bid !== void 0 ? bids.get(rec.bid) : void 0;
  if (linked) linked.offers.push(ev.id);
  applied(ev, ev.id, "offer", "OFFER_CREATED");
}
function applyBid(c, ev, rec, who) {
  const { applied, refused, store } = c;
  const v12 = ev.height >= V12_HEIGHT;
  if (!v12) {
    refused(ev, ev.id, "bid", "GATE_NOT_ACTIVE", "bids need v1.2");
    return;
  }
  if (!Number.isSafeInteger(ev.expiresEpoch)) {
    refused(ev, ev.id, "bid", "EXPIRY_UNSAFE", "expiresEpoch out of safe-integer range");
    return;
  }
  if (epochOf(ev.height) > ev.expiresEpoch) {
    refused(ev, ev.id, "bid", "EXPIRY_PAST", "already expired at anchor");
    return;
  }
  if (ev.height >= V21_HEIGHT && ev.height < V22_HEIGHT && ev.expiresEpoch - epochOf(ev.height) > MAX_OFFER_EPOCHS) {
    refused(ev, ev.id, "bid", "EXPIRY_TOO_LONG", "v2.1: bid duration exceeds the max");
    return;
  }
  store.addBid({
    id: ev.id,
    bidder: who,
    want: rec.want,
    give: rec.give,
    status: "open",
    expiresEpoch: ev.expiresEpoch,
    height: ev.height,
    offers: []
  });
  applied(ev, ev.id, "bid", "BID_CREATED");
}
function applyOcancel(c, ev, rec, who) {
  const { applied, refused, releaseGive, setOfferStatus, store } = c;
  const v12 = ev.height >= V12_HEIGHT;
  if (!v12) {
    refused(ev, ev.id, "ocancel", "GATE_NOT_ACTIVE", "ocancel needs v1.2");
    return;
  }
  const targets = store.ocancelTargets(who, rec.ticker, rec.name);
  if (ev.height >= V14_HEIGHT) {
    c.pendingCancels.push(() => {
      let n = 0;
      for (const o of targets) {
        if (ev.height >= V28_HEIGHT && o.claimTxid !== void 0 && claimHeld(o, ev.height)) continue;
        if (o.status === "open") {
          releaseGive(o);
          setOfferStatus(o, "cancelled");
          n++;
        }
      }
      applied(ev, ev.id, "ocancel", "OFFER_BULK_CANCELLED", `${n} cancelled (deferred past same-block fills)`);
    });
  } else {
    for (const o of targets) {
      releaseGive(o);
      setOfferStatus(o, "cancelled");
    }
    applied(ev, ev.id, "ocancel", "OFFER_BULK_CANCELLED", `${targets.length} cancelled`);
  }
}
function applyFclaim(c, ev, rec, who) {
  const { offers, fclaims, applied, refused, store } = c;
  if (ev.height < V28_HEIGHT) {
    refused(ev, ev.id, "fclaim", "GATE_NOT_ACTIVE", "fclaim needs v2.8");
    return;
  }
  const target = offers.get(rec.offer);
  const E = ev.expiresEpoch;
  const deny = (code, why) => {
    fclaims.set(ev.id, { offer: rec.offer, proposer: who, expiresEpoch: E, height: ev.height, granted: false });
    refused(ev, ev.id, "fclaim", code, why);
  };
  if (!Number.isSafeInteger(E)) {
    deny("EXPIRY_UNSAFE", "expiresEpoch out of safe-integer range");
    return;
  }
  if (!target) {
    deny("OFFER_UNKNOWN", "unknown offer");
    return;
  }
  if (target.status !== "open") {
    deny("OFFER_NOT_OPEN", `offer ${target.status}`);
    return;
  }
  if (target.taker) {
    deny("CLAIM_TAKER_BOUND", "taker-bound offer needs no claim");
    return;
  }
  if (isTokenWant(target.want)) {
    deny("CLAIM_TOKEN_PRICED", "claims are for CSD-priced offers");
    return;
  }
  if (E > effExpiry(target, ev.height)) {
    deny("CLAIM_OUTLIVES_OFFER", "hold would outlive the offer expiry");
    return;
  }
  if (E > epochOf(ev.height) + FCLAIM_MAX_EPOCH_AHEAD) {
    deny("CLAIM_TOO_FAR_AHEAD", "hold too far ahead (anti-squat)");
    return;
  }
  if (epochOf(ev.height) > E) {
    deny("EXPIRY_PAST", "expiry already in the past");
    return;
  }
  if (claimHeld(target, ev.height)) {
    deny("CLAIM_HOLD_LIVE", "offer already claimed (hold live)");
    return;
  }
  if (target.claimedBy === who && target.claimUntilHeight !== void 0 && ev.height < target.claimUntilHeight + claimGrace(target) + CLAIM_COOLDOWN_BLOCKS) {
    deny("CLAIM_COOLDOWN", "claim cooldown (you just held this offer)");
    return;
  }
  if (store.liveHoldCount(who, ev.height) >= MAX_ACTIVE_CLAIMS) {
    deny("CAP_LIVE_HOLDS", `max ${MAX_ACTIVE_CLAIMS} live claims per address`);
    return;
  }
  store.setClaim(target, who, (E + 1) * EPOCH_LEN, ev.id);
  fclaims.set(ev.id, { offer: rec.offer, proposer: who, expiresEpoch: E, height: ev.height, granted: true });
  applied(ev, ev.id, "fclaim", "CLAIM_GRANTED");
}
function offerEnvelopeRefusal(rec, who, height, expiresEpoch) {
  const wantIsToken = isTokenWant(rec.want);
  if ((wantIsToken || rec.min !== void 0 || rec.bid !== void 0) && height < V12_HEIGHT) return { code: "GATE_NOT_ACTIVE", note: "v1.2 offer shape before activation" };
  if (height >= V13_HEIGHT && height < V17_HEIGHT && !wantIsToken && rec.taker === void 0) return { code: "OFFER_TAKER_REQUIRED", note: "v1.3: CSD-priced offers must be taker-bound (use bid/RFQ)" };
  if ((rec.want.payto ?? who).toLowerCase() === TREASURY_ADDR) return { code: "OFFER_PAYTO_TREASURY", note: "payto cannot be the protocol treasury" };
  if (!Number.isSafeInteger(expiresEpoch)) return { code: "EXPIRY_UNSAFE", note: "expiresEpoch out of safe-integer range" };
  if (epochOf(height) > expiresEpoch) return { code: "EXPIRY_PAST", note: "already expired at anchor" };
  if (height >= V21_HEIGHT && height < V22_HEIGHT && expiresEpoch - epochOf(height) > MAX_OFFER_EPOCHS) return { code: "EXPIRY_TOO_LONG", note: "v2.1: offer duration exceeds the max" };
  if (isNameGive(rec.give) && height < V11_HEIGHT) return { code: "GATE_NOT_ACTIVE", note: "name offers need v1.1" };
  return null;
}
function applyDeploy(c, ev, rec, who, feeToTreasury) {
  const { tokens, applied, refused } = c;
  const v11 = ev.height >= V11_HEIGHT;
  if (tokens.has(rec.ticker)) {
    refused(ev, ev.id, "deploy", "TOKEN_TICKER_TAKEN", "ticker taken (first anchor wins)");
    return;
  }
  if (v11 && feeToTreasury < BigInt(DEPLOY_FEE)) {
    refused(ev, ev.id, "deploy", "TREASURY_FEE_UNPAID", "deploy fee unpaid");
    return;
  }
  const supply = parseAmount(rec.supply);
  const mintLimit = rec.mint === "open" ? parseAmount(rec.mintLimit) : null;
  tokens.set(rec.ticker, {
    minted: 0n,
    supply,
    mintLimit,
    meta: { ticker: rec.ticker, deployId: ev.id, deployer: who, name: rec.name, decimals: rec.decimals, supply: rec.supply, minted: "0", mint: rec.mint, mintLimit: rec.mintLimit, height: ev.height }
  });
  if (v11) c.feesPaid += BigInt(DEPLOY_FEE);
  applied(ev, ev.id, "deploy", "TOKEN_DEPLOYED");
}
function applyMint(c, ev, rec, who) {
  const { tokens, bal, applied, refused } = c;
  const tok = tokens.get(rec.ticker);
  if (!tok) {
    refused(ev, ev.id, "mint", "TOKEN_UNKNOWN", "unknown ticker");
    return;
  }
  const remaining = tok.supply - tok.minted;
  if (remaining <= 0n) {
    refused(ev, ev.id, "mint", "TOKEN_SUPPLY_EXHAUSTED", "supply exhausted");
    return;
  }
  let credit;
  if (tok.meta.mint === "issuer") {
    if (who !== tok.meta.deployer) {
      refused(ev, ev.id, "mint", "TOKEN_NOT_ISSUER", "issuer-only mint");
      return;
    }
    const req = rec.amount !== void 0 ? parseAmount(rec.amount) : null;
    if (req === null) {
      refused(ev, ev.id, "mint", "TOKEN_MINT_AMOUNT_REQUIRED", "issuer mint requires amount");
      return;
    }
    credit = req < remaining ? req : remaining;
  } else {
    const req = rec.amount !== void 0 ? parseAmount(rec.amount) : tok.mintLimit;
    const capped = req < tok.mintLimit ? req : tok.mintLimit;
    credit = capped < remaining ? capped : remaining;
  }
  tok.minted += credit;
  bal(rec.ticker, who).available += credit;
  applied(ev, ev.id, "mint", "TOKEN_MINTED", credit.toString(), [tokenMove("mint", rec.ticker, null, who, credit)]);
}
function applyTransfer(c, ev, rec, who) {
  const { tokens, bal, applied, refused } = c;
  if (!tokens.has(rec.ticker)) {
    refused(ev, ev.id, "transfer", "TOKEN_UNKNOWN", "unknown ticker");
    return;
  }
  const amt = parseAmount(rec.amount);
  const from = bal(rec.ticker, who);
  if (from.available < amt) {
    refused(ev, ev.id, "transfer", "TOKEN_BALANCE_LOW", "insufficient available balance");
    return;
  }
  const to = rec.to.toLowerCase();
  from.available -= amt;
  bal(rec.ticker, to).available += amt;
  applied(ev, ev.id, "transfer", "TOKEN_TRANSFERRED", void 0, [tokenMove("xfer", rec.ticker, who, to, amt)]);
}
function applyTmeta(c, ev, rec, who) {
  const { tokens, applied, refused } = c;
  const v15 = ev.height >= V15_HEIGHT;
  if (!v15) {
    refused(ev, ev.id, "tmeta", "GATE_NOT_ACTIVE", "tmeta needs v1.5");
    return;
  }
  const tok = tokens.get(rec.ticker);
  if (!tok) {
    refused(ev, ev.id, "tmeta", "TOKEN_UNKNOWN", "unknown ticker");
    return;
  }
  if (who !== tok.meta.deployer) {
    refused(ev, ev.id, "tmeta", "TOKEN_NOT_ISSUER", "issuer-only metadata");
    return;
  }
  tok.meta.tmeta = rec.hash;
  applied(ev, ev.id, "tmeta", "TOKEN_META_SET");
}
var ord = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function eventId(e) {
  return e.kind === "propose" ? e.id : e.txid;
}
function applyOrder(a, b) {
  return a.height - b.height || Number(a.kind === "attest") - Number(b.kind === "attest") || a.pos - b.pos || ord(eventId(a), eventId(b));
}
var FeeUnknownError = class extends Error {
  reason;
  id;
  height;
  constructor(reason, id, height) {
    super(`the fee of ${id} at height ${height} is ${reason === "absent" ? "absent at or above H" : "not a decimal u64"}: the record is not decided`);
    this.name = "FeeUnknownError";
    this.reason = reason;
    this.id = id;
    this.height = height;
  }
};
var pqHeightOf = (opts) => checkedPqHeight(opts.pqHeight === void 0 ? PQ_HEIGHT : opts.pqHeight);
var checkedPqHeight = (h) => {
  if (!isPqHeight(h)) throw new Error(`resolve: pqHeight ${String(h)} is neither null nor a height above 0`);
  return h;
};
var unreadFeeOf = (opts) => {
  const u = opts.unreadFee ?? "undecided";
  if (u !== "undecided" && u !== "by-rule") throw new Error(`resolve: unreadFee ${String(u)} is neither "undecided" nor "by-rule"`);
  return u;
};
function feeVerdict(fee, kind, height, pqHeight) {
  checkedPqHeight(pqHeight);
  if (fee === void 0) return pqHeight === null || height < pqHeight ? null : "absent";
  if (!isFee(fee)) return "malformed";
  return BigInt(fee) < (kind === "propose" ? CONVENTION_MIN_FEE_PROPOSE : CONVENTION_MIN_FEE_ATTEST) ? "below" : null;
}
function feeBelowMinimum(ev, pqHeight) {
  const v = feeVerdict(ev.fee, ev.kind, ev.height, pqHeight);
  if (v === "absent" || v === "malformed") throw new FeeUnknownError(v, String(eventId(ev)), ev.height);
  return v === "below";
}
function resolve(events, tipHeight, opts = {}) {
  return replay(events, tipHeight, { pqHeight: opts.pqHeight, unreadFee: opts.unreadFee });
}
function replay(events, tipHeight, opts = {}) {
  if (unreadFeeOf(opts) === "by-rule") {
    const { state, deciding } = replayUnread(events, tipHeight, opts);
    const first = deciding[0];
    if (first) throw new FeeUnknownError("absent", eventId(first), first.height);
    return state;
  }
  const fold = createFold(opts);
  for (const e of [...events].sort(applyOrder)) fold.apply(e);
  return fold.finish(tipHeight);
}
var reads = (ev, seen) => !(ev.height >= V29_HEIGHT && seen(eventId(ev))) && !beforeActivation(ev.height);
function replayUnread(events, tipHeight, opts = {}) {
  const pqHeight = pqHeightOf(opts);
  const unread = [], seen = /* @__PURE__ */ new Set();
  const taken = [...events].sort(applyOrder).map((e) => {
    if (!reads(e, (id) => seen.has(id))) return e;
    if (e.height >= V29_HEIGHT) seen.add(eventId(e));
    if (feeVerdict(e.fee, e.kind, e.height, pqHeight) !== "absent") return e;
    const atMinimum = { ...e, fee: String(e.kind === "propose" ? CONVENTION_MIN_FEE_PROPOSE : CONVENTION_MIN_FEE_ATTEST) };
    unread.push(atMinimum);
    return atMinimum;
  });
  const fold = createFold(opts);
  for (const e of taken) fold.apply(e);
  const state = fold.finish(tipHeight);
  const decided = new Set(state.events.filter(decidesState).map((e) => e.id));
  return { state, deciding: unread.filter((e) => decided.has(eventId(e))) };
}
function createFold(opts = {}) {
  const seenIds = /* @__PURE__ */ new Set();
  const pqHeight = pqHeightOf(opts);
  const store = createStore(opts);
  const c = createContext(store);
  const { refused, sweepExpired } = c;
  let pendingBlock = -1;
  const applyPendingCancels = () => {
    for (const f of c.pendingCancels) f();
    c.pendingCancels = [];
  };
  const inDomain = (height) => {
    if (!isChainHeight(height)) store.endSplit();
  };
  const apply = (ev) => {
    inDomain(ev.height);
    if (!reads(ev, (id) => seenIds.has(id))) return;
    const belowMinimum = feeBelowMinimum(ev, pqHeight);
    if (ev.height >= V29_HEIGHT) seenIds.add(eventId(ev));
    if (ev.height !== pendingBlock) {
      applyPendingCancels();
      pendingBlock = ev.height;
    }
    sweepExpired(ev.height);
    store.verify(ev.height);
    if (belowMinimum) {
      refused(ev, eventId(ev), ev.kind, "FEE_BELOW_MINIMUM", `paid ${ev.fee} under the convention's minimum`);
      return;
    }
    const feeToTreasury = ev.kind === "propose" ? ptAmt((ev.paidTo ?? {})[TREASURY_ADDR]) : 0n;
    if (ev.kind === "propose") {
      const parsed = explainRecord(ev.uri, ev.payloadHash);
      if (!parsed.ok) {
        refused(ev, ev.id, "invalid", parsed.code, "unparseable/non-canonical record");
        return;
      }
      const rec = parsed.record;
      const who = ev.proposer.toLowerCase();
      switch (rec.t) {
        case "deploy":
          applyDeploy(c, ev, rec, who, feeToTreasury);
          break;
        case "mint":
          applyMint(c, ev, rec, who);
          break;
        case "transfer":
          applyTransfer(c, ev, rec, who);
          break;
        case "tmeta":
          applyTmeta(c, ev, rec, who);
          break;
        case "ncommit":
          applyNcommit(c, ev, rec);
          break;
        case "name":
          applyName(c, ev, rec, who, feeToTreasury);
          break;
        case "nfinalize":
          applyNfinalize(c, ev, rec, who, feeToTreasury);
          break;
        case "nxfer":
          applyNxfer(c, ev, rec, who);
          break;
        case "nset":
          applyNset(c, ev, rec, who);
          break;
        case "nprofile":
          applyNprofile(c, ev, rec, who);
          break;
        case "nrenew":
          applyNrenew(c, ev, rec, who, feeToTreasury);
          break;
        case "offer":
          applyOffer(c, ev, rec, who);
          break;
        case "bid":
          applyBid(c, ev, rec, who);
          break;
        case "ocancel":
          applyOcancel(c, ev, rec, who);
          break;
        case "fclaim":
          applyFclaim(c, ev, rec, who);
          break;
      }
    } else {
      applyAttest(c, ev);
    }
  };
  const finish = (tipHeight) => {
    applyPendingCancels();
    inDomain(tipHeight);
    sweepExpired(tipHeight + 1);
    store.verify(tipHeight + 1, true);
    return materialize(c, tipHeight);
  };
  const checkFees = (evs) => {
    const batch = /* @__PURE__ */ new Set();
    for (const ev of evs) {
      if (!reads(ev, (id) => seenIds.has(id) || batch.has(id))) continue;
      if (ev.height >= V29_HEIGHT) batch.add(eventId(ev));
      feeBelowMinimum(ev, pqHeight);
    }
  };
  return { apply, finish, checkFees };
}
function materialize(c, tipHeight) {
  const { tokens, balances, names, recaptures, offers, bids, fclaims, log } = c;
  const tokensOut = {};
  for (const [t, tok] of [...tokens.entries()].sort(([a], [b]) => ord(a, b))) tokensOut[t] = { ...tok.meta, minted: tok.minted.toString() };
  const balancesOut = {};
  for (const [t, m] of [...balances.entries()].sort(([a], [b]) => ord(a, b))) {
    const inner = {};
    for (const [a, b] of [...m.entries()].sort(([x], [y]) => ord(x, y))) {
      if (b.available === 0n && b.locked === 0n) continue;
      inner[a] = { available: b.available.toString(), locked: b.locked.toString() };
    }
    if (Object.keys(inner).length) balancesOut[t] = inner;
  }
  const namesOut = {};
  const tipV15 = tipHeight >= V15_HEIGHT;
  const tipV19 = tipHeight >= V19_HEIGHT;
  const tipV25 = tipHeight >= V25_HEIGHT;
  const tipEpoch = epochOf(tipHeight);
  for (const [nm, n] of [...names.entries()].sort(([a], [b]) => ord(a, b))) {
    if (tipV25 && n.pending) {
      namesOut[nm] = { name: nm, owner: n.owner, claimId: n.id, height: n.height, effectiveHeight: n.effHeight, locked: n.locked, pending: true, finalizeBy: n.finalizeBy };
      continue;
    }
    namesOut[nm] = {
      name: nm,
      owner: n.owner,
      claimId: n.id,
      height: n.height,
      effectiveHeight: n.effHeight,
      locked: n.locked,
      ...n.addr ? { addr: n.addr } : {},
      ...n.viaFill ? { viaFill: true } : {},
      // v1.9 profile materialized at v1.9+ tips ONLY (the apply is also gated) → every pre-v1.9 canonical
      // hash stays byte-identical; absent when empty/unset.
      ...tipV19 && n.profile ? { profile: n.profile } : {},
      // lease fields exist only at v1.5+ tips so every pre-v1.5 canonical hash stays pinned
      ...tipV15 ? { paidThroughEpoch: paidThrough(n), ...lapsed(n, tipEpoch) ? { expired: true } : {} } : {}
    };
  }
  const offersOut = {};
  for (const [id, o] of [...offers.entries()].sort(([a], [b]) => ord(a, b))) offersOut[id] = o;
  const bidsOut = {};
  for (const [id, b] of [...bids.entries()].sort(([a], [b2]) => ord(a, b2))) bidsOut[id] = b;
  const recapturesOut = {};
  for (const [nm, r] of [...recaptures.entries()].sort(([a], [b]) => ord(a, b))) recapturesOut[nm] = { owner: r.owner, effectiveHeight: r.effHeight, finalizeBy: r.finalizeBy };
  const fclaimsOut = {};
  for (const [txid2, fc] of [...fclaims.entries()].sort(([a], [b]) => ord(a, b))) if (fc.granted) fclaimsOut[txid2] = { offer: fc.offer, proposer: fc.proposer, expiresEpoch: fc.expiresEpoch, height: fc.height };
  return { tipHeight, tokens: tokensOut, balances: balancesOut, names: namesOut, offers: offersOut, bids: bidsOut, recaptures: recapturesOut, fclaims: fclaimsOut, events: log, feesPaid: c.feesPaid.toString() };
}
function canonicalState(s) {
  const sortKeys = (v) => {
    if (Array.isArray(v)) return v.map(sortKeys);
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.entries(v).sort(([a], [b]) => ord(a, b)).map(([k, x]) => [k, sortKeys(x)]));
    }
    return v;
  };
  const { events: _events, recaptures: _recaptures, fclaims: _fclaims, ...data } = s;
  return JSON.stringify(sortKeys(data));
}
function feesThatDecide(events, tipHeight, opts = {}) {
  return replayUnread(events, tipHeight, { pqHeight: opts.pqHeight }).deciding.map(eventId);
}
async function readDecidingFees(events, tipHeight, read, opts = {}) {
  let out = [...events];
  for (; ; ) {
    const ids = new Set(feesThatDecide(out, tipHeight, opts));
    if (ids.size === 0) return out;
    const need = [], asked = /* @__PURE__ */ new Set();
    for (const e of out) if (e.fee === void 0 && ids.has(eventId(e)) && !asked.has(eventId(e))) {
      asked.add(eventId(e));
      need.push(e);
    }
    const fees = await read(need);
    if (fees.length !== need.length) throw new Error(`readDecidingFees: ${fees.length} fees read for ${need.length} events`);
    const got = /* @__PURE__ */ new Map();
    need.forEach((e, i) => {
      const fee = fees[i];
      if (fee === void 0) throw new FeeUnknownError("absent", eventId(e), e.height);
      got.set(eventId(e), fee);
    });
    out = out.map((e) => e.fee === void 0 && got.has(eventId(e)) ? { ...e, fee: got.get(eventId(e)) } : e);
  }
}
function paidToFromOutputs(outputs) {
  const m = /* @__PURE__ */ Object.create(null);
  for (const o of outputs) {
    if (typeof o.value !== "number" || !Number.isSafeInteger(o.value) || o.value < 0) continue;
    m[o.addr] = (BigInt(m[o.addr] ?? "0") + BigInt(o.value)).toString();
  }
  return m;
}
function burnedPayment(paidTo, payer, offer2) {
  const read = (addr) => addr === payer ? 0n : ptAmt(paidTo?.[addr]);
  let counterparty = 0n;
  if (offer2) {
    for (const addr of /* @__PURE__ */ new Set([offer2.seller, offer2.want.payto])) if (addr !== TREASURY_ADDR) counterparty += read(addr);
  }
  return { treasury: read(TREASURY_ADDR), counterparty };
}
var CAIRNX_EVENT_RULE = Object.freeze({ domain: DOMAIN, activationHeight: ACTIVATION_HEIGHT });
var fail = (what) => {
  throw new Error(`events rule: ${what}`);
};
var isIndex = (v) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
function hexOf(v, bytes, what) {
  const h = typeof v === "string" && v.startsWith("0x") ? v.slice(2) : v;
  if (typeof h !== "string" || h.length !== bytes * 2 || !/^[0-9a-fA-F]*$/.test(h)) return fail(`${what} is not ${bytes}-byte hex`);
  return "0x" + h.toLowerCase();
}
function u64Of(v, what) {
  if (typeof v === "bigint" && v >= 0n && v < 1n << 64n) return v;
  if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 2 ** 53) return v;
  if (typeof v === "number" && Number.isInteger(v) && v > 2 ** 53) return fail(`${what} above 2^53 must be passed as a bigint`);
  return fail(`${what} is not a u64`);
}
function amountOf(v, what) {
  if (typeof v === "number" && v > Number.MAX_SAFE_INTEGER) fail(`${what} above 2^53 - 1 must be passed as a bigint`);
  return u64Of(v, what);
}
function feeOfTx(tx, spent) {
  if (!Array.isArray(tx?.inputs) || !Array.isArray(tx.outputs)) fail("the transaction has no input and output lists");
  if (!Array.isArray(spent) || spent.length !== tx.inputs.length) fail(`${tx.inputs.length} inputs, not ${spent?.length} spent values`);
  let inSum = 0n, outSum = 0n;
  for (const v of spent) inSum += BigInt(amountOf(v, "spent value"));
  if (inSum >= 1n << 64n) fail("the inputs' values exceed 2^64 - 1");
  for (const o of tx.outputs) outSum += BigInt(amountOf(o?.value, "output value"));
  if (outSum > inSum) fail("the outputs exceed the inputs");
  return String(inSum - outSum);
}
function feeFromSources(tx, sources) {
  if (!Array.isArray(tx?.inputs) || !Array.isArray(sources)) fail("the transaction has no input list, or its sources are not a list");
  const byId = /* @__PURE__ */ new Map();
  for (const s of sources) byId.set(txid(s), s);
  const seen = /* @__PURE__ */ new Set();
  const spent = tx.inputs.map((input, i) => {
    if (isCoinbaseInput(input)) fail(`input ${i} is a coinbase input, which spends no coin`);
    const id = hexOf(input?.prevTxid, 32, `input ${i}'s prevTxid`), vout = u32Of(input.vout, `input ${i}'s vout`), at = `${id}:${vout}`;
    if (seen.has(at)) fail(`input ${i} spends ${at}, which an earlier input spends`);
    seen.add(at);
    const source = byId.get(id) ?? fail(`input ${i} spends ${id}, and no source given recomputes to it`);
    return (source.outputs[vout] ?? fail(`input ${i} spends output ${vout} of ${id}, which it does not hold`)).value;
  });
  return feeOfTx(tx, spent);
}
function u32Of(v, what) {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 4294967295 ? v : fail(`${what} is not a u32`);
}
function checkRule(rule) {
  const d = rule?.domain;
  if (typeof d !== "string" || d === "" || !isWellFormedUtf16(d) || d.includes("\0") || d.includes(""))
    fail("the rule's domain must be non-empty, well-formed text without U+0000 or U+0001");
  if (!isIndex(rule.activationHeight)) fail("the rule's activation height must be a safe integer >= 0");
}
var kindOf = (app) => {
  const t = app?.type;
  return t === "None" ? "none" : t === "Propose" ? "propose" : t === "Attest" ? "attest" : fail(`unknown app type ${String(t)}`);
};
var domainOf = (app) => typeof app.domain === "string" ? app.domain : fail("a Propose domain is not text");
function paidToOf(outputs) {
  if (!Array.isArray(outputs)) fail("outputs is not a list");
  const counted = [];
  for (const o of outputs) {
    const addr = hexOf(o?.scriptPubkey, 20, "script_pubkey"), value = u64Of(o?.value, "output value");
    if (value <= Number.MAX_SAFE_INTEGER) counted.push({ addr, value: Number(value) });
  }
  return paidToFromOutputs(counted);
}
function eventOfTx(t, height, author, rule = CAIRNX_EVENT_RULE, fee) {
  checkRule(rule);
  if (!isIndex(height)) fail("height is not a safe integer >= 0");
  if (!isIndex(t?.pos)) fail("pos is not a safe integer >= 0");
  const txid2 = hexOf(t.txid, 32, "txid");
  const app = t.tx?.app;
  const kind = kindOf(app);
  if (kind === "none" || height < rule.activationHeight) return null;
  if (t.pos === 0) fail("position 0 is the coinbase, which carries no app payload");
  if (kind === "propose" && domainOf(app) !== rule.domain) return null;
  const paidTo = paidToOf(t.tx.outputs), who = hexOf(author, 20, "author");
  if (fee !== void 0 && !isFee(fee)) fail("fee is not a decimal u64");
  const feeField = fee === void 0 ? {} : { fee };
  if (kind === "propose") {
    const p = app;
    const uri = p.uri;
    if (typeof uri !== "string" || !isWellFormedUtf16(uri)) return fail("uri is not well-formed text");
    const e = u64Of(p.expiresEpoch, "expiresEpoch");
    return {
      kind: "propose",
      id: txid2,
      proposer: who,
      uri: uri.replaceAll("\0", ""),
      payloadHash: hexOf(p.payloadHash, 32, "payloadHash"),
      expiresEpoch: e <= Number.MAX_SAFE_INTEGER ? Number(e) : 2 ** 53,
      height,
      pos: t.pos,
      paidTo,
      ...feeField
    };
  }
  const a = app;
  return {
    kind: "attest",
    txid: txid2,
    proposalId: hexOf(a.proposalId, 32, "proposalId"),
    attester: who,
    score: u32Of(a.score, "score"),
    confidence: u32Of(a.confidence, "confidence"),
    height,
    pos: t.pos,
    paidTo,
    ...feeField
  };
}
function blockMembers(height, txs, sofar, rule = CAIRNX_EVENT_RULE) {
  checkRule(rule);
  if (!isIndex(height)) fail("height is not a safe integer >= 0");
  if (height < rule.activationHeight) return [];
  if (!Array.isArray(txs)) fail("txs is not a list");
  const ids = /* @__PURE__ */ new Set(), proposals = /* @__PURE__ */ new Set();
  const read = [];
  let last = -1;
  for (const item of txs) {
    if (!isIndex(item?.pos) || item.pos <= last) fail("positions are not safe integers >= 0 in strictly increasing order");
    last = item.pos;
    const id = hexOf(item.txid, 32, "txid");
    if (ids.has(id)) fail(`txid ${id} is repeated in the block`);
    ids.add(id);
    const kind = kindOf(item.tx?.app);
    if (kind === "none") continue;
    if (item.pos === 0) fail("position 0 is the coinbase, which carries no app payload");
    if (kind === "propose") {
      if (domainOf(item.tx.app) !== rule.domain || sofar.eventIds.has(id)) continue;
      proposals.add(id);
      read.push({ item, kind, id });
    } else read.push({ item, kind, id, proposal: hexOf(item.tx.app.proposalId, 32, "proposalId") });
  }
  return read.filter((r) => r.kind === "propose" || !sofar.eventIds.has(r.id) && (sofar.proposeIds.has(r.proposal) || proposals.has(r.proposal))).map((r) => ({ kind: r.kind, item: r.item }));
}
function blockEvents(height, txs, sofar, authors, rule = CAIRNX_EVENT_RULE, fees) {
  const members = blockMembers(height, txs, sofar, rule);
  if (!Array.isArray(authors) || authors.length !== members.length) fail(`the block has ${members.length} members, not ${authors?.length} authors`);
  if (fees !== void 0 && (!Array.isArray(fees) || fees.length !== members.length)) fail(`the block has ${members.length} members, not ${fees?.length} fees`);
  const events = members.map((m, i) => eventOfTx(m.item, height, authors[i], rule, fees?.[i]) ?? fail("a member mapped to no event"));
  return [...events.filter((e) => e.kind === "propose"), ...events.filter((e) => e.kind === "attest")];
}
var ReplayContextRefusal = class extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.name = "ReplayContextRefusal";
    this.code = code;
  }
};
var strictCode = /* @__PURE__ */ (function() {
  return this === void 0;
})();
function newReplayContext(opts = {}) {
  if (!strictCode) throw new ReplayContextRefusal("sloppy", "this build runs cairnx-core in sloppy mode, where a write to a frozen object is ignored");
  if (unreadFeeOf(opts) !== "undecided") throw new Error(`newReplayContext: unreadFee "by-rule" is resolve()'s option alone`);
  const fold = createFold({ pqHeight: opts.pqHeight });
  let height = -1;
  let broken = false;
  const live = () => {
    if (broken) throw new ReplayContextRefusal("broken", "the replay threw inside advance or stateAt; replay with resolve()");
  };
  return {
    get height() {
      return height;
    },
    advance(toHeight, events) {
      live();
      if (!isChainHeight(toHeight)) throw new ReplayContextRefusal("domain", `target height ${String(toHeight)} is not a safe integer`);
      const batch = [...events].map((e) => ({ ...e }));
      for (const e of batch) {
        if (!isChainHeight(e.height)) throw new ReplayContextRefusal("domain", `event height ${String(e.height)} is not a safe integer`);
        if (!isIndex(e.pos)) throw new ReplayContextRefusal("domain", `event position ${String(e.pos)} is not a safe integer >= 0`);
        if (typeof eventId(e) !== "string") throw new ReplayContextRefusal("domain", `an event id of type ${typeof eventId(e)}`);
      }
      if (toHeight < height) throw new ReplayContextRefusal("order", `target ${toHeight} is below the context's height ${height}`);
      for (const e of batch) {
        if (e.height <= height || e.height > toHeight) throw new ReplayContextRefusal("order", `event height ${e.height} is outside (${height}, ${toHeight}]`);
      }
      batch.sort(applyOrder);
      fold.checkFees(batch);
      try {
        for (const e of batch) fold.apply(e);
      } catch (err) {
        broken = true;
        throw err;
      }
      height = toHeight;
    },
    stateAt(tipHeight) {
      live();
      if (tipHeight !== height) throw new ReplayContextRefusal("tip", `an answer at ${String(tipHeight)} from a context at ${height}`);
      try {
        return detach(fold.finish(tipHeight));
      } catch (err) {
        broken = true;
        throw err;
      }
    }
  };
}
var freezeDeep = (v) => {
  if (v === null || typeof v !== "object" || Object.isFrozen(v)) return;
  Object.freeze(v);
  for (const x of Object.values(v)) freezeDeep(x);
};
var copyRecord = (r) => {
  const out = {};
  for (const [k, v] of Object.entries(r)) {
    if (Array.isArray(v)) {
      for (const x of v) freezeDeep(x);
      out[k] = [...v];
    } else {
      freezeDeep(v);
      out[k] = v;
    }
  }
  return out;
};
function detach(st) {
  const offers = {};
  for (const [id, o] of Object.entries(st.offers)) {
    if (o.status === "open") offers[id] = copyRecord(o);
    else {
      freezeDeep(o);
      offers[id] = o;
    }
  }
  const bids = {};
  for (const [id, b] of Object.entries(st.bids)) bids[id] = copyRecord(b);
  for (const n of Object.values(st.names)) freezeDeep(n.profile);
  const events = st.events.slice();
  for (const e of events) freezeDeep(e);
  return { ...st, offers, bids, events };
}
var CLAIM_ATTACKER_Q = 0.2;
var CLAIM_MIN_DEPTH = 3;
var COMMIT_REVEAL_MIN_DEPTH = 3;
function requiredClaimDepth(valueSats, height) {
  const r = CLAIM_ATTACKER_Q / (1 - CLAIM_ATTACKER_Q);
  const V = Number(valueSats);
  const R = blockReward(height) || INITIAL_REWARD;
  const max = claimWindowAt(height) - 5;
  for (let D = CLAIM_MIN_DEPTH; D <= max; D++) {
    if (Math.pow(r, D) * V <= D * R) return { depth: D, reversalPct: Math.pow(r, D) * 100, capped: false };
  }
  return { depth: max, reversalPct: Math.pow(r, max) * 100, capped: true };
}
var lastLegacyClaimEnd = V28_HEIGHT - 1 + claimWindowAt(V28_HEIGHT - 1);
var LEGACY_HOLD_SUNSET_HEIGHT = lastLegacyClaimEnd + claimGraceOf(lastLegacyClaimEnd);
function countOtherHoldsAtGrant(candidates, target, me, closed = /* @__PURE__ */ new Set()) {
  if (!(Number.isSafeInteger(target.height) && target.height >= LEGACY_HOLD_SUNSET_HEIGHT))
    return { ok: false, reason: `this reservation was granted at ${target.height}, before block ${LEGACY_HOLD_SUNSET_HEIGHT}, while claims made before V28 could still count against the cap; it cannot be checked here` };
  const meL = String(me).toLowerCase(), tid = String(target.id).toLowerCase(), toffer = String(target.offer).toLowerCase();
  const offers = /* @__PURE__ */ new Set();
  for (const c of candidates) {
    const cid = String(c.id).toLowerCase();
    if (cid === tid || closed.has(cid) || String(c.proposer).toLowerCase() !== meL) continue;
    if (!(c.height < target.height || c.height === target.height && c.pos < target.pos)) continue;
    if (!(fclaimHoldEnd(Number(c.expiresEpoch)) >= target.height)) continue;
    const rec = parseRecord(String(c.uri), String(c.payloadHash));
    if (!rec || rec.t !== "fclaim") continue;
    const offer2 = String(rec.offer).toLowerCase();
    if (offer2 !== toffer) offers.add(offer2);
  }
  return { ok: true, count: offers.size };
}
function previewFill(offer2, payRaw) {
  const pay = BigInt(payRaw);
  const zero = { deliverable: false, got: 0n, pay: 0n, fee: 0n, rebate: 0n };
  if (offer2.status !== "open") return { ...zero, reason: "not-open" };
  if (isTokenWant(offer2.want)) return { ...zero, reason: "not-csd-priced" };
  const want = BigInt(offer2.want.value);
  const feeBps = offer2.feeBps;
  if (offer2.min !== void 0 && !isNameGive(offer2.give)) {
    const paidSoFar = BigInt(offer2.paid ?? "0");
    const remaining = want - paidSoFar;
    const minV = BigInt(offer2.min);
    const effMin = remaining < minV ? remaining : minV;
    if (pay < effMin) return { ...zero, reason: "below-min" };
    const x = pay < remaining ? pay : remaining;
    const fee2 = feeBps ? tradeFee(x, feeBps) : 0n;
    const giveTotal = BigInt(offer2.give.amount);
    const newPaid = paidSoFar + x;
    const deliveredSoFar = BigInt(offer2.delivered ?? "0");
    const out = giveTotal * newPaid / want - deliveredSoFar;
    if (out === 0n) return { deliverable: false, reason: "zero-delivery", got: 0n, pay: x, fee: fee2, rebate: 0n };
    return { deliverable: true, reason: "ok", got: out, pay: x, fee: fee2, rebate: 0n };
  }
  if (pay < want) return { deliverable: false, reason: "below-min", got: 0n, pay, fee: 0n, rebate: 0n };
  const fee = feeBps ? tradeFee(want, feeBps) : 0n;
  const restingLiquidity = offer2.taker !== void 0 && offer2.bid !== void 0 || offer2.height >= V17_HEIGHT && offer2.taker === void 0;
  const rebate = offer2.height >= V16_HEIGHT && restingLiquidity ? makerRebate(want) : 0n;
  const got = isNameGive(offer2.give) ? 1n : BigInt(offer2.give.amount);
  return { deliverable: true, reason: "ok", got, pay: want, fee, rebate };
}
function requiredFillOutputs(offer2, payRaw) {
  if (isTokenWant(offer2.want)) return [];
  const p = previewFill(offer2, payRaw);
  if (!p.deliverable) return null;
  const need = /* @__PURE__ */ new Map();
  const add = (a, v) => {
    if (v > 0n) {
      const k = a.toLowerCase();
      need.set(k, (need.get(k) ?? 0n) + v);
    }
  };
  add(offer2.want.payto, p.pay);
  add(TREASURY_ADDR, p.fee);
  add(offer2.seller, p.rebate);
  return [...need].map(([to, value]) => ({ to, value }));
}
function fillOutputPlan(offer2, payRaw) {
  const preview = previewFill(offer2, payRaw);
  if (isTokenWant(offer2.want)) {
    if (offer2.status !== "open") return { kind: "undeliverable", reason: "not-open", preview };
    return { kind: "token-settled", outputs: [], confidence: CONF_TOKEN_FILL, preview };
  }
  if (!preview.deliverable) return { kind: "undeliverable", reason: preview.reason === "not-open" || preview.reason === "below-min" ? preview.reason : "zero-delivery", preview };
  const outputs = requiredFillOutputs(offer2, payRaw);
  if (outputs === null) return { kind: "undeliverable", reason: "zero-delivery", preview };
  return { kind: "csd-outputs", outputs, preview };
}
var FEE_GATE_MARGIN_BLOCKS = 5;
var NAME_FEE_GATES = [V18_HEIGHT, V24_HEIGHT];
var buildFeeHeight = (tip) => {
  const t = Number(tip);
  if (!Number.isSafeInteger(t) || t < 0) throw new RangeError(`buildFeeHeight: tip must be a non-negative safe integer, got ${String(tip)}`);
  for (const g of NAME_FEE_GATES) if (t < g && t >= g - FEE_GATE_MARGIN_BLOCKS) return g;
  return t;
};
function isOpenClaimLane(offer2, tip) {
  return tip >= V13_HEIGHT && offer2.taker === void 0 && !isTokenWant(offer2.want);
}
function hasLiveClaim(offer2, me, tip) {
  if (tip < V17_HEIGHT) return false;
  if (offer2.claimedBy === void 0 || offer2.claimUntilHeight === void 0) return false;
  if (offer2.claimedBy.toLowerCase() !== me.toLowerCase()) return false;
  const grace = claimGraceOf(offer2.claimUntilHeight, offer2.claimTxid);
  return tip < offer2.claimUntilHeight + grace;
}
function fillTargetId(offer2, tip) {
  if (tip >= V28_HEIGHT && offer2.claimTxid !== void 0 && offer2.claimUntilHeight !== void 0 && tip < offer2.claimUntilHeight) return offer2.claimTxid;
  return offer2.id;
}
function fillIsSafe(offer2, me, pay, tip) {
  const preview = previewFill(offer2, pay);
  if (offer2.status !== "open") return { safe: false, reason: `offer is ${offer2.status}`, preview };
  if (offer2.taker !== void 0 && offer2.taker.toLowerCase() !== me.toLowerCase())
    return { safe: false, reason: "taker-bound offer \u2014 not bound to you", preview };
  if (isOpenClaimLane(offer2, tip) && !hasLiveClaim(offer2, me, tip))
    return { safe: false, reason: "open CSD offer \u2014 claim it first and fill while your claim is live", preview };
  if (isTokenWant(offer2.want)) return { safe: true, reason: "token-priced \u2014 deliverability is the buyer's balance", preview };
  if (!preview.deliverable) {
    if (preview.reason === "below-min") return { safe: false, reason: "payment is below the offer minimum", preview };
    return { safe: false, reason: "this payment would deliver 0 tokens \u2014 refusing (the CSD would be lost)", preview };
  }
  return { safe: true, reason: "ok", preview };
}
function fillEndorsement(offer2, me, pay, tip, opts) {
  const preview = previewFill(offer2, pay);
  const refuse = (reason) => ({ verdict: "refused", reason, preview });
  if (offer2.status !== "open") return refuse(`offer is ${offer2.status}`);
  if (offer2.taker !== void 0 && offer2.taker.toLowerCase() !== me.toLowerCase())
    return refuse("taker-bound offer - not bound to you");
  if (isOpenClaimLane(offer2, tip) && !hasLiveClaim(offer2, me, tip))
    return refuse("open CSD offer - claim it first and fill while your claim is live");
  const expected = fillTargetId(offer2, tip);
  const holdRouted = expected.toLowerCase() !== offer2.id.toLowerCase();
  if (opts?.fillTargetId !== void 0) {
    if (String(opts.fillTargetId).toLowerCase() !== expected.toLowerCase()) return refuse(holdRouted ? "v2.8: a live fclaim hold routes this fill - the attest must target the fclaim txid, not the offer id (an offer-txid fill is chain-rejected after the payment moved)" : "the attested fill target does not match this offer's routing (attest the offer id)");
  } else if (holdRouted) {
    return refuse("v2.8: a live fclaim hold routes this fill - pass opts.fillTargetId (use fillTargetId(offer, tip)) so the endorsement can verify what your attest targets");
  }
  if (tip >= LEGACY_HOLD_SUNSET_HEIGHT && isOpenClaimLane(offer2, tip) && !holdRouted) return refuse(`from block ${LEGACY_HOLD_SUNSET_HEIGHT} an open CSD offer is filled only through a reservation: an attest on the offer id is chain-rejected after the payment moved (reserve the offer and attest the fclaim txid)`);
  if (isTokenWant(offer2.want))
    return { verdict: "not-endorsable", reason: "token-priced want - deliverability is the attester's token balance, which a pure record predicate cannot see; NOT an endorsement and NOT a refusal (verify your token balance + proven terms, then proceed)", preview };
  if (!preview.deliverable) {
    if (preview.reason === "below-min") return refuse("payment is below the offer minimum");
    return refuse("this payment would deliver 0 tokens - refusing (the CSD would be lost)");
  }
  return { verdict: "endorsed", reason: "ok", preview };
}
function finalizeWinnerCheck(nameState, me, commitHeight, tip) {
  const m = me.toLowerCase();
  if (!nameState) return { safe: false, reason: "no reservation on-chain (displaced, swept, or never accepted) \u2014 a finalize now would burn the fee" };
  if (nameState.owner?.toLowerCase() !== m) return { safe: false, reason: "an earlier committer won this name \u2014 you were outbid" };
  if (nameState.pending !== true) return { safe: false, reason: "already registered to you \u2014 no second finalize fee is needed" };
  if (Number(nameState.effectiveHeight) !== Number(commitHeight))
    return { safe: false, reason: "your reservation was displaced (effective height changed) \u2014 a finalize now would burn the fee" };
  if (tip !== void 0 && tip !== null) {
    if (!Number.isSafeInteger(tip) || tip < 0) return { safe: false, reason: `the chain tip given (${String(tip)}) is not a block height, so the finalize window cannot be checked` };
    const t = tip;
    const eff = Number(nameState.effectiveHeight);
    const freezeEnd = eff + REG_COMMIT_MAX_BLOCKS;
    const closeAt = eff + REG_COMMIT_MAX_BLOCKS + REG_FINALIZE_GRACE_BLOCKS - FINALIZE_TIP_MARGIN;
    if (t <= freezeEnd + FINALIZE_TIP_MARGIN)
      return { safe: false, reason: `too early \u2014 the displacement contest is not frozen yet (finalizable after block ${freezeEnd + FINALIZE_TIP_MARGIN}, chain tip ${t}); the resolver would reject the finalize after the fee moved, burning it` };
    if (t > closeAt)
      return { safe: false, reason: `this reservation's finalize window has closed (safe until block ${closeAt}, chain tip ${t}); a finalize now would mine past the deadline and burn the fee` };
  }
  return { safe: true, reason: "ok" };
}
var primaryRankBefore = (a, b) => a.effectiveHeight < b.effectiveHeight || a.effectiveHeight === b.effectiveHeight && a.claimId < b.claimId;
function pickPrimaryName(names, a) {
  const q = String(a).toLowerCase();
  let best = null;
  for (const n of names) {
    if (n.owner !== q || n.addr !== q) continue;
    if (n.expired === true || n.locked) continue;
    if (!best || primaryRankBefore(n, best)) best = n;
  }
  return best ? best.name : null;
}
function resolveNameIn(names, name) {
  if (!Object.hasOwn(names, name)) return null;
  const n = names[name];
  if (!n) return null;
  if (n.pending) return null;
  return { name, addr: n.addr ?? n.owner, via: n.addr ? "nset" : "owner", lapsed: n.expired === true, owner: n.owner };
}
function nameView(names, name) {
  if (typeof name !== "string" || !NAME_RE.test(name)) return null;
  const none = { owner: null, addr: null, profile: {}, paidThroughEpoch: null };
  if (RESERVED_NAMES.has(name)) return { name, state: "reserved", ...none };
  const n = Object.hasOwn(names, name) ? names[name] : void 0;
  if (!n) return { name, state: "free", ...none };
  const r = resolveNameIn(names, name);
  if (r === null) return { name, state: "pending", ...none, owner: n.owner };
  const paidThroughEpoch = n.paidThroughEpoch ?? null;
  if (r.lapsed) return { name, state: "lapsed", ...none, owner: n.owner, paidThroughEpoch };
  return { name, state: "held", owner: n.owner, addr: r.addr, profile: { ...n.profile }, paidThroughEpoch };
}
var CAIRNX_CORE_VERSION = "0.2.21";
var GATE_HEIGHTS = Object.freeze({
  ACTIVATION_HEIGHT,
  V11_HEIGHT,
  V12_HEIGHT,
  V13_HEIGHT,
  V14_HEIGHT,
  V15_HEIGHT,
  V16_HEIGHT,
  V17_HEIGHT,
  V18_HEIGHT,
  V19_HEIGHT,
  V20_HEIGHT,
  V21_HEIGHT,
  V22_HEIGHT,
  V23_HEIGHT,
  V24_HEIGHT,
  V25_HEIGHT,
  V26_HEIGHT,
  V27_HEIGHT,
  V28_HEIGHT,
  V29_HEIGHT
});
var FCLAIM_MAX_HOLD_SPAN = EPOCH_LEN * (FCLAIM_MAX_EPOCH_AHEAD + 1) - 1;
var GAP_NEEDED = FCLAIM_MAX_HOLD_SPAN + CLAIM_COOLDOWN_BLOCKS;
var SCAN_MARGIN = EPOCH_LEN;
var MAX_SCAN = GAP_NEEDED + SCAN_MARGIN;
function bindRecord(ev) {
  const rec = parseRecord(ev.uri, ev.payloadHash);
  if (!rec) return null;
  if (payloadHash(rec).toLowerCase() !== String(ev.payloadHash).toLowerCase()) return null;
  return rec;
}
function replayLiveHold(proven, offerId, fclaimTxid, me, evalHeight, opts = {}) {
  const events = proven.map(({ depth: _depth, ...e }) => e);
  const state = resolve(events, evalHeight, opts);
  const offer2 = state.offers[offerId.toLowerCase()] ?? state.offers[offerId];
  const granted = state.fclaims[fclaimTxid.toLowerCase()] !== void 0 || state.fclaims[fclaimTxid] !== void 0;
  const routed = !!offer2 && offer2.claimTxid !== void 0 && offer2.claimTxid.toLowerCase() === fclaimTxid.toLowerCase();
  const heldByMe = !!offer2 && offer2.status === "open" && hasLiveClaim(offer2, me, evalHeight);
  return { state, offer: offer2, granted, routed, heldByMe };
}
async function verifyFillSpv(offerId, fclaimTxid, me, io, opts) {
  const no = (reason) => ({ safe: false, reason });
  let pqHeight;
  try {
    pqHeight = pqHeightOf(opts);
  } catch {
    return no("invalid pqHeight: a height above 0, or null while H is unnamed");
  }
  let unreadFee;
  try {
    unreadFee = unreadFeeOf(opts);
  } catch {
    return no('invalid unreadFee: "undecided" or "by-rule"');
  }
  let tip;
  try {
    tip = Number(await io.tip());
  } catch {
    return no("could not read a PoW-verified tip");
  }
  if (!Number.isFinite(tip)) return no("no PoW-verified tip");
  const depthOf = (ev) => Math.min(Number(ev.depth), tip - Number(ev.height) + 1);
  let hintIds;
  try {
    hintIds = await io.offerEventIds(offerId, fclaimTxid);
  } catch {
    return no("could not enumerate the offer's events");
  }
  const want = /* @__PURE__ */ new Set([offerId.toLowerCase(), fclaimTxid.toLowerCase(), ...(hintIds ?? []).map((x) => String(x).toLowerCase())]);
  const unproven = (wid) => wid === offerId.toLowerCase() ? no("offer not merkle-proven (no PoW-verified offer Propose)") : wid === fclaimTxid.toLowerCase() ? no("fclaim not merkle-proven (no PoW-verified fclaim Propose)") : no(`an event on this offer could not be merkle-proven (${wid}) - refusing, the replay would miss it`);
  const proven = [];
  for (const wid of want) {
    let ev;
    try {
      ev = await io.provenEvent(wid);
    } catch {
      return unproven(wid);
    }
    if (!ev || (ev.kind === "propose" ? ev.id : ev.txid).toLowerCase() !== wid) return unproven(wid);
    proven.push(ev);
  }
  const isProp = (e) => e.kind === "propose";
  const offerEv = proven.find((e) => isProp(e) && e.id.toLowerCase() === offerId.toLowerCase());
  const fclaimEv = proven.find((e) => isProp(e) && e.id.toLowerCase() === fclaimTxid.toLowerCase());
  if (!offerEv) return no("offer not merkle-proven (no PoW-verified offer Propose)");
  if (!fclaimEv) return no("fclaim not merkle-proven (no PoW-verified fclaim Propose)");
  if (fclaimEv.height < V28_HEIGHT) return no("fclaim mined below the V28 gate (no fclaim lane there)");
  const offerRec = bindRecord(offerEv);
  const fclaimRec = bindRecord(fclaimEv);
  if (!offerRec || offerRec.t !== "offer") return no("offer record does not bind to its on-chain commitment");
  if (!fclaimRec || fclaimRec.t !== "fclaim") return no("fclaim record does not bind to its on-chain commitment");
  if (fclaimRec.offer.toLowerCase() !== offerId.toLowerCase()) return no("fclaim does not reference this offer");
  if (isTokenWant(offerRec.want)) return no("the fclaim lane is CSD-priced offers only");
  const wantValue = BigInt(offerRec.want.value);
  const E = Number(fclaimEv.expiresEpoch);
  const need = requiredClaimDepth(wantValue, offerEv.height).depth;
  if (!(depthOf(offerEv) >= need)) return no(`offer not buried deep enough yet (${depthOf(offerEv)} < ${need}) - wait`);
  if (!(depthOf(fclaimEv) >= need)) return no(`fclaim not buried deep enough yet (${depthOf(fclaimEv)} < ${need}) - wait`);
  const laneIds = /* @__PURE__ */ new Set([offerId.toLowerCase()]);
  for (const e of proven) {
    if (!isProp(e)) continue;
    const r2 = e.id.toLowerCase() === fclaimTxid.toLowerCase() ? fclaimRec : bindRecord(e);
    if (r2 && r2.t === "fclaim" && r2.offer.toLowerCase() === offerId.toLowerCase()) laneIds.add(e.id.toLowerCase());
  }
  for (const e of proven) {
    if (e.kind === "attest" && e.score === SCORE_FILL && laneIds.has(e.proposalId.toLowerCase()) && e.attester.toLowerCase() === me.toLowerCase() && !(depthOf(e) >= need))
      return no(`an earlier fill-basis event is not buried deep enough yet (${depthOf(e)} < ${need}) - wait`);
  }
  let r;
  try {
    r = replayLiveHold(proven, offerId, fclaimTxid, me, tip, { pqHeight, unreadFee });
  } catch (e) {
    if (e instanceof FeeUnknownError) return no(`the fee of a proven event is unknown (${e.reason}), so the hold is not decided - refusing`);
    throw e;
  }
  if (!r.offer) return no("the offer does not resolve from the proven events (unknown/rejected offer)");
  if (!Number.isInteger(opts.myLiveHoldsAtGrant) || opts.myLiveHoldsAtGrant < 0)
    return no("the caller must assert myLiveHoldsAtGrant (the buyer's concurrent other-offer live-hold count) for the cap check");
  if (opts.myLiveHoldsAtGrant >= MAX_ACTIVE_CLAIMS) return no("you held the max active claims when this fclaim was granted - the resolver denied it on the cap, refusing (the payment would burn)");
  if (!(r.routed && r.granted)) return no("this fclaim is not the live granted hold (denied or superseded) - refusing, the payment would burn");
  if (!r.heldByMe) return no("no live claim by you on an open offer (cancelled, lapsed, or not your hold) - refusing");
  let pay;
  try {
    pay = opts.pay !== void 0 ? BigInt(opts.pay) : wantValue;
  } catch {
    return no("invalid pay amount");
  }
  const dp = previewFill({ ...r.offer, status: "open" }, pay);
  if (!dp.deliverable || dp.got < 1n) return no("this fill would deliver 0 units - refusing (the CSD would be lost)");
  if (opts.sums !== void 0) {
    const req = requiredFillOutputs({ ...r.offer, status: "open" }, pay);
    if (req === null) return no("the proven offer state cannot size this payment - refusing");
    const proven2 = new Map(req.map((o) => [o.to, o.value]));
    const planned = /* @__PURE__ */ new Map();
    try {
      for (const [a, v] of Object.entries(opts.sums)) {
        const k = String(a).toLowerCase();
        planned.set(k, (planned.get(k) ?? 0n) + BigInt(v));
      }
    } catch {
      return no("invalid sums (amounts must be base-unit integers)");
    }
    const sumsKeys = /* @__PURE__ */ new Set([...proven2.keys(), ...planned.keys()]);
    for (const k of sumsKeys) if ((proven2.get(k) ?? 0n) !== (planned.get(k) ?? 0n)) return no(`payment does not match the proven fill progress (${k}: planned ${(planned.get(k) ?? 0n).toString()}, proven state requires ${(proven2.get(k) ?? 0n).toString()}) - refusing (an overpay past the real remainder is unrecoverable)`);
  }
  const holdEnd = fclaimHoldEnd(E);
  if (holdEnd < tip + FILL_TIP_MARGIN) return no(`too close to the hold deadline (holdEnd ${holdEnd}, tip ${tip}) - would strand`);
  return { safe: true, reason: "ok" };
}
var unsafeMintProvenOfferTerms = (t) => t;
var feeBpsAt = (height) => height >= V11_HEIGHT ? height >= V16_HEIGHT ? FEE_BPS_V16 : FEE_BPS : 0;
function provenOfferTerms(offerRec, provenHeight) {
  const w = offerRec.want;
  const g = offerRec.give;
  return {
    height: Number(provenHeight),
    feeBps: feeBpsAt(Number(provenHeight)),
    value: w.value !== void 0 ? String(w.value) : void 0,
    taker: offerRec.taker !== void 0 ? String(offerRec.taker).toLowerCase() : void 0,
    bid: offerRec.bid !== void 0 ? String(offerRec.bid).toLowerCase() : void 0,
    min: offerRec.min !== void 0 ? String(offerRec.min) : void 0,
    giveTicker: g.ticker !== void 0 ? String(g.ticker) : void 0,
    giveAmount: g.amount !== void 0 ? String(g.amount) : void 0,
    giveName: g.name !== void 0 ? String(g.name) : void 0,
    wantType: isTokenWant(offerRec.want) ? "token" : "csd",
    wantTicker: isTokenWant(offerRec.want) ? String(w.ticker) : void 0,
    wantAmount: isTokenWant(offerRec.want) ? String(w.amount) : void 0
  };
}
function bindOfferTerms(servedOffer, t, opts) {
  const o = servedOffer;
  const s = (v) => v === void 0 || v === null ? "" : String(v).toLowerCase();
  if (Number(o?.height) !== t.height) return true;
  if (Number(o?.feeBps) !== t.feeBps) return true;
  if (t.value !== void 0 && String(o?.want?.value) !== t.value) return true;
  if (s(o?.taker) !== s(t.taker)) return true;
  if (s(o?.bid) !== s(t.bid)) return true;
  const om = o?.min;
  if ((om !== void 0 && om !== null) !== (t.min !== void 0)) return true;
  if (t.min !== void 0 && String(om) !== t.min) return true;
  if (opts?.wantType !== false) {
    if (t.wantType === void 0) return true;
    if (t.wantType === "token" ? String(o?.want?.ticker) !== t.wantTicker || String(o?.want?.amount) !== t.wantAmount : typeof o?.want?.ticker === "string") return true;
  }
  if (opts?.give !== false) {
    const g = o?.give;
    if ((g?.ticker !== void 0 && g?.ticker !== null) !== (t.giveTicker !== void 0) || t.giveTicker !== void 0 && String(g?.ticker) !== t.giveTicker) return true;
    if ((g?.amount !== void 0 && g?.amount !== null) !== (t.giveAmount !== void 0) || t.giveAmount !== void 0 && String(g?.amount) !== t.giveAmount) return true;
    if ((g?.name !== void 0 && g?.name !== null) !== (t.giveName !== void 0) || t.giveName !== void 0 && String(g?.name) !== t.giveName) return true;
  }
  return false;
}
function bindProvenOffer(offerEv) {
  const rec = bindRecord(offerEv);
  if (!rec || rec.t !== "offer") return null;
  const seller = String(offerEv.proposer).toLowerCase();
  const w = rec.want;
  const payto = w.payto && ADDR_RE.test(String(w.payto).toLowerCase()) ? String(w.payto).toLowerCase() : seller;
  return { payto, seller, terms: provenOfferTerms(rec, offerEv.height) };
}
var EVENTS_HASH_START = "0x" + "00".repeat(32);
var FINAL_DEPTH = 12;
var fail2 = (what) => {
  throw new Error(`events hash: ${what}`);
};
var hex = (b) => "0x" + bytesToHex(b);
function bytesOf(v, re, what) {
  return typeof v === "string" && re.test(v) ? hexToBytes(v.slice(2)) : fail2(`${what} is not 0x and lowercase hex of its length`);
}
function stateHash(state) {
  return hex(sha2562(utf8ToBytes(canonicalState(state))));
}
function rowOf(e, height) {
  const kind = e?.kind;
  if (kind !== "propose" && kind !== "attest") return fail2("an event's kind is neither propose nor attest");
  if (e.height !== height) fail2(`an event at height ${String(e.height)} is in the block at ${height}`);
  if (!Number.isInteger(e.pos) || e.pos < 0 || e.pos > 4294967295) fail2("an event's position is not an integer in [0, 2^32 - 1]");
  const p = e, a = e;
  const id = bytesOf(kind === "propose" ? p.id : a.txid, HASH_RE, "an event's transaction id");
  const author = bytesOf(kind === "propose" ? p.proposer : a.attester, ADDR_RE, "an event's author");
  const row = new Uint8Array(56);
  new DataView(row.buffer).setUint32(0, e.pos);
  row.set(id, 4);
  row.set(author, 36);
  return { pos: e.pos, row };
}
function eventsHashStep(prev, height, events) {
  const e = bytesOf(prev, HASH_RE, "the previous value");
  if (!Number.isSafeInteger(height) || height < 0) fail2("height is not an integer in [0, 2^53 - 1]");
  if (!Array.isArray(events)) fail2("events is not a list");
  if (events.length === 0) return prev;
  const rows = events.map((x) => rowOf(x, height)).sort((x, y) => x.pos - y.pos);
  for (let i = 1; i < rows.length; i++) if (rows[i].pos === rows[i - 1].pos) fail2(`position ${rows[i].pos} is repeated in the block`);
  const head = new Uint8Array(8);
  new DataView(head.buffer).setBigUint64(0, BigInt(height));
  const b = sha2562(concatBytes(head, ...rows.map((r) => r.row)));
  return hex(sha2562(concatBytes(e, b)));
}
function eventsHash(events) {
  if (!Array.isArray(events)) fail2("events is not a list");
  let value = EVENTS_HASH_START, last = -1;
  for (let i = 0; i < events.length; ) {
    const height = events[i]?.height;
    let j = i + 1;
    while (j < events.length && events[j]?.height === height) j++;
    value = eventsHashStep(value, height, events.slice(i, j));
    if (height < last) fail2(`height ${height} follows height ${last}`);
    last = height;
    i = j;
  }
  return value;
}
var lc = (v) => String(v).toLowerCase();
function myProvenFillClosedOffer(fill, fclaim2, offerEv, me, grantHeight, opts = {}) {
  const pq = pqHeightOf(opts);
  if (!(grantHeight >= V29_HEIGHT)) return false;
  if (!fill || fill.kind !== "attest" || fill.score !== SCORE_FILL) return false;
  if (lc(fill.attester) !== lc(me) || lc(fill.proposalId) !== lc(fclaim2.id)) return false;
  if (!(fill.height > fclaim2.height && fill.height < grantHeight)) return false;
  if (!offerEv || offerEv.kind !== "propose" || lc(offerEv.id) !== lc(fclaim2.offer)) return false;
  if (feeVerdict(fill.fee, "attest", fill.height, pq) !== null || feeVerdict(offerEv.fee, "propose", offerEv.height, pq) !== null) return false;
  const bound = bindProvenOffer(offerEv);
  const value = bound?.terms.value;
  if (!bound || value === void 0) return false;
  const t = bound.terms;
  const state = {
    id: lc(offerEv.id),
    seller: bound.seller,
    give: t.giveName !== void 0 ? { name: t.giveName } : { ticker: String(t.giveTicker ?? ""), amount: String(t.giveAmount ?? "") },
    want: { value, payto: bound.payto },
    status: "open",
    expiresEpoch: offerEv.expiresEpoch,
    height: t.height,
    feeBps: t.feeBps,
    taker: t.taker,
    bid: t.bid,
    min: t.min,
    paid: "0",
    delivered: "0"
  };
  let need;
  try {
    need = requiredFillOutputs(state, BigInt(value));
  } catch {
    return false;
  }
  if (!need) return false;
  return need.every((leg) => ptAmt(fill.paidTo?.[lc(leg.to)]) >= leg.value);
}
function provenOfferRefusal(rec, tx, opts = {}) {
  if (tx.domain !== DOMAIN) return `not a ${DOMAIN} Propose (domain ${JSON.stringify(String(tx.domain))})`;
  if (beforeActivation(tx.height)) return `anchored before CairnX activation (block ${ACTIVATION_HEIGHT})`;
  const fee = feeVerdict(tx.fee, "propose", tx.height, pqHeightOf(opts));
  if (fee === "below") return `its transaction paid under the convention's minimum fee (${CONVENTION_MIN_FEE_PROPOSE} base units)`;
  if (fee === "absent") return "its fee is not proven, and from H an offer is admitted only on its proven fee";
  if (fee === "malformed") return "its fee is not a decimal u64";
  const ee = typeof tx.expiresEpoch === "bigint" ? Number(tx.expiresEpoch) : tx.expiresEpoch;
  return offerEnvelopeRefusal(rec, String(tx.seller).toLowerCase(), tx.height, ee)?.note ?? null;
}
export {
  ACTIVATION_HEIGHT,
  ADDR_RE,
  AMOUNT_RE,
  BID_KEYS,
  CAIRNX_CORE_VERSION,
  CAIRNX_EVENT_RULE,
  CAP_CODES,
  CLAIM_ATTACKER_Q,
  CLAIM_COOLDOWN_BLOCKS,
  CLAIM_FILL_GRACE_BLOCKS,
  CLAIM_MIN_DEPTH,
  CLAIM_WINDOW_BLOCKS,
  CLAIM_WINDOW_BLOCKS_V20,
  COINBASE_MATURITY,
  COMMIT_MAX_BLOCKS,
  COMMIT_REVEAL_MIN_DEPTH,
  CONF_TOKEN_FILL,
  CONVENTION_MIN_FEE_ATTEST,
  CONVENTION_MIN_FEE_PROPOSE,
  CsdClient,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_MIN_FEE_TX,
  DEPLOY_FEE,
  DEPLOY_KEYS,
  DOMAIN,
  EPOCH_LEN,
  EVENTS_HASH_START,
  FCLAIM_KEYS,
  FCLAIM_MAX_EPOCH_AHEAD,
  FCLAIM_MAX_HOLD_SPAN,
  FCLAIM_WINDOW_MIN,
  FEE_BPS,
  FEE_BPS_V16,
  FEE_GATE_MARGIN_BLOCKS,
  FILL_TIP_MARGIN,
  FINALIZE_TIP_MARGIN,
  FINAL_DEPTH,
  FeeUnknownError,
  GAP_NEEDED,
  GATE_HEIGHTS,
  HALVING_INTERVAL,
  HASH_RE,
  HEADER_BYTES,
  INITIAL_REWARD,
  KEY_RECORDS_FROM,
  KEY_RECORD_DOMAIN,
  KEY_RECORD_URI,
  LEAST_CHANGE,
  LEGACY_HOLD_SUNSET_HEIGHT,
  LWMA_WINDOW,
  LightClient,
  MAX_ACTIVE_CLAIMS,
  MAX_AMOUNT,
  MAX_DOMAIN_BYTES,
  MAX_OFFER_EPOCHS,
  MAX_PENDING_REG,
  MAX_RECORD_BYTES,
  MAX_SCAN,
  MAX_TOKEN_DECIMALS,
  MAX_TX_INPUTS,
  MAX_URI_BYTES,
  MINT_KEYS,
  MIN_FEE_ATTEST,
  MIN_FEE_PROPOSE,
  MIN_OUTPUT_VALUE,
  NAME_FEE_LEN3_V24,
  NAME_FEE_LEN4_V24,
  NAME_FEE_LONG_V24,
  NAME_FEE_MID_V24,
  NAME_FEE_SHORT_V18,
  NAME_FEE_V18,
  NAME_GRACE_EPOCHS,
  NAME_KEYS,
  NAME_PREMIUM_DECAY_EPOCHS,
  NAME_PREMIUM_START,
  NAME_RE,
  NAME_TERM_EPOCHS,
  NFINALIZE_KEYS,
  NPROFILE_KEYS,
  OFFER_KEYS,
  PKEY,
  PQ_HEIGHT,
  PROFILE_MAX_KEYS,
  PROFILE_MAX_VALUE_BYTES,
  REASON_CODES,
  REASON_CODE_OUTCOME,
  REBATE_BPS,
  REBATE_FLAT,
  REG_COMMIT_MAX_BLOCKS,
  REG_FINALIZE_GRACE_BLOCKS,
  RESERVED_NAMES,
  RecordError,
  ReplayContextRefusal,
  SALT_RE,
  SCAN_MARGIN,
  SCORE_CANCEL,
  SCORE_CLAIM,
  SCORE_FILL,
  TICKER_RE,
  TRANSFER_KEYS,
  TREASURY_ADDR,
  V11_HEIGHT,
  V12_HEIGHT,
  V13_HEIGHT,
  V14_HEIGHT,
  V15_HEIGHT,
  V16_HEIGHT,
  V17_HEIGHT,
  V18_HEIGHT,
  V19_HEIGHT,
  V20_HEIGHT,
  V21_HEIGHT,
  V22_HEIGHT,
  V23_HEIGHT,
  V24_HEIGHT,
  V25_HEIGHT,
  V26_HEIGHT,
  V27_HEIGHT,
  V28_HEIGHT,
  V29_HEIGHT,
  ZERO_ADDR,
  addrFromPub,
  addrFromScriptPubkey,
  applyOrder,
  beforeActivation,
  bid,
  bindBlockBody,
  bindOfferTerms,
  bindProvenOffer,
  blockEvents,
  blockMembers,
  blockReward,
  buildFeeHeight,
  buildRecord,
  burnedPayment,
  canonicalJson,
  canonicalState,
  claimGraceOf,
  claimWindowAt,
  claimWindowOf,
  countOtherHoldsAtGrant,
  deploy,
  deserializeHeader,
  epochOf,
  eventId,
  eventOfTx,
  eventsHash,
  eventsHashStep,
  expiredClaimFee,
  explainRecord,
  fclaim,
  fclaimEpochFor,
  fclaimHoldEnd,
  feeBpsAt,
  feeCap,
  feeFromSources,
  feeOfTx,
  feeVerdict,
  feesThatDecide,
  fillEndorsement,
  fillIsSafe,
  fillOutputPlan,
  fillTargetId,
  finalizeWinnerCheck,
  hasLiveClaim,
  isChainHeight,
  isFee,
  isIndex,
  isName,
  isNameGive,
  isNewSigArea,
  isOpenClaimLane,
  isTokenWant,
  isWellFormedUtf16,
  keyCommitment,
  keyRecordCommitment,
  keyRecordExpiry,
  keyRecordTiming,
  makerRebate,
  merkleRoot,
  mint,
  myProvenFillClosedOffer,
  nameClaim,
  nameCommit,
  nameCommitRecord,
  nameFinalize,
  nameProfile,
  nameRegFee,
  nameRenew,
  nameSet,
  nameView,
  nameXfer,
  newReplayContext,
  offer,
  offerCancelAll,
  offerExpiryHeightOf,
  offerFillTooLate,
  paidToFromOutputs,
  parseAmount,
  parseJsonExact,
  parseRecord,
  payloadHash,
  pickPrimaryName,
  previewFill,
  primaryRankBefore,
  provenOfferRefusal,
  provenOfferTerms,
  ptAmt,
  readDecidingFees,
  recordAuthor,
  recoverSigner,
  replayLiveHold,
  requiredClaimDepth,
  requiredFillOutputs,
  resolve,
  resolveNameIn,
  rpcTxToTx,
  rulesFeeFloor,
  selectInputs,
  serializeHeader,
  settleChange,
  sighash,
  soleOutputFloor,
  stateHash,
  strip0x,
  strippedTx,
  tokenMeta,
  tradeFee,
  transfer,
  txToNodeJson,
  txid,
  unsafeMintProvenOfferTerms,
  verifyDigest,
  verifyFillSpv,
  verifyLinkedRecords,
  verifyMerkleProof
};
