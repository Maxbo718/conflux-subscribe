/* 喜马拉雅听书 · Conflux 扩展 v1.0.0
 * 移植自 iOS 阅读书源「喜马拉雅听书 v2.8」（2026-12-29 定版，协议层已实网核验）：
 *  - 匿名：搜索 / 20 栏目（10 分类 + 10 热播榜）/ 专辑详情 / 全集目录 / 免费集直链
 *  - 登录（包设置粘贴 Cookie，可选）：付费集依次尝试「已购 → 听时」两条官方通道
 *  - 目录接口（mobile/v1/album/track/v2）有每 IP 突发配额：每页重试 3 次，
 *    首页失败抛可读错误，中途失败保留前缀不跳页（v2.8 实证行为）
 * 注意：Conflux 播放器此前只播含视频轨的媒体（2026-11-25 真机实测，全豆要音乐源），
 *       本包按纯音频直链交付；能否播放以真机实测为准。
 */
var VERSION = "1.4.2";
var XM_UA = "ting_9.5.1(M2102J2SC,Android31)";
var XM_REFERER = "https://www.ximalaya.com/";
var XM_DEV_DEFAULT = "9a1f5c7e-3c2b-4f8a-9d61-2f7e6b1c4a90";
var XM_IMG = "https://imagev2.xmcdn.com/";
var XM_PER = 200;        /* 目录每页条数（接口上限 200，v2.7 实证） */
var XM_MAX_PAGES = 80;   /* 目录页数上限（80×200=16000 集，v2.8 同款） */

/* 栏目清单：v2.8 实证只有这 10 个 categoryId 有数据；sort=3 播放量榜 / sort=0 综合 */
var XM_CATS = [
  { id: "3", name: "有声书" },
  { id: "12", name: "相声评书" },
  { id: "6", name: "儿童" },
  { id: "9", name: "历史" },
  { id: "13", name: "个人成长" },
  { id: "8", name: "商业财经" },
  { id: "15", name: "广播剧" },
  { id: "2", name: "音乐" },
  { id: "4", name: "娱乐" },
  { id: "5", name: "外语" }
];

/* ---------- 基础工具 ---------- */
function xmFail(code, message, retryable) {
  var payload = { code: code, message: message, retryable: !!retryable };
  if (typeof ExtensionError === "function") { throw new ExtensionError(payload); }
  var e = new Error(message); e.code = code; e.retryable = !!retryable; throw e;
}
function xmStr(v) { return v == null ? "" : String(v).trim(); }
function xmNum(v) { var n = Number(v); return isFinite(n) ? n : 0; }
function xmPage(p) {
  if (p == null) return 1;
  var n = typeof p === "number" ? p : p.page;
  var v = xmNum(n);
  if (!(v >= 1 && v <= 100000)) return 1;
  return Math.floor(v);
}
function xmCover(p) {
  if (!p) return "";
  p = String(p);
  if (p.indexOf("http") === 0) {
    if (p.indexOf("http://") === 0) return "https://" + p.substring(7);
    return p;
  }
  if (p.indexOf("//") === 0) return "https:" + p;
  if (p.indexOf("storages/") === 0) return XM_IMG + p;
  return XM_IMG + p.replace(/^\/+/, "");
}
function xmPlayCount(n) {
  n = xmNum(n);
  if (n >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, "") + "亿";
  if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, "") + "万";
  return n > 0 ? String(Math.floor(n)) : "";
}
function xmDurationText(sec) {
  var s = Math.floor(xmNum(sec));
  if (!s) return "";
  var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  if (h > 0) return h + "时" + (m > 0 ? m + "分" : "");
  return m > 0 ? m + "分" : s + "秒";
}
function xmStrip(html) {
  var s = xmStr(html);
  if (!s) return "";
  return s.replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* ---------- 纯 JS 加密（AES-CBC/ECB / MD5 / RSA-BigInt） ----------
 * 整段取自瓜子包 GxCrypto（源自 ZenmoFeiShi/Forward，同款已在真机长期运行）。
 * 喜马拉雅需要：MD5（identity/signParams）、AES-128-ECB（听时请求体/响应）。
 * 网络替换为 ctx.http；不依赖宿主原生加密。
 */
var XMCrypto = (function () {
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

  function utf8Encode(str) {
    const s = String(str == null ? "" : str);
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        const d = s.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) {
          c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
          i++;
        }
      }
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }

  function utf8Decode(bytes) {
    let out = "";
    let i = 0;
    while (i < bytes.length) {
      const a = bytes[i++];
      let c;
      if (a < 0x80) c = a;
      else if (a >= 0xf0) c = ((a & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
      else if (a >= 0xe0) c = ((a & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
      else if (a >= 0xc0) c = ((a & 31) << 6) | (bytes[i++] & 63);
      else c = 0xfffd;
      if (c > 0xffff) {
        c -= 0x10000;
        out += String.fromCharCode(0xd800 + (c >> 10), 0xdc00 + (c & 1023));
      } else {
        out += String.fromCharCode(c);
      }
    }
    return out;
  }

  function hexToBytes(hex) {
    const h = String(hex || "").replace(/[^0-9a-f]/gi, "");
    const out = new Array(h.length >> 1);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
    return out;
  }

  function bytesToHex(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i++) out += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
    return out;
  }

  function base64ToBytes(text) {
    const s = String(text || "").replace(/[^A-Za-z0-9+/]/g, "");
    const out = [];
    let buf = 0;
    let bits = 0;
    for (let i = 0; i < s.length; i++) {
      buf = (buf << 6) | B64.indexOf(s.charAt(i));
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out.push((buf >> bits) & 255);
      }
    }
    return out;
  }

  function bytesToBase64(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i += 3) {
      const a = bytes[i];
      const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
      const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
      const n = (a << 16) | (b << 8) | c;
      out += B64.charAt((n >> 18) & 63) + B64.charAt((n >> 12) & 63);
      out += i + 1 < bytes.length ? B64.charAt((n >> 6) & 63) : "=";
      out += i + 2 < bytes.length ? B64.charAt(n & 63) : "=";
    }
    return out;
  }

  const SBOX = new Array(256);
  const INV_SBOX = new Array(256);
  (function () {
    let p = 1;
    let q = 1;
    do {
      p = p ^ ((p << 1) & 255) ^ (p & 128 ? 0x1b : 0);
      q ^= q << 1;
      q ^= q << 2;
      q ^= q << 4;
      q &= 255;
      if (q & 128) q ^= 0x09;
      const x = q ^ ((q << 1 | q >> 7) & 255) ^ ((q << 2 | q >> 6) & 255) ^ ((q << 3 | q >> 5) & 255) ^ ((q << 4 | q >> 4) & 255) ^ 0x63;
      SBOX[p] = x;
      INV_SBOX[x] = p;
    } while (p !== 1);
    SBOX[0] = 0x63;
    INV_SBOX[0x63] = 0;
  })();

  function xtime(a) { return ((a << 1) ^ (a & 128 ? 0x1b : 0)) & 255; }
  function gmul(a, b) {
    let r = 0;
    while (b) {
      if (b & 1) r ^= a;
      a = xtime(a);
      b >>= 1;
    }
    return r;
  }

  function expandKey(key) {
    const nk = key.length >> 2;
    const nr = nk + 6;
    const w = key.slice();
    let rcon = 1;
    for (let i = nk; i < 4 * (nr + 1); i++) {
      let t = w.slice((i - 1) * 4, i * 4);
      if (i % nk === 0) {
        t = [SBOX[t[1]] ^ rcon, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]];
        rcon = xtime(rcon);
      } else if (nk > 6 && i % nk === 4) {
        t = t.map(v => SBOX[v]);
      }
      for (let j = 0; j < 4; j++) w.push(w[(i - nk) * 4 + j] ^ t[j]);
    }
    return { w, nr };
  }

  function encryptBlock(s, ks) {
    const { w, nr } = ks;
    for (let i = 0; i < 16; i++) s[i] ^= w[i];
    for (let r = 1; r <= nr; r++) {
      for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]];
      let t = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t;
      t = s[2]; s[2] = s[10]; s[10] = t; t = s[6]; s[6] = s[14]; s[14] = t;
      t = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t;
      if (r < nr) {
        for (let c = 0; c < 16; c += 4) {
          const a0 = s[c], a1 = s[c + 1], a2 = s[c + 2], a3 = s[c + 3];
          const x = a0 ^ a1 ^ a2 ^ a3;
          s[c] ^= x ^ xtime(a0 ^ a1);
          s[c + 1] ^= x ^ xtime(a1 ^ a2);
          s[c + 2] ^= x ^ xtime(a2 ^ a3);
          s[c + 3] ^= x ^ xtime(a3 ^ a0);
        }
      }
      for (let i = 0; i < 16; i++) s[i] ^= w[r * 16 + i];
    }
    return s;
  }

  function decryptBlock(s, ks) {
    const { w, nr } = ks;
    for (let i = 0; i < 16; i++) s[i] ^= w[nr * 16 + i];
    for (let r = nr - 1; r >= 0; r--) {
      let t = s[13]; s[13] = s[9]; s[9] = s[5]; s[5] = s[1]; s[1] = t;
      t = s[2]; s[2] = s[10]; s[10] = t; t = s[6]; s[6] = s[14]; s[14] = t;
      t = s[3]; s[3] = s[7]; s[7] = s[11]; s[11] = s[15]; s[15] = t;
      for (let i = 0; i < 16; i++) s[i] = INV_SBOX[s[i]];
      for (let i = 0; i < 16; i++) s[i] ^= w[r * 16 + i];
      if (r > 0) {
        for (let c = 0; c < 16; c += 4) {
          const a0 = s[c], a1 = s[c + 1], a2 = s[c + 2], a3 = s[c + 3];
          s[c] = gmul(a0, 14) ^ gmul(a1, 11) ^ gmul(a2, 13) ^ gmul(a3, 9);
          s[c + 1] = gmul(a0, 9) ^ gmul(a1, 14) ^ gmul(a2, 11) ^ gmul(a3, 13);
          s[c + 2] = gmul(a0, 13) ^ gmul(a1, 9) ^ gmul(a2, 14) ^ gmul(a3, 11);
          s[c + 3] = gmul(a0, 11) ^ gmul(a1, 13) ^ gmul(a2, 9) ^ gmul(a3, 14);
        }
      }
    }
    return s;
  }

  function aesCbcEncrypt(data, key, iv) {
    const ks = expandKey(key);
    const pad = 16 - (data.length % 16);
    const src = data.concat(new Array(pad).fill(pad));
    const out = [];
    let prev = iv.slice();
    for (let i = 0; i < src.length; i += 16) {
      const block = src.slice(i, i + 16).map((v, j) => v ^ prev[j]);
      prev = encryptBlock(block, ks);
      for (let j = 0; j < 16; j++) out.push(prev[j]);
    }
    return out;
  }

  function aesCbcDecrypt(data, key, iv) {
    if (!data.length || data.length % 16) throw new Error("AES 密文长度错误");
    const ks = expandKey(key);
    const out = [];
    let prev = iv.slice();
    for (let i = 0; i < data.length; i += 16) {
      const block = data.slice(i, i + 16);
      const plain = decryptBlock(block.slice(), ks);
      for (let j = 0; j < 16; j++) out.push(plain[j] ^ prev[j]);
      prev = block;
    }
    const pad = out[out.length - 1];
    if (pad < 1 || pad > 16) throw new Error("AES 填充错误");
    return out.slice(0, out.length - pad);
  }

  function md5(bytes) {
    const K = [];
    for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
    const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    const msg = bytes.slice();
    const bitLen = bytes.length * 8;
    msg.push(0x80);
    while (msg.length % 64 !== 56) msg.push(0);
    for (let i = 0; i < 8; i++) msg.push(i < 4 ? (bitLen >>> (8 * i)) & 255 : Math.floor(bitLen / 4294967296) >>> (8 * (i - 4)) & 255);
    let a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476;
    for (let off = 0; off < msg.length; off += 64) {
      const M = [];
      for (let i = 0; i < 16; i++) M[i] = msg[off + i * 4] | (msg[off + i * 4 + 1] << 8) | (msg[off + i * 4 + 2] << 16) | (msg[off + i * 4 + 3] << 24);
      let A = a0, B = b0, C = c0, D = d0;
      for (let i = 0; i < 64; i++) {
        let F, g;
        if (i < 16) { F = (B & C) | (~B & D); g = i; }
        else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
        else { F = C ^ (B | ~D); g = (7 * i) % 16; }
        const sh = S[(i >> 4) * 4 + (i & 3)];
        const x = (A + F + K[i] + M[g]) | 0;
        A = D; D = C; C = B;
        B = (B + ((x << sh) | (x >>> (32 - sh)))) | 0;
      }
      a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
    }
    const out = [];
    [a0, b0, c0, d0].forEach(v => { for (let i = 0; i < 4; i++) out.push((v >>> (8 * i)) & 255); });
    return bytesToHex(out);
  }

  let ZERO, ONE;
  function initBig() {
    if (ONE) return;
    if (typeof BigInt !== "function") throw new Error("当前运行环境不支持 BigInt");
    ZERO = BigInt(0);
    ONE = BigInt(1);
  }

  function bytesToBig(bytes) {
    initBig();
    const h = bytesToHex(bytes);
    return h ? BigInt("0x" + h) : ZERO;
  }

  function bigToBytes(n, len) {
    let h = n.toString(16);
    if (h.length % 2) h = "0" + h;
    const b = hexToBytes(h);
    while (b.length < len) b.unshift(0);
    return b;
  }

  function modPow(base, exp, mod) {
    let r = ONE;
    let b = base % mod;
    let e = exp;
    while (e > ZERO) {
      if (e & ONE) r = (r * b) % mod;
      e >>= ONE;
      b = (b * b) % mod;
    }
    return r;
  }

  function derIntegers(bytes) {
    const ints = [];
    (function walk(start, end) {
      let p = start;
      while (p < end) {
        const tag = bytes[p++];
        let len = bytes[p++];
        if (len & 128) {
          const n = len & 127;
          len = 0;
          for (let i = 0; i < n; i++) len = len * 256 + bytes[p++];
        }
        if (tag === 0x02) ints.push(bytesToBig(bytes.slice(p, p + len)));
        else if (tag === 0x30) walk(p, p + len);
        else if (tag === 0x03) walk(p + 1, p + len);
        else if (tag === 0x04) { try { walk(p, p + len); } catch (e) {} }
        p += len;
      }
    })(0, bytes.length);
    return ints;
  }

  const keyCache = {};
  function parseKey(pem) {
    if (keyCache[pem]) return keyCache[pem];
    const der = base64ToBytes(String(pem).replace(/-----[^-]+-----/g, ""));
    const ints = derIntegers(der);
    let i = 0;
    while (i < ints.length && ints[i] < BigInt(1) << BigInt(256)) i++;
    const n = ints[i];
    if (!n) throw new Error("RSA 密钥解析失败");
    const key = { n, e: ints[i + 1], d: ints[i + 2], p: ints[i + 3], q: ints[i + 4], dp: ints[i + 5], dq: ints[i + 6], qi: ints[i + 7] };
    key.size = bigToBytes(n, 0).length;
    keyCache[pem] = key;
    return key;
  }

  function rsaEncrypt(text, pem) {
    const key = parseKey(pem);
    const k = key.size;
    const msg = utf8Encode(text);
    if (msg.length > k - 11) throw new Error("RSA 明文过长");
    const em = [0, 2];
    for (let i = 0; i < k - 3 - msg.length; i++) em.push(1 + Math.floor(Math.random() * 255));
    em.push(0);
    const c = modPow(bytesToBig(em.concat(msg)), key.e, key.n);
    return bytesToBase64(bigToBytes(c, k));
  }

  function rsaPrivate(c, key) {
    if (key.p && key.q && key.dp && key.dq && key.qi) {
      const m1 = modPow(c % key.p, key.dp, key.p);
      const m2 = modPow(c % key.q, key.dq, key.q);
      let h = ((m1 - m2) * key.qi) % key.p;
      if (h < ZERO) h += key.p;
      return m2 + h * key.q;
    }
    return modPow(c, key.d, key.n);
  }

  function rsaDecrypt(b64, pem) {
    try {
      const key = parseKey(pem);
      const k = key.size;
      const raw = base64ToBytes(b64);
      let out = [];
      for (let off = 0; off < raw.length; off += k) {
        const em = bigToBytes(rsaPrivate(bytesToBig(raw.slice(off, off + k)), key), k);
        if (em[0] !== 0 || em[1] !== 2) return null;
        const sep = em.indexOf(0, 2);
        if (sep < 10) return null;
        out = out.concat(em.slice(sep + 1));
      }
      return utf8Decode(out);
    } catch (e) {
      return null;
    }
  }

  return {
    aesEncryptHex: (text, key, iv) => bytesToHex(aesCbcEncrypt(utf8Encode(text), utf8Encode(key), utf8Encode(iv))),
    aesDecryptHex: (hex, key, iv) => utf8Decode(aesCbcDecrypt(hexToBytes(hex), utf8Encode(key), utf8Encode(iv))),
    md5: text => md5(utf8Encode(text)),
    /* ECB 原语（喜马拉雅听时链路需要；AES-128-ECB/PKCS5，与 jslib java.aesEncryptHex 等价） */
    aesEcbEncrypt: (data, key) => {
      const ks = expandKey(key);
      const pad = 16 - (data.length % 16);
      const src = data.concat(new Array(pad).fill(pad));
      const out = [];
      for (let i = 0; i < src.length; i += 16) {
        const blk = encryptBlock(src.slice(i, i + 16), ks);
        for (let j = 0; j < 16; j++) out.push(blk[j]);
      }
      return out;
    },
    aesEcbDecrypt: (data, key) => {
      if (!data.length || data.length % 16) throw new Error("AES ECB 密文长度错误");
      const ks = expandKey(key);
      const out = [];
      for (let i = 0; i < data.length; i += 16) {
        const plain = decryptBlock(data.slice(i, i + 16), ks);
        for (let j = 0; j < 16; j++) out.push(plain[j]);
      }
      const pad = out[out.length - 1];
      if (pad < 1 || pad > 16) throw new Error("AES ECB 填充错误");
      return out.slice(0, out.length - pad);
    },
    bytesToB64Url: bytes => {
      const tbl = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
      let out = "";
      for (let i = 0; i < bytes.length; i += 3) {
        const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
        out += tbl.charAt(a >> 2) + tbl.charAt(((a & 3) << 4) | (b >> 4));
        if (i + 1 < bytes.length) out += tbl.charAt(((b & 15) << 2) | (c >> 6));
        if (i + 2 < bytes.length) out += tbl.charAt(c & 63);
      }
      return out;
    },
    utf8Encode, utf8Decode, hexToBytes,
    rsaEncrypt,
    rsaDecrypt,
    base64Decode: text => utf8Decode(base64ToBytes(text))
  };
})();

/* ---------- 请求底座 ---------- */
var XM = {
  /* 登录凭证：读包设置 xmToken（三种粘贴格式，见 XM_AUTH.parse），留空=匿名 */
  auth: function (ctx) {
    var raw = "";
    try { raw = ctx && ctx.settings ? xmStr(ctx.settings.xmToken) : ""; } catch (e) { raw = ""; }
    var a = XM_AUTH.parse(raw);
    if (!a.ok && raw) {
      /* 浏览器/JSON 复制常见变体：& 被编码成 %26（1%26_token=123%26abc）、带引号或尾逗号 */
      var alt = raw.replace(/%26/gi, "&").replace(/["']/g, "");
      var b = XM_AUTH.parse(alt);
      if (b.ok) a = b;
    }
    if (a.ok && a.token) {
      /* token 里残留的编码或尾部引号/逗号清理 */
      if (/%[0-9A-Fa-f]{2}/.test(a.token)) { try { a.token = decodeURIComponent(a.token); } catch (e) {} }
      a.token = a.token.replace(/["',]+$/g, "");
    }
    if (!a.device) a.device = XM_DEV_DEFAULT;
    return a;
  },

  /* 所有请求共用的 Cookie：1&_device 必带（听时/付费接口缺它 ret=3，v2.5 实证） */
  cookieOf: function (auth) {
    /* 与阅读原版 XM._h().Cookie 完全一致（顺序/分号格式照抄，极速版渠道号 and-f5） */
    var dev = (auth && auth.device) || XM_DEV_DEFAULT;
    var ck = "1&_device=android&" + dev + "&9.5.1;channel=and-f10;impl=com.ximalaya.ting.android;appid=1463";
    if (auth && auth.ok) ck += ";1&_token=" + auth.uid + "&" + auth.token;
    return ck;
  },
  headers: function (ctx) {
    return { "User-Agent": XM_UA, "Referer": XM_REFERER, "Cookie": XM.cookieOf(XM.auth(ctx)) };
  },

  parseRes: function (res, url) {
    if (!res || typeof res.status !== "number") xmFail("unavailable", "喜马拉雅接口无响应", true);
    if (res.status === 429) xmFail("rate_limited", "喜马拉雅限流（HTTP 429），请稍后再试", true);
    if (res.status >= 400) xmFail("unavailable", "喜马拉雅接口 HTTP " + res.status, res.status >= 500);
    var d = res.data;
    if (d && typeof d === "object") return d;
    if (typeof d === "string" && d) {
      try { return JSON.parse(d); } catch (e) { xmFail("unavailable", "喜马拉雅接口返回非 JSON（" + String(url).split("?")[0] + "）", true); }
    }
    return null;
  },

  /* 通用 JSON GET：错误统一映射 ExtensionError */
  getJson: async function (ctx, url) {
    var res = null;
    try {
      res = await ctx.http.get(url, { headers: XM.headers(ctx), timeoutMs: 15000 });
    } catch (e) {
      xmFail("unavailable", "喜马拉雅请求失败：" + (e && e.message ? e.message : e), true);
    }
    return XM.parseRes(res, url);
  },

  /* jslib 移植代码用的文本请求（payUrl/quota/streamUrl 自行捕获错误） */
  getText: async function (ctx, url, headers) {
    var h = { "User-Agent": XM_UA, "Referer": XM_REFERER };
    if (headers) for (var k in headers) h[k] = headers[k];
    var res = await ctx.http.get(url, { headers: h, timeoutMs: 15000 });
    if (!res) throw new Error("无响应");
    if (res.status >= 400) throw new Error("HTTP " + res.status);
    return typeof res.data === "string" ? res.data : JSON.stringify(res.data);
  },
  postText: async function (ctx, url, body, headers) {
    var h = { "User-Agent": XM_UA, "Referer": XM_REFERER };
    if (headers) for (var k2 in headers) h[k2] = headers[k2];
    var res = await ctx.http.post(url, body, { headers: h, timeoutMs: 15000 });
    if (!res) throw new Error("无响应");
    if (res.status >= 400) {
      /* 诊断：带上响应体原文（服务端会写明 400 的具体原因），并自动重试一次排除瞬态 */
      var peek = res.data === undefined ? "(无响应体)" : String(typeof res.data === "string" ? res.data : JSON.stringify(res.data)).replace(/\s+/g, " ").slice(0, 200);
      var res2 = null;
      try { res2 = await ctx.http.post(url, body, { headers: h, timeoutMs: 15000 }); } catch (eR) {}
      if (res2 && res2.status === 200) {
        return typeof res2.data === "string" ? res2.data : JSON.stringify(res2.data);
      }
      var peek2 = (res2 && res2.status >= 400) ? (" 重试仍 " + res2.status) : "";
      throw new Error("HTTP " + res.status + " 响应体: " + peek + peek2);
    }
    return typeof res.data === "string" ? res.data : JSON.stringify(res.data);
  },

  /* 免费集直链挑选（照搬 v2.8 XM.audio：playUrl64 → playUrl32 → playUrlList 择优） */
  fixUrl: function (u) {
    if (!u) return "";
    u = String(u);
    if (u.indexOf("//") === 0) return "https:" + u;
    if (u.indexOf("http://") === 0) return "https://" + u.substring(7);
    return u;
  },
  audioUrl: function (t) {
    if (!t) return "";
    var u = t.playUrl64 || t.playUrl32 || "";
    if (!u) {
      var pl = t.playUrlList || [];
      var rank = { m4a_128: 1, m4a_64: 2, mp3_64: 3, mp3_32: 4, m4a_24: 5 };
      var best = null, bestR = 99;
      for (var i = 0; i < pl.length; i++) {
        if (!pl[i] || !pl[i].url) continue;
        var r = rank[pl[i].type] || 50;
        if (r < bestR) { bestR = r; best = pl[i].url; }
      }
      u = best || "";
    }
    u = String(u);
    if (!u || u.indexOf("http") !== 0) return "";
    u = XM.fixUrl(u);
    if (u.indexOf("/mobile/redirect/free/play/") >= 0 && u.indexOf("mime_type=") < 0) {
      u += (u.indexOf("?") < 0 ? "?" : "&") + "mime_type=audio_mp4";
    }
    return u;
  }
};

/* ---------- 听时票据（x-tk / quota / streamUrl），移植自 v2.8 jslib ---------- */
var XM_TICKET = {
  TM: 'b0b1a8ac34e66efa95c7f4157cf8b6ba33dfc2075e41fb964f2e12dcaa',
  SUFFIX_PREFIX: 'com.ximalaya.ting.lite!1.3.24!3.4.10.3!',
  _k: [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ],
  sha256: function(bytes){
    var K = this._k;
    var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var len = bytes.length;
    var bitLen = len * 8;
    var withPad = len + 1;
    while (withPad % 64 !== 56) withPad++;
    var buf = new Array(withPad + 8);
    var i;
    for (i = 0; i < len; i++) buf[i] = bytes[i] & 0xff;
    buf[len] = 0x80;
    for (i = 0; i < 8; i++) buf[withPad + i] = 0;
    var hi = Math.floor(bitLen / 4294967296);
    var lo = bitLen >>> 0;
    buf[withPad + 0] = (hi >>> 24) & 0xff;
    buf[withPad + 1] = (hi >>> 16) & 0xff;
    buf[withPad + 2] = (hi >>> 8) & 0xff;
    buf[withPad + 3] = hi & 0xff;
    buf[withPad + 4] = (lo >>> 24) & 0xff;
    buf[withPad + 5] = (lo >>> 16) & 0xff;
    buf[withPad + 6] = (lo >>> 8) & 0xff;
    buf[withPad + 7] = lo & 0xff;
    var rot = function(x, n){ return ((x >>> n) | (x << (32 - n))) >>> 0; };
    var W = new Array(64);
    for (var off = 0; off < buf.length; off += 64) {
      for (i = 0; i < 16; i++) {
        W[i] = ((buf[off+i*4] << 24) | (buf[off+i*4+1] << 16) | (buf[off+i*4+2] << 8) | buf[off+i*4+3]) >>> 0;
      }
      for (i = 16; i < 64; i++) {
        var s0 = (rot(W[i-15],7) ^ rot(W[i-15],18) ^ (W[i-15] >>> 3)) >>> 0;
        var s1 = (rot(W[i-2],17) ^ rot(W[i-2],19) ^ (W[i-2] >>> 10)) >>> 0;
        W[i] = (W[i-16] + s0 + W[i-7] + s1) >>> 0;
      }
      var a=H[0],b=H[1],c=H[2],d=H[3],e=H[4],f=H[5],g=H[6],h=H[7];
      for (i = 0; i < 64; i++) {
        var S1 = (rot(e,6) ^ rot(e,11) ^ rot(e,25)) >>> 0;
        var ch = ((e & f) ^ ((~e) & g)) >>> 0;
        var t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
        var S0 = (rot(a,2) ^ rot(a,13) ^ rot(a,22)) >>> 0;
        var mj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
        var t2 = (S0 + mj) >>> 0;
        h=g; g=f; f=e; e=(d+t1)>>>0; d=c; c=b; b=a; a=(t1+t2)>>>0;
      }
      H[0]=(H[0]+a)>>>0; H[1]=(H[1]+b)>>>0; H[2]=(H[2]+c)>>>0; H[3]=(H[3]+d)>>>0;
      H[4]=(H[4]+e)>>>0; H[5]=(H[5]+f)>>>0; H[6]=(H[6]+g)>>>0; H[7]=(H[7]+h)>>>0;
    }
    var out = [];
    for (i = 0; i < 8; i++) {
      out.push((H[i] >>> 24) & 0xff, (H[i] >>> 16) & 0xff, (H[i] >>> 8) & 0xff, H[i] & 0xff);
    }
    return out;
  }
};

XM_TICKET.be32 = function(n){
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
};

XM_TICKET.ticketMaterial = function(){
  var h = this.TM, out = [];
  for (var i = 0; i < h.length; i += 2) out.push(parseInt(h.substr(i, 2), 16));
  return out;
};

// identity = MD5("uid|deviceId") 原始 16 字节
XM_TICKET.identity = function(uid, deviceId){
  var hex = XMCrypto.md5(uid + '|' + deviceId);
  var out = [];
  for (var i = 0; i < hex.length && i < 32; i += 2) out.push(parseInt(hex.substr(i, 2), 16));
  while (out.length < 16) out.push(0);
  return out;
};

XM_TICKET.randBytes = function(n){
  var out = [];
  for (var i = 0; i < n; i++) out.push(Math.floor(Math.random() * 256));
  return out;
};

XM_TICKET.toB64Url = function(b){
  // 纯 JS：真机 java.base64Encode 只接受字符串，传字节数组会被 String() 串化
  var B = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  var s = '';
  for (var i = 0; i < b.length; i += 3) {
    var n = ((b[i] & 0xFF) << 16) | (((i + 1 < b.length ? b[i+1] : 0) & 0xFF) << 8) | ((i + 2 < b.length ? b[i+2] : 0) & 0xFF);
    s += B.charAt((n >> 18) & 63) + B.charAt((n >> 12) & 63);
    if (i + 1 < b.length) s += B.charAt((n >> 6) & 63);
    if (i + 2 < b.length) s += B.charAt(n & 63);
  }
  return s;
};

// x-tk = "TAC" + base64url_nopad(payload + sha256(payload + "TAC" + material + suffix) + suffix)
XM_TICKET.build = function(uid, deviceId, resource, scope){
  var scopeStr = scope || 'b=lite&s=lite_track_play_url&&u=' + uid;
  var identity = this.identity(uid, deviceId);
  var uuid = this.randBytes(16);
  var secs = Math.floor(Date.now() / 1000);
  var payload = this.be32(secs);
  for (var i = 0; i < 16; i++) payload.push(identity[i]);
  for (var j = 0; j < 16; j++) payload.push(uuid[j] ^ identity[j]);
  var suffix = this.SUFFIX_PREFIX + scopeStr;
  var msg = payload.slice();
  var tac = [0x54, 0x41, 0x43];        // "TAC"
  for (var t = 0; t < 3; t++) msg.push(tac[t]);
  var mat = this.ticketMaterial();
  for (var m = 0; m < mat.length; m++) msg.push(mat[m]);
  for (var q = 0; q < suffix.length; q++) msg.push(suffix.charCodeAt(q) & 0xff);
  var digest = this.sha256(msg);
  var body = payload.slice();
  for (var d = 0; d < digest.length; d++) body.push(digest[d]);
  for (var s2 = 0; s2 < suffix.length; s2++) body.push(suffix.charCodeAt(s2) & 0xff);
  return 'TAC' + this.toB64Url(body);
};

// ---------- 听时（availableListenDuration） ----------
XM_TICKET.ACTIVITY_MATERIAL = 'q35435432sadks2i3546p2ndkcaqiwurhqfebt4kn';
XM_TICKET.DK = 'jkq1hsksjxg4mf2y';
XM_TICKET.TM = 'b0b1a8ac34e66efa95c7f4157cf8b6ba33dfc2075e41fb964f2e12dcaa';

XM_TICKET.signParams = function(obj){
  var keys = [];
  for (var k in obj) { if (obj.hasOwnProperty(k)) keys.push(k); }
  keys.sort();
  var parts = [];
  for (var i = 0; i < keys.length; i++) parts.push(keys[i] + '=' + obj[keys[i]] + '&');
  var raw = parts.join('') + this.ACTIVITY_MATERIAL;
  // Kotlin/Dart 实现：先按 ASCII 小写化「输入」，再 MD5（不是 MD5 后再小写）
  var lowered = '';
  for (var j = 0; j < raw.length; j++) {
    var ch = raw.charAt(j), c = raw.charCodeAt(j);
    lowered += (c >= 65 && c <= 90) ? String.fromCharCode(c + 32) : ch;
  }
  return XMCrypto.md5(lowered).toLowerCase();
};

XM_TICKET.isFresh = function(ts){
  var n = parseInt(ts, 10);
  if (!n) return false;
  return Math.abs(Date.now() - n) < 180000;
};

XM_TICKET.decField = function(enc){
  if (!enc) return null;
  try {
    var bytes = XM_AUTH.b64d(String(enc).replace(/[\r\n]/g, ''));
    var text = XM_AUTH.aesDec(bytes, this.durationKeyHex());
    if (!text) return null;
    var sp = String(text).lastIndexOf('|');
    var val = sp > 0 ? text.slice(0, sp) : text;
    var ts = sp > 0 ? text.slice(sp + 1) : '';
    if (ts && !this.isFresh(ts)) return { stale: true, value: val };
    return { value: val, ts: ts };
  } catch (e) { return null; }
};

XM_TICKET.durationKeyHex = function(){
  var out = '';
  for (var i = 0; i < this.DK.length; i++) out += ('0' + this.DK.charCodeAt(i).toString(16)).slice(-2);
  return out;
};

XM_TICKET.cookie = function(auth){
  var dev = auth.device || '9a1f5c7e-3c2b-4f8a-9d61-2f7e6b1c4a90';
  return '1&_token=' + auth.uid + '&' + auth.token + '; 1&_device=android&' + dev + '&9.5.1; channel=and-f5; impl=com.ximalaya.ting.lite; appid=1463';
};

XM_TICKET.quota = async function(ctx, auth){
  if (!auth || !auth.ok) return { ok: false, err: '未登录' };
  var dev = auth.device || '9a1f5c7e-3c2b-4f8a-9d61-2f7e6b1c4a90';
  var now = Date.now();
  var params = { deviceId: dev, timestamp: String(now), uid: String(auth.uid) };
  var sig = this.signParams(params);
  // 实测：签名含 uid 且请求体也必须带 uid（去 uid 会 -1009 签名错误）
  var body = { deviceId: dev, timestamp: String(now), uid: String(auth.uid), signature: sig };
  var url = 'https://mobile.ximalaya.com/lite-mobile/audi/func/v1/config';
  var headers = { 'Content-Type': 'application/json;charset=UTF-8', 'Cookie': this.cookie(auth) };
  var raw = null;
  try {
    raw = await XM.postText(ctx, url, JSON.stringify(body), headers);
    raw = String(raw);
  } catch (e) { return { ok: false, err: 'config 请求失败: ' + e.message }; }
  var j = null;
  try { j = JSON.parse(raw); } catch (e2) { return { ok: false, err: 'config 响应非 JSON' }; }
  var d = j.data || {};
  var remain = 0, newDev = false;
  var r1 = this.decField(d.availableListenDuration);
  if (r1 && !r1.stale) remain = parseInt(r1.value, 10) || 0;
  var r2 = this.decField(d.newDevice);
  if (r2) newDev = String(r2.value) === 'true' || String(r2.value) === '1';
  return { ok: true, remain: remain, newDevice: newDev, raw: j };
};

XM_TICKET.streamUrl = async function(ctx, trackId, auth, remainSeconds){
  if (!auth || !auth.ok) return { ok: false, err: '未登录' };
  var dev = auth.device || '9a1f5c7e-3c2b-4f8a-9d61-2f7e6b1c4a90';
  var a1 = Math.max(0, Math.min(86400, parseInt(remainSeconds, 10) || 0));
  var now = Date.now();
  var inner = { device: 'android', trackId: String(trackId), a1: String(a1), a2: String(now), a3: '0' };
  var plain = JSON.stringify(inner);
  var enc = XM_AUTH.aesEnc(plain, XM_AUTH.PLAY_KEY);
  if (!enc) return { ok: false, err: '请求体加密失败' };
  var tk = this.build(auth.uid, dev, null, 'b=lite&s=lite_track_play_url&&u=' + auth.uid);
  var url = 'https://mobile.ximalaya.com/fmobile-track/fmobile/track/v2/baseInfo';
  var body = JSON.stringify({ data: enc });
  var headers = {
    'Content-Type': 'application/json;charset=UTF-8',
    'x-tk': tk,
    'Cookie': XM.cookieOf(auth)
  };
  var raw = null;
  try {
    raw = await XM.postText(ctx, url, body, headers);
    raw = String(raw);
  } catch (e) { return { ok: false, err: 'baseInfo 请求失败: ' + e.message }; }
  var j = null;
  try { j = JSON.parse(raw); } catch (e2) { return { ok: false, err: 'baseInfo 非 JSON: ' + String(raw).slice(0, 60) }; }
  if (!j.data) return { ok: false, err: 'baseInfo 无 data: ' + JSON.stringify(j).slice(0, 80) };
  var text = null;
  try {
    var bytes = XM_AUTH.b64d(String(j.data).replace(/[\r\n]/g, ''));
    text = XM_AUTH.aesDec(bytes, XM_AUTH.PLAY_KEY);
  } catch (e3) { return { ok: false, err: '响应对称解密失败' }; }
  if (!text) return { ok: false, err: '响应解密为空' };
  var info = null;
  try { info = JSON.parse(String(text)); } catch (e4) { return { ok: false, err: '解密后非 JSON' }; }
  var ti = info.trackInfo || info;
  if (typeof ti === 'string') { try { ti = JSON.parse(ti); } catch (e5) {} }
  // playUrlList 可能是 JSON 字符串，且 url 是 AES 密文（源码 encrypted:true）
  var pl = ti && ti.playUrlList;
  if (typeof pl === 'string') { try { pl = JSON.parse(pl); } catch (e6) { pl = null; } }
  var decodeU = function(v){
    if (!v) return '';
    var t = String(v).replace(/[\r\n]/g, '');
    if (!t || /^https?:\/\//i.test(t)) return t;
    try {
      var b = XM_AUTH.b64d(t);
      var d = XM_AUTH.aesDec(b, XM_AUTH.PLAY_KEY);
      if (d && /^https?:\/\//i.test(d)) return d;
    } catch (e7) {}
    return '';
  };
  var u = '';
  var QUAL = ['m4a_128', 'm4a_64', 'mp3_64', 'mp3_32', 'm4a_24'];
  if (pl && pl.length) {
    for (var q = 0; q < QUAL.length && !u; q++) {
      for (var k = 0; k < pl.length; k++) {
        var it = pl[k];
        if (it && String(it.type || '').toLowerCase() === QUAL[q]) {
          u = decodeU(it.url || it.playUrl);
          if (u) break;
        }
      }
    }
    if (!u) { for (var m = 0; m < pl.length && !u; m++) { var i2 = pl[m]; if (i2) u = decodeU(i2.url || i2.playUrl); } }
  }
  if (!u) {
    var cands = ['playUrl64', 'playUrl32', 'playUrl', 'playUrlHigh'];
    for (var i = 0; i < cands.length && !u; i++) { if (ti && ti[cands[i]]) u = decodeU(ti[cands[i]]); }
  }
  if (!u) return { ok: false, err: '未返回播放地址（该集可能为试听或听时不足）' };
  return { ok: true, url: u, duration: ti.duration || 0 };
};



/* ---------- 登录凭证 + 付费取流（fileId/ep 解码），移植自 v2.8 jslib ---------- */
var XM_AUTH = {
  /* 登录凭证解析：支持 3 种粘贴格式
     1) 完整 Cookie：1&_token=<uid>&<token>; 1&_device=android&<dev>&...
     2) "uid&token"
     3) JSON {"token":"uid&token"} 或 {"cookie":"..."} */
  parse: function(raw){
    var o = {uid:'', token:'', device:'', ok:false};
    if (!raw) return o;
    var s = String(raw).trim();
    if (!s) return o;
    if (s.charAt(0) === '{') { try { var j = JSON.parse(s); s = String(j.cookie || j.token || ''); } catch(e){} }
    var mt = s.match(/1(?:&|%26)_token=(\d+)&([^;\s]+)/);
    if (mt) { o.uid = mt[1]; o.token = mt[2]; }
    else {
      var m2 = s.match(/(\d{3,})&([A-Za-z0-9%_\-\.]{8,})/);
      if (m2) { o.uid = m2[1]; o.token = m2[2]; }
    }
    var md = s.match(/1&_device=android&([A-Za-z0-9\-]{8,})/);
    if (md) o.device = md[1];
    o.ok = !!(o.uid && o.token);
    return o;
  },
  cookie: function(a){
    var d = a.device || '9a1f5c7e-3c2b-4f8a-9d61-2f7e6b1c4a90';
    var ck = '1&_device=android&' + d + '&3.4.10;channel=and-f10;impl=com.ximalaya.ting.lite;appid=1463';
    if (a.ok) ck += ';1&_token=' + a.uid + '&' + a.token;
    return ck;
  },

  /* 纯 JS base64 —— 不依赖 java，返回字节数组 */
  b64d: function(s){
    var tbl = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    s = String(s || '').replace(/[-_]/g, function(c){ return c === '-' ? '+' : '/'; }).replace(/[^A-Za-z0-9+\/=]/g, '');
    var out = [], buf = 0, bits = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (c === '=') break;
      var v = tbl.indexOf(c);
      if (v < 0) continue;
      buf = (buf << 6) | v; bits += 6;
      if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 0xFF); }
    }
    return out;
  },
  b64e: function(bytes){
    var tbl = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    var out = '';
    for (var i = 0; i < bytes.length; i += 3) {
      var b1 = bytes[i] & 0xFF;
      var b2 = i + 1 < bytes.length ? bytes[i+1] & 0xFF : 0;
      var b3 = i + 2 < bytes.length ? bytes[i+2] & 0xFF : 0;
      out += tbl.charAt(b1 >> 2);
      out += tbl.charAt(((b1 & 3) << 4) | (b2 >> 4));
      if (i + 1 < bytes.length) out += tbl.charAt(((b2 & 15) << 2) | (b3 >> 6));
      if (i + 2 < bytes.length) out += tbl.charAt(b3 & 63);
    }
    return out;
  },
  toHex: function(bytes){
    var h = '';
    for (var i = 0; i < bytes.length; i++) {
      var v = bytes[i] & 0xFF;
      h += (v < 16 ? '0' : '') + v.toString(16);
    }
    return h;
  },
  fromHex: function(h){
    var out = [];
    h = String(h || '');
    for (var i = 0; i + 1 < h.length; i += 2) out.push(parseInt(h.substr(i, 2), 16));
    return out;
  },
  fromUtf8: function(s){
    var out = [], str = String(s || '');
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) { out.push(0xC0 | (c >> 6), 0x80 | (c & 63)); }
      else { out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)); }
    }
    return out;
  },
  toUtf8: function(bytes){
    var s = '';
    for (var i = 0; i < bytes.length; i++) {
      var c = bytes[i] & 0xFF;
      if (c < 0x80) s += String.fromCharCode(c);
      else if (c >= 0xC0 && c < 0xE0 && i + 1 < bytes.length) { s += String.fromCharCode(((c & 31) << 6) | (bytes[++i] & 63)); }
      else if (c >= 0xE0 && i + 2 < bytes.length) { s += String.fromCharCode(((c & 15) << 12) | ((bytes[++i] & 63) << 6) | (bytes[++i] & 63)); }
      else if (c >= 0xF0 && i + 3 < bytes.length) { var cp = ((c & 7) << 18) | ((bytes[++i] & 63) << 12) | ((bytes[++i] & 63) << 6) | (bytes[++i] & 63); cp -= 0x10000; s += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 1023)); }
      else s += '?';
    }
    return s;
  },

  /* RC4（纯 JS，输入输出均为字节数组） */
  rc4: function(input, key){
    var S = [], out = [], i, j = 0, t;
    for (i = 0; i < 256; i++) S[i] = i;
    for (i = 0; i < 256; i++) {
      j = (j + S[i] + (key[i % key.length] & 0xFF)) & 0xFF;
      t = S[i]; S[i] = S[j]; S[j] = t;
    }
    i = 0; j = 0;
    for (var k = 0; k < input.length; k++) {
      i = (i + 1) & 0xFF;
      j = (j + S[i]) & 0xFF;
      t = S[i]; S[i] = S[j]; S[j] = t;
      out.push((input[k] & 0xFF) ^ S[(S[i] + S[j]) & 0xFF]);
    }
    return out;
  },

  /* AES-128-ECB 解密：优先 java，失败返回 null */
  // 加密：返回 base64（与 aesDec 对称）
  /* AES-128-ECB（纯 JS；返回与 jslib 相同的 base64url 折行格式） */
  aesEnc: function(plainText, keyHex){
    try {
      var enc = XMCrypto.aesEcbEncrypt(XMCrypto.utf8Encode(String(plainText)), XMCrypto.hexToBytes(String(keyHex)));
      var o = XMCrypto.bytesToB64Url(enc);
      var parts = [];
      for (var k = 0; k < o.length; k += 76) parts.push(o.substring(k, k + 76));
      return parts.join('\n') + '\n';
    } catch (e) { return ''; }
  },
  aesDec: function(cipherBytes, keyHex){
    try {
      var plain = XMCrypto.aesEcbDecrypt(cipherBytes, XMCrypto.hexToBytes(String(keyHex)));
      var r = XMCrypto.utf8Decode(plain);
      /* 形态防御（照 jslib 原版，坑 #150-2）：明文若是 hex 文本（baseInfo/decField 场景），
         按 JSON/URL/媒体路径形态转一次，不能只认 .m4a/.mp3 后缀 */
      if (r && /^[0-9a-fA-F]+$/.test(r) && r.length % 2 === 0 && r.length > 8) {
        var conv = XMCrypto.utf8Decode(XMCrypto.hexToBytes(r));
        if (conv && (/^\s*[\{\[]/.test(conv) || /^https?:\/\//i.test(conv) || /^[\w\-]+\//.test(conv))) r = conv;
      }
      return String(r).replace(/[\u0000\s]+$/g, '');
    } catch (e) { return null; }
  },

  /* 付费取流：mpaywsa 授权 → 解 fileId/ep → 拼下载 URL */
  PLAY_KEY: 'bf56792c145e706d1dd26c04feba6a8c',
  DURATION_KEY: 'jkq1hsksjxg4mf2y',
  PAID_FILE_KEY: '6130516e6a54614139596963526a3748',
  PAID_EP_KEY: 'MZe3GV3txvMOKb1p',
  payUrl: async function(ctx, trackId, auth){
    var ms = new Date().getTime();
    var u = 'https://mpaywsa.ximalaya.com/mobile/track/pay/' + trackId + '/ts-' + ms + '?device=android';
    var h = {'User-Agent': XM.UA, 'Cookie': this.cookie(auth), 'Referer': 'https://www.ximalaya.com/'};
    var raw;
    try { raw = await XM.getText(ctx, u, h); }
    catch (e) { return {err: '请求失败: ' + e}; }
    var d = null;
    try { d = JSON.parse(raw); } catch (e) { return {err: '响应非 JSON'}; }
    if (!d) return {err: '响应空'};
    if (d.ret !== undefined && Number(d.ret) !== 0) return {err: '接口拒绝 ret=' + d.ret + ' ' + (d.msg || ''), ret: d.ret};
    if (d.isAuthorized !== true) return {err: '账号未授权该内容（需已购买或有会员）', unauthorized: true};
    if (d.isPreview === true || d.isTrial === true) return {err: '仅试听版', preview: true};
    var fileId = String(d.fileId || ''), ep = String(d.ep || ''), domain = String(d.domain || ''), ver = String(d.apiVersion || '');
    var dur = Number(d.duration || 0);
    if (!fileId || !ep || !domain || !/^\d+\.\d+\.\d+$/.test(ver) || !(dur > 0)) return {err: '元数据不完整'};
    // fileId：AES 解密得到文件名
    var fn = this.aesDec(this.b64d(fileId), this.PAID_FILE_KEY);
    if (!fn) return {err: 'fileId 解密失败'};
    fn = String(fn).replace(/\u0000+$/g, '').trim();
    if (!/\.(m4a|mp3)$/i.test(fn)) return {err: '文件名异常: ' + fn};
    // ep：base64 → RC4 → buy_key-sign-token-timestamp
    var tail = this.rc4(this.b64d(ep), this.fromUtf8(this.PAID_EP_KEY));
    var parts = this.toUtf8(tail).trim().split('-');
    if (parts.length !== 4) return {err: 'ep 解析失败'};
    var m = domain.match(/^(https?):\/\/([^\/:?#]+)(?::(\d+))?/);
    if (!m) return {err: '域名异常'};
    var base = m[1] + '://' + m[2] + (m[3] && m[3] !== '80' && m[3] !== '443' ? ':' + m[3] : '');
    var q = 'buy_key=' + encodeURIComponent(parts[0]) +
            '&duration=' + Math.floor(dur) +
            '&sign=' + encodeURIComponent(parts[1]) +
            '&timestamp=' + encodeURIComponent(parts[3]) +
            '&token=' + encodeURIComponent(parts[2]) +
            '&uid=' + encodeURIComponent(auth.uid) +
            '&is_charge=true';
    return {url: base + '/download/' + ver + '/' + fn + '?' + q};
  }
};



/* ---------- 数据层 ---------- */

function xmSearchItem(d) {
  if (!d || !d.id) return null;
  var cover = xmCover(d.cover_path);
  var sub = [];
  if (d.nickname) sub.push(String(d.nickname));
  if (d.tracks) sub.push(String(d.tracks) + " 集");
  if (Number(d.is_finished) === 2) sub.push("完结");
  var it = {
    ref: { source: "custom", id: "al:" + d.id, mediaType: "tv" },
    title: xmStr(d.title) || ("专辑 " + d.id),
    subtitle: sub.join(" · "),
    images: cover ? { poster: cover, backdrop: cover } : undefined,
    intent: "detail"
  };
  var rating = xmNum(d.score);
  if (rating > 0) it.rating = rating;
  var g = xmStr(d.category_title);
  if (g) it.genre = g;
  var ov = xmStrip(d.intro).slice(0, 160);
  if (ov) it.overview = ov;
  return it;
}

function xmCatItem(a) {
  if (!a || !a.albumId) return null;
  var cover = xmCover(a.albumCoverPath);
  var sub = [];
  if (a.albumUserNickName) sub.push(String(a.albumUserNickName));
  if (a.albumTrackCount) sub.push(String(a.albumTrackCount) + " 集");
  if (Number(a.isFinished) === 2) sub.push("完结");
  var pc = xmPlayCount(a.albumPlayCount);
  if (pc) sub.push("播放 " + pc);
  return {
    ref: { source: "custom", id: "al:" + a.albumId, mediaType: "tv" },
    title: xmStr(a.albumTitle) || ("专辑 " + a.albumId),
    subtitle: sub.join(" · "),
    images: cover ? { poster: cover, backdrop: cover } : undefined,
    intent: "detail"
  };
}

async function xmDoSearch(ctx, query, page) {
  var url = "https://www.ximalaya.com/revision/search?core=album&kw=" + encodeURIComponent(String(query)) + "&page=" + page + "&rows=30";
  var j = await XM.getJson(ctx, url);
  if (!j || Number(j.ret) !== 200) xmFail("unavailable", "喜马拉雅搜索接口异常 ret=" + (j ? j.ret : "无"), true);
  var resp = (j.data && j.data.result && j.data.result.response) || {};
  var docs = resp.docs || [];
  var items = [];
  for (var i = 0; i < docs.length; i++) {
    var it = xmSearchItem(docs[i]);
    if (it) items.push(it);
  }
  var out = { items: items };
  if (items.length && xmNum(resp.totalPage) > page) out.next = { type: "page", page: page + 1 };
  return out;
}

async function xmLoadCategory(ctx, catId, sort, page) {
  var url = "https://www.ximalaya.com/revision/category/v2/albums?pageNum=" + page + "&pageSize=30&categoryId=" + catId + "&sort=" + sort;
  var j = await XM.getJson(ctx, url);
  if (!j || Number(j.ret) !== 200) xmFail("unavailable", "喜马拉雅栏目接口异常 ret=" + (j ? j.ret : "无"), true);
  var data = j.data || {};
  var albums = data.albums || [];
  var items = [];
  for (var i = 0; i < albums.length; i++) {
    var it = xmCatItem(albums[i]);
    if (it) items.push(it);
  }
  var out = { items: items };
  if (items.length && xmNum(data.total) > page * 30) out.next = { type: "page", page: page + 1 };
  return out;
}

/* 全集目录：照搬 v2.8 ruleToc 逻辑（pageId 翻页、每页重试 3、trackId 去重、中途失败不跳页） */
async function xmFetchTracks(ctx, albumId) {
  var out = [], seen = {}, total = 0, missed = 0;
  var pageId = 1;
  while (pageId <= XM_MAX_PAGES) {
    var url = "https://mobile.ximalaya.com/mobile/v1/album/track/v2?albumId=" + albumId +
      "&pageId=" + pageId + "&pageSize=" + XM_PER + "&isAsc=true&device=android";
    var j = null, err = null;
    for (var attempt = 0; attempt < 3 && j === null; attempt++) {
      try { j = await XM.getJson(ctx, url); } catch (e) { err = e; j = null; }
    }
    var data = (j && j.data) || {};
    var list = data.list || [];
    var okPage = !!(j && (j.ret === 0 || j.ret === "0"));
    if (!okPage || !list.length) {
      if (!out.length) {
        if (err) throw err;
        xmFail("unavailable", "喜马拉雅目录接口暂时限流（匿名访问过多），请稍后重试；登录后不受此限", true);
      }
      missed++;
      break; /* 中途失败：保留前缀，不留中间空洞 */
    }
    var before = out.length;
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      if (!t || !t.trackId || seen[t.trackId]) continue;
      seen[t.trackId] = 1;
      out.push({
        id: String(t.trackId),
        title: xmStr(t.title) || ("第 " + (out.length + 1) + " 集"),
        dur: xmNum(t.duration),
        paid: t.isPaid === true,
        free: t.isFree === true
      });
    }
    total = xmNum(data.totalCount) || total;
    if (out.length === before) break;
    if (total > 0 && out.length >= total) break;
    if (list.length < XM_PER) break;
    pageId++;
  }
  return { tracks: out, total: total, missed: missed };
}

/* 单集页取第 N 集（只抓一页目录，快） */
async function xmTrackIdAt(ctx, albumId, n) {
  var pageId = Math.floor((n - 1) / XM_PER) + 1;
  var url = "https://mobile.ximalaya.com/mobile/v1/album/track/v2?albumId=" + albumId +
    "&pageId=" + pageId + "&pageSize=" + XM_PER + "&isAsc=true&device=android";
  var j = await XM.getJson(ctx, url);
  var list = (j && j.data && j.data.list) || [];
  var idx = (n - 1) % XM_PER;
  var t = list[idx] || list[0];
  return t && t.trackId ? String(t.trackId) : "";
}

var XM_LOGIN_SAMPLE_TID = "402040757"; /* 付费集样本（匿名不可播），用于登录链路自测 */
/* ---------- 登录助手：状态检查 + 指引页（Conflux 无网页登录，只能粘贴 Cookie） ---------- */
async function xmCheckLogin(ctx) {
  var auth = XM.auth(ctx);
  if (!auth.ok) return { ok: false, state: "anonymous", text: "未登录：只能听免费专辑和限免集" };
  var tail = "（账号 uid=" + auth.uid + "，token 长度 " + auth.token.length + "）";
  var urls = [
    "https://mobile.ximalaya.com/mobile-user/v1/user/info?device=android",
    "https://mobile.ximalaya.com/mobile/v1/user/info?device=android"
  ];
  var infos = [];
  for (var i = 0; i < urls.length; i++) {
    var j = null, status = 0, errMsg = "", bodyPeek = "";
    try {
      var res = await ctx.http.get(urls[i], { headers: XM.headers(ctx), timeoutMs: 10000 });
      status = (res && typeof res.status === "number") ? res.status : -1;
      var d = res ? res.data : null;
      if (d && typeof d === "object") { j = d; }
      else if (typeof d === "string") {
        bodyPeek = d.slice(0, 120);
        try { j = JSON.parse(d); } catch (e) { j = null; }
      }
    } catch (e) {
      errMsg = (e && e.message) ? e.message : String(e);
    }
    if (j && typeof j === "object") {
      /* 成功响应未必包 ret=0：直接返回用户对象的形态（含 nickname 等字段）也算已登录 */
      var u = (j.data && typeof j.data === "object" && (j.data.nickname || j.data.nickName || j.data.uid)) ? j.data : j;
      var nick0 = xmStr(u.nickname || u.nickName || (u.user && u.user.nickname));
      var uid0 = xmStr(u.uid || u.userId || (u.user && (u.user.uid || u.user.id)));
      var code0 = j.ret !== undefined ? j.ret : (j.code !== undefined ? j.code : null);
      var okShape = (nick0 || (uid0 && String(uid0) === String(auth.uid))) && (code0 === null || Number(code0) === 0 || Number(code0) === 200);
      if (okShape) {
        var vip = u.isVip === true || u.vip === true || u.isVip === 1 || (u.user && u.user.isVip === true);
        return { ok: true, state: "ok", uid: auth.uid, nick: nick0, vip: vip,
                 text: "已登录：" + (nick0 || ("uid " + (uid0 || auth.uid))) + (vip ? " · 会员" : "") };
      }
      var snippet = "";
      try { snippet = JSON.stringify(j).slice(0, 180); } catch (e) { snippet = ""; }
      infos.push("#" + (i + 1) + " 接口响应：" + (snippet || ("ret=" + j.ret)));
    } else if (errMsg) {
      infos.push("#" + (i + 1) + " 网络报错：" + errMsg.slice(0, 80));
    } else {
      infos.push("#" + (i + 1) + " HTTP " + status + (bodyPeek ? " 片段：" + bodyPeek.slice(0, 90) : "（无响应体）"));
    }
  }
  return { ok: false, state: "invalid", uid: auth.uid,
           text: "Cookie 失效或验证未通过：" + (infos.join(" | ") || "无结果") + tail + "。可忽略此状态直接试播付费集（以实际播放为准）" };
}

async function xmLoadLogin(ctx) {
  var hasCookie = !!(ctx.settings && xmStr(ctx.settings.xmToken));
  var auth = XM.auth(ctx);
  var stateLine = auth.ok
    ? "当前已识别到 Cookie：账号 uid=" + auth.uid + "，token 长度 " + auth.token.length + "。"
    : "当前未识别到有效格式的 Cookie（未登录状态，付费集取不了流）。";
  var lines = [
    stateLine,
    "",
    "【正确填法：填在包设置里，全局所有卡片生效】",
    "你之前填在「登录」卡片里的 Cookie 只对这张卡片生效，点其它专辑卡片播放时读不到。请改填包设置：",
    "1. 点底部「扩展 / Extensions」页",
    "2. 点右上角的箱子图标，进入已安装包列表（Installed）",
    "3. 点「喜马拉雅听书」，进入包详情页",
    "4. 顶部「Settings」区域 → 找到「登录 Cookie」输入框 → 粘贴 → 保存",
    "",
    "【怎么拿到 Cookie】",
    "· 方法 A（借「阅读」App）：阅读 → 我的 → 书源 → 喜马拉雅听书 → 登录（手机号密码或短信），登录后复制含 1&_token= 的那段 Cookie",
    "· 方法 B（电脑）：浏览器登录 www.ximalaya.com → F12 → Application → Cookies → 复制 1&_token 的值",
    "· 三种格式都能识别：完整 Cookie 串 / 只填 token 值（数字&字母）/ 被编码成 %26 的形式",
    "",
    "【怎么确认真的能用】",
    "填好包设置后回到本页，直接点底部的「播放」按钮做自测：扩展会拿你的 Cookie 去试一个付费集的「已购 → 听时」取流。",
    "· 能播放 = 登录和取流链路全通，之后所有付费专辑按同样方式走",
    "· 报错文案里会出现两通道的真实返回，发给我即可定位",
    "",
    "【常见问题】",
    "· 首页「喜马拉雅登录」卡片现在只是状态牌，不用管它显示什么，以本页播放自测为准",
    "· 提示「需要购买 / 726」：说明大概率凭证已被接受，只是该样本专辑没购买且听时额度用完，换你确认已购的专辑试播",
  ];
  return {
    ref: { source: "custom", id: "xm:login" }, title: "喜马拉雅登录 · " + (auth.ok ? "已填 Cookie（点下方播放自测）" : "未填 Cookie"), kind: "movie",
    subtitle: hasCookie ? "点下方播放按钮做付费链路自测" : "按简介第 1~4 步把 Cookie 填进包设置",
    description: stateLine,
    overview: lines.join("\n"),
    episodes: [], related: []
  };
}

/* 302 网关地址解析成最终 CDN 直链。Conflux 宿主会自动跟随重定向，落地的 http:// 会被 iOS ATS 拦截
   （真机日志：The resource could not be loaded because the App Transport Security policy…），
   所以不依赖宿主跟随，改为读 Location 头并把 http 落地升级为 https（CDN 两种协议都支持，实测 206 audio/x-m4a）。 */
async function xmResolveRedirect(ctx, u) {
  var dbg = "";
  try {
    var res = await ctx.http.get(u, { headers: { "User-Agent": XM_UA }, timeoutMs: 10000, followRedirects: false });
    var hdr = (res && res.headers) || {};
    dbg = "status=" + (res && res.status) + " keys=" + Object.keys(hdr).slice(0, 8).join(",") + " loc=" + String(hdr.location || hdr.Location || "").slice(0, 40);
    var loc = hdr.location || hdr.Location || "";
    if (!loc && res && typeof res.data === "string" && /^https?:\/\//i.test(res.data)) { loc = res.data.trim().split(/\s/)[0]; dbg += " bodyLoc"; }
    loc = String(loc || "");
    if (/^\/\//.test(loc)) loc = "https:" + loc;
    else if (/^http:\/\//i.test(loc)) loc = "https://" + loc.slice(7);
    dbg += " -> " + (loc ? "resolved" : "fallback");
    if (ctx && ctx.console && ctx.console.log) ctx.console.log("xmResolveRedirect " + dbg);
    return loc ? XM.fixUrl(loc) : u;
  } catch (e) {
    dbg += " threw=" + String(e && (e.message || e)).slice(0, 80);
    if (ctx && ctx.console && ctx.console.log) ctx.console.log("xmResolveRedirect " + dbg);
    return u;
  }
}

async function xmSourcesForTrack(ctx, tid) {
  var url = "https://mobile.ximalaya.com/mobile/track/" + tid + "?device=android";
  var j = await XM.getJson(ctx, url);
  if (!j) xmFail("unavailable", "喜马拉雅单集接口无响应", true);
  if (j.ret !== 0 && j.ret !== "0") {
    var msg = j.msg && String(j.msg) !== "0" ? "（" + String(j.msg) + "）" : "";
    xmFail("unavailable", "喜马拉雅单集接口 ret=" + j.ret + msg, true);
  }
  var u = XM.audioUrl(j);
  var dur = xmDurationText(j.duration);
  if (u) {
    if (u.indexOf("/mobile/redirect/") >= 0) {
      /* 免费集 redirect 网关 302 落 http 触 ATS（坑 #82：扩展层拿不到 Location）。
         2026-12-29 22:40 实测：免费集走 pay 通道直接放行 https 直链（6.48MB 完整文件，
         https 变体 206 audio/x-m4a）——有凭证时优先换直链，失败再回退网关。 */
      var authF = XM.auth(ctx);
      if (authF.ok) {
        try {
          var prF = await XM_AUTH.payUrl(ctx, tid, authF);
          if (prF && prF.url) {
            return [{ id: "xm-pay-" + tid, name: "喜马拉雅", url: XM.fixUrl(prF.url),
                      description: "m4a · " + (dur || "音频") + "（直链）", skipRedirectProbe: true }];
          }
        } catch (eF) {}
      }
      u = await xmResolveRedirect(ctx, u);
    }
    return [{
      id: "xm-" + tid,
      name: "喜马拉雅",
      url: u,
      description: "m4a · " + (dur || "音频"),
      skipRedirectProbe: true
    }];
  }
  /* 付费集：登录后依次试「已购 → 听时」（v2.8 同款级联） */
  var auth = XM.auth(ctx);
  if (!auth.ok) {
    xmFail("not_found", "该集是付费内容，站方未提供免费版。在扩展设置里填入登录 Cookie（1&_token）后可尝试已购/听时通道；匿名可听免费专辑、限免集、引流首集", false);
  }
  var pr = await XM_AUTH.payUrl(ctx, tid, auth);
  if (pr && pr.url) {
    return [{ id: "xm-pay-" + tid, name: "喜马拉雅 · 已购", url: XM.fixUrl(pr.url), description: "已购通道 · " + (dur || "音频"), skipRedirectProbe: true }];
  }
  var stErr = "";
  var q = await XM_TICKET.quota(ctx, auth);
  var remain = (q && q.ok) ? (q.remain || 0) : 0;
  if (!q || !q.ok) stErr = "quota: " + String((q && q.err) || "未知");
  var st = await XM_TICKET.streamUrl(ctx, tid, auth, remain);
  if (st && st.ok && st.url) {
    /* 坑 #80 判据修正（2026-12-29 22:26）：isAuthorized/sampleSize/duration 元数据均不可信——
       真实凭证下 isAuthorized=false 仍发完整音频（实测下载 6868654B/568s）；
       扩展层无法预判 sample，URL 直接交给播放器（与阅读 v2.8 原版一致）。 */
    return [{ id: "xm-st-" + tid, name: "喜马拉雅 · 听时", url: XM.fixUrl(st.url),
               description: "听时通道 · " + (dur || "音频") + "（若只有几秒试听音，说明该账号此集无完整权限）",
               skipRedirectProbe: true }];
  }
  if (st && st.err) stErr = (stErr ? stErr + " / " : "") + String(st.err).slice(0, 90);
  var e = (pr && pr.err) || "未知错误";
  if (String(e).indexOf("726") >= 0) {
    xmFail("not_found", "该专辑需要购买：已购通道 " + e + (stErr ? "；听时通道 " + stErr : "；听时通道未取到额度") + "。可在官方 App 购买/开通会员后重试", false);
  }
  if (String(e).indexOf("未登录") >= 0 || String(e).indexOf("401") >= 0) {
    xmFail("not_found", "登录已失效，请更新扩展设置里的 Cookie", false);
  }
  xmFail("not_found", "无法播放：" + e + (stErr ? "；" + stErr : ""), false);
}

async function xmLoadDetail(ctx, input) {
  var ref = (input && input.ref) || {};
  var id = xmStr(ref.id);
  if (id === "xm:login") return await xmLoadLogin(ctx);
  var albumId = "";
  var m = /^al:(\d+)$/.exec(id);
  if (m) albumId = m[1];
  if (!albumId) {
    /* 单集 ref 点进详情：跳回所属专辑 */
    var mt = /^tr:(\d+)$/.exec(id);
    if (!mt) return null;
    var jt = await XM.getJson(ctx, "https://mobile.ximalaya.com/mobile/track/" + mt[1] + "?device=android");
    albumId = jt && jt.albumId ? String(jt.albumId) : "";
    if (!albumId) return null;
  }
  var j = await XM.getJson(ctx, "https://www.ximalaya.com/revision/album/v1/simple?albumId=" + albumId);
  if (!j || Number(j.ret) !== 200) xmFail("not_found", "专辑不存在或已下架", false);
  var info = (j.data && j.data.albumPageMainInfo) || {};
  var cover = xmCover(info.cover);
  var tr = await xmFetchTracks(ctx, albumId);
  if (!tr.tracks.length) xmFail("not_found", "目录为空：站方未返回任何分集（专辑可能异常）", false);

  var sub = [];
  if (info.anchorName) sub.push(String(info.anchorName));
  sub.push(tr.tracks.length + " 集");
  if (Number(info.isFinished) === 2) sub.push("完结");
  else if (Number(info.isFinished) === 1) sub.push("连载");
  var pc = xmPlayCount(info.playCount);
  if (pc) sub.push("播放 " + pc);
  if (tr.missed > 0) sub.push("已加载 " + tr.tracks.length + "/" + (tr.total || "?") + " 集");

  var eps = [], stills = [], totalDur = 0;
  for (var i = 0; i < tr.tracks.length; i++) {
    var t = tr.tracks[i];
    eps.push({
      season: 1,
      episode: i + 1,
      title: t.title.slice(0, 80),
      ref: { source: "custom", id: "tr:" + t.id, mediaType: "tv" },
      still: cover || undefined,
      badges: (t.paid && !t.free) ? [{ title: "VIP", color: "#F5C518" }] : undefined
    });
    stills.push(cover);
    totalDur += t.dur;
  }

  var out = {
    ref: { source: "custom", id: "al:" + albumId, mediaType: "tv" },
    title: xmStr(info.albumTitle) || ("专辑 " + albumId),
    subtitle: sub.join(" · "),
    episodes: eps,
    releaseDate: xmStr(info.updateDate) || undefined,
    runtimeSeconds: totalDur > 0 ? totalDur : undefined
  };
  if (cover) out.images = { poster: cover, backdrop: cover, cover: cover, detailPoster: cover, stills: stills };
  if (info.categoryTitle) out.genres = [{ id: "cat", title: String(info.categoryTitle) }];
  if (info.anchorName) out.people = [{ id: "anchor", title: String(info.anchorName), role: "主播" }];
  var ov = xmStrip(info.shortIntro) || xmStrip(info.detailRichIntro).slice(0, 500);
  if (ov) out.overview = ov;
  return out;
}

async function xmLoadPlayback(ctx, input) {
  var ref = (input && input.ref) || {};
  var id = xmStr(ref.id);
  if (id === "xm:login") {
    var authL = XM.auth(ctx);
    var hasCookie = !!(ctx.settings && xmStr(ctx.settings.xmToken));
    if (!authL.ok || !hasCookie) {
      xmFail("not_found", "还没有可用的登录 Cookie。请先把它填到【包设置】里（全局生效，路径见本页简介）：Extensions 页 → 右上角箱子图标 → 点「喜马拉雅听书」→ 顶部 Settings → 「登录 Cookie」→ 粘贴保存。填好后回到本页再点播放自测。", false);
    }
    try {
      var ls = await xmSourcesForTrack(ctx, XM_LOGIN_SAMPLE_TID);
      var ch = (ls && ls[0] && ls[0].name) || "直链";
      return [{ id: "xm-login-ok", name: "✅ 登录链路可用（" + ch + "）· 点此试播", url: ls[0].url,
                description: "已用 uid=" + authL.uid + " 的凭证从付费集样本取到流 · " + ch, skipRedirectProbe: true }];
    } catch (e) {
      var em = (e && e.message) ? e.message : String(e);
      xmFail("not_found", "自测未通过（账号 uid=" + authL.uid + "，token 长 " + authL.token.length + "）：" + em + "。判读方法：若写「需要购买 / 726」且没有出现「未登录/401」，多半说明凭证已被服务端接受、只是这一集没买且听时额度不够——换你确认已购的专辑试播即可确认；若写「登录已失效 / 401」或 Cookie 格式问题，则重新复制登录后的 Cookie。", false);
    }
  }
  var tid = "";
  var mt = /^tr:(\d+)$/.exec(id);
  if (mt) tid = mt[1];
  if (!tid) {
    var ma = /^al:(\d+)$/.exec(id);
    if (!ma) return [];
    /* 集号：兼容 episode 为对象或数字的形态 */
    var ep = input && input.episode;
    if (ep && typeof ep === "object") ep = ep.episode;
    var n = xmNum(ep);
    if (!(n >= 1)) n = 1;
    tid = await xmTrackIdAt(ctx, ma[1], Math.floor(n));
    if (!tid) return [];
  }
  return await xmSourcesForTrack(ctx, tid);
}

/* ---------- 扩展注册 ---------- */
/* 小组件安装时的静态示例数据（字面量，2026-12-29 抓自有声书热播榜） */
var XM_PLACEHOLDER = {
  items: [
    { ref: { source: "custom", id: "al:47517749", mediaType: "tv" }, title: "大奉打更人丨头陀渊领衔多人有声剧|畅听全集|王鹤棣、田曦薇主演影视剧原著|卖报小", subtitle: "头陀渊讲故事 · 1754 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/storages/b482-audiofreehighqps/42/F6/GKwRIW4LR9utAAfalwNJaZve.jpeg", backdrop: "https://imagev2.xmcdn.com/storages/b482-audiofreehighqps/42/F6/GKwRIW4LR9utAAfalwNJaZve.jpeg" } },
    { ref: { source: "custom", id: "al:4756811", mediaType: "tv" }, title: "摸金天师【第一季】（紫襟演播）", subtitle: "有声的紫襟 · 1133 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/group23/M01/15/2B/wKgJL1gYYjzxW7fQAAWaMAvliP8961.jpg", backdrop: "https://imagev2.xmcdn.com/group23/M01/15/2B/wKgJL1gYYjzxW7fQAAWaMAvliP8961.jpg" } },
    { ref: { source: "custom", id: "al:32650457", mediaType: "tv" }, title: "一剑独尊（叶玄叶灵 | 有声的紫襟 | 男女双播）|北剑江湖", subtitle: "有声的紫襟 · 3047 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/group78/M04/42/67/wKgO1l5KJFKw0tcAAASYY7quejc319.jpg", backdrop: "https://imagev2.xmcdn.com/group78/M04/42/67/wKgO1l5KJFKw0tcAAASYY7quejc319.jpg" } },
    { ref: { source: "custom", id: "al:77855794", mediaType: "tv" }, title: "第九特区丨头陀渊演播丨搞笑热血都市丨伪戒丨VIP免费多人有声剧", subtitle: "头陀渊讲故事 · 2813 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/storages/3896-audiofreehighqps/12/3D/GKwRIRwIxztKAAWRMwJTyIC8.jpeg", backdrop: "https://imagev2.xmcdn.com/storages/3896-audiofreehighqps/12/3D/GKwRIRwIxztKAAWRMwJTyIC8.jpeg" } },
    { ref: { source: "custom", id: "al:33476331", mediaType: "tv" }, title: "上门龙婿|至尊龙婿叶辰萧初然", subtitle: "经致听书 · 2635 集", images: { poster: "https://imagev2.xmcdn.com/group87/M00/06/BF/wKg5J19WEZiTxF5GAALTgwicAmM788.jpg", backdrop: "https://imagev2.xmcdn.com/group87/M00/06/BF/wKg5J19WEZiTxF5GAALTgwicAmM788.jpg" } },
    { ref: { source: "custom", id: "al:34220825", mediaType: "tv" }, title: "遮天 | 辰东作品，头陀渊&小桃红精品双播 | 热播动画原著 | 多人有声剧", subtitle: "头陀渊讲故事 · 2615 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/storages/8161-audiofreehighqps/40/36/GKwRIaIIqmHyAAW56AJGyB5k.jpeg", backdrop: "https://imagev2.xmcdn.com/storages/8161-audiofreehighqps/40/36/GKwRIaIIqmHyAAW56AJGyB5k.jpeg" } },
    { ref: { source: "custom", id: "al:3160816", mediaType: "tv" }, title: "超品相师（丸子演播）", subtitle: "丸子 · 2073 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/group31/M0B/32/99/wKgJSVmsrCriVU1JAAGXUWKbBUM350.jpg", backdrop: "https://imagev2.xmcdn.com/group31/M0B/32/99/wKgJSVmsrCriVU1JAAGXUWKbBUM350.jpg" } },
    { ref: { source: "custom", id: "al:71143288", mediaType: "tv" }, title: "大秦：不装了，你爹我是秦始皇丨爆笑穿越丨伍壹剧社多人剧|赵家继承人秦朝", subtitle: "伍壹剧社 · 1568 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/storages/d7e2-audiofreehighqps/F6/00/GKwRIaIG_y4sABAAAAGkNjOk.jpeg", backdrop: "https://imagev2.xmcdn.com/storages/d7e2-audiofreehighqps/F6/00/GKwRIaIG_y4sABAAAAGkNjOk.jpeg" } },
    { ref: { source: "custom", id: "al:44741345", mediaType: "tv" }, title: "万古第一神丨有声的紫襟（3D音效玄幻多人有声剧）", subtitle: "有声的紫襟 · 5185 集", images: { poster: "https://imagev2.xmcdn.com/storages/179b-audiofreehighqps/79/0A/CMCoOR4Drje5AAqVdwBxf7O9.jpg", backdrop: "https://imagev2.xmcdn.com/storages/179b-audiofreehighqps/79/0A/CMCoOR4Drje5AAqVdwBxf7O9.jpg" } },
    { ref: { source: "custom", id: "al:25010802", mediaType: "tv" }, title: "最佳女婿｜都市异能多人有声剧｜一种侃侃｜VIP免费有声小说", subtitle: "一种侃侃 · 2969 集", images: { poster: "https://imagev2.xmcdn.com/group62/M06/9A/80/wKgMcV0luuPCXXrnAAh6hcMc-WA622.jpg", backdrop: "https://imagev2.xmcdn.com/group62/M06/9A/80/wKgMcV0luuPCXXrnAAh6hcMc-WA622.jpg" } },
    { ref: { source: "custom", id: "al:23034547", mediaType: "tv" }, title: "仙武帝尊｜丹田被废逆袭｜帝火传承｜长篇完结玄幻", subtitle: "果维听书 · 2900 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/storages/88ba-audiofreehighqps/B8/15/GKwRIJIOIpl8AA1X4ASy1Chj.jpeg", backdrop: "https://imagev2.xmcdn.com/storages/88ba-audiofreehighqps/B8/15/GKwRIJIOIpl8AA1X4ASy1Chj.jpeg" } },
    { ref: { source: "custom", id: "al:12169061", mediaType: "tv" }, title: "一念永恒|头陀渊&小桃红倾情演绎，大神作者耳根经典作品", subtitle: "头陀渊讲故事 · 1316 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/group68/M01/18/E1/wKgMeF3XzwnxQVqkAAFZPgIG4VI744.jpg", backdrop: "https://imagev2.xmcdn.com/group68/M01/18/E1/wKgMeF3XzwnxQVqkAAFZPgIG4VI744.jpg" } },
    { ref: { source: "custom", id: "al:19383749", mediaType: "tv" }, title: "王的女人谁敢动｜爆笑古言｜一刀苏苏演播｜双播精品有声剧｜穿越", subtitle: "一刀苏苏 · 1887 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/group50/M00/48/C5/wKgKmVvvmKCRMK-JAAF-6QUkwdE602.jpg", backdrop: "https://imagev2.xmcdn.com/group50/M00/48/C5/wKgKmVvvmKCRMK-JAAF-6QUkwdE602.jpg" } },
    { ref: { source: "custom", id: "al:8695127", mediaType: "tv" }, title: "最强弃少 | 头陀渊&小桃红 | 重生打脸 | 都市修真", subtitle: "头陀渊讲故事 · 1419 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/group34/M04/5C/F1/wKgJYVny-gHiBS6qAAYUu-jUUi0297.jpg", backdrop: "https://imagev2.xmcdn.com/group34/M04/5C/F1/wKgJYVny-gHiBS6qAAYUu-jUUi0297.jpg" } },
    { ref: { source: "custom", id: "al:69486129", mediaType: "tv" }, title: "灵境行者丨腾讯动漫原著丨卖报小郎君口碑新作丨紫襟领衔多人有声剧", subtitle: "有声的紫襟 · 2008 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/storages/aa7b-audiofreehighqps/64/1E/GAqhy90ObDNJAAUyoATQTNGo.jpeg", backdrop: "https://imagev2.xmcdn.com/storages/aa7b-audiofreehighqps/64/1E/GAqhy90ObDNJAAUyoATQTNGo.jpeg" } },
    { ref: { source: "custom", id: "al:3071659", mediaType: "tv" }, title: "首席医官丨首席御医|冬奥冠军王濛推荐|职场商战超经典神作", subtitle: "阿陈书场 · 622 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/group11/M0A/CB/C0/wKgDa1aDNfbCQ0F-AAQuYGPWMgM050.jpg", backdrop: "https://imagev2.xmcdn.com/group11/M0A/CB/C0/wKgDa1aDNfbCQ0F-AAQuYGPWMgM050.jpg" } },
    { ref: { source: "custom", id: "al:2684034", mediaType: "tv" }, title: "雪中悍刀行 | 无删减合集&大斌版|同名影视原著", subtitle: "大斌 · 988 集", images: { poster: "https://imagev2.xmcdn.com/storages/d865-audiofreehighqps/80/5A/GAqhbygO8WAeAAQ8eAULbgUN.jpeg", backdrop: "https://imagev2.xmcdn.com/storages/d865-audiofreehighqps/80/5A/GAqhbygO8WAeAAQ8eAULbgUN.jpeg" } },
    { ref: { source: "custom", id: "al:61310701", mediaType: "tv" }, title: "凡人修仙传|杨洋主演影视原著|姜广涛配音多播版本", subtitle: "光合积木 · 2115 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/storages/fe9f-audiofreehighqps/D9/DA/GKwRIJEGGtnIAAOdbwEyhidG.jpeg", backdrop: "https://imagev2.xmcdn.com/storages/fe9f-audiofreehighqps/D9/DA/GKwRIJEGGtnIAAOdbwEyhidG.jpeg" } },
    { ref: { source: "custom", id: "al:14868992", mediaType: "tv" }, title: "茅山捉诡人|都市捉妖人|张老道V演播", subtitle: "张老道V · 3595 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/group74/M02/E4/8E/wKgO0l5V63KRZJ9MAAE_AroG82I455.JPG", backdrop: "https://imagev2.xmcdn.com/group74/M02/E4/8E/wKgO0l5V63KRZJ9MAAE_AroG82I455.JPG" } },
    { ref: { source: "custom", id: "al:57141014", mediaType: "tv" }, title: "北派盗墓笔记丨作者云峰丨全网霸榜&写实盗墓文| 灵异探险|我在地底挖宝贝又名北境", subtitle: "老彩故事会 · 2798 集", images: { poster: "https://imagev2.xmcdn.com/storages/894f-audiofreehighqps/04/12/GMCoOSMF4-CNAANEhQEYVIZl.jpg", backdrop: "https://imagev2.xmcdn.com/storages/894f-audiofreehighqps/04/12/GMCoOSMF4-CNAANEhQEYVIZl.jpg" } },
    { ref: { source: "custom", id: "al:68724415", mediaType: "tv" }, title: "头狼丨头陀渊工作室丨都市热血爽文丨多人有声剧", subtitle: "头陀渊工作室 · 5395 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/storages/35ad-audiofreehighqps/48/3D/GKwRIaIGffuoAAPfJwFqxES1.jpeg", backdrop: "https://imagev2.xmcdn.com/storages/35ad-audiofreehighqps/48/3D/GKwRIaIGffuoAAPfJwFqxES1.jpeg" } },
    { ref: { source: "custom", id: "al:75075442", mediaType: "tv" }, title: "无敌剑域丨玄幻热血爽文丨一剑独尊、我有一剑 前传丨紫襟领衔多人有声剧", subtitle: "有声的紫襟 · 3979 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/storages/51d3-audiofreehighqps/E8/6B/GMCoOSAH8skKAA7BRwIGPE6p.jpeg", backdrop: "https://imagev2.xmcdn.com/storages/51d3-audiofreehighqps/E8/6B/GMCoOSAH8skKAA7BRwIGPE6p.jpeg" } },
    { ref: { source: "custom", id: "al:49808826", mediaType: "tv" }, title: "诡秘之主 | 多人有声剧丨同名动画原著 | 西幻克苏鲁 | 爱潜水的乌贼作品", subtitle: "8082Audio · 2070 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/storages/ba25-audiofreehighqps/01/86/CKwRIMAEn3U-AAjGoQC6bDnb.jpg", backdrop: "https://imagev2.xmcdn.com/storages/ba25-audiofreehighqps/01/86/CKwRIMAEn3U-AAjGoQC6bDnb.jpg" } },
    { ref: { source: "custom", id: "al:19095902", mediaType: "tv" }, title: "圣墟 | 头陀渊&小桃红 | 遮天后传 | 多人有声剧", subtitle: "头陀渊讲故事 · 2379 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/group51/M06/0F/2D/wKgKmlvs6ZXC2lPsAAKinZdNYj0575.jpg", backdrop: "https://imagev2.xmcdn.com/group51/M06/0F/2D/wKgKmlvs6ZXC2lPsAAKinZdNYj0575.jpg" } },
    { ref: { source: "custom", id: "al:4615999", mediaType: "tv" }, title: "《斗破苍穹》20亿网络点击神作 | 原著无删减，畅听全集 | 多人有声剧", subtitle: "暮玖Ayla · 1191 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/group63/M09/C5/CD/wKgMaF0B_lHT0xh9AAGexs7WtMY059.jpg", backdrop: "https://imagev2.xmcdn.com/group63/M09/C5/CD/wKgMaF0B_lHT0xh9AAGexs7WtMY059.jpg" } },
    { ref: { source: "custom", id: "al:9724463", mediaType: "tv" }, title: "《剑来》上 | 原文无删减&大斌", subtitle: "大斌 · 885 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/storages/e8b3-audiofreehighqps/F2/36/GKwRIJEKmdQJAASE_wMCw5ry.jpeg", backdrop: "https://imagev2.xmcdn.com/storages/e8b3-audiofreehighqps/F2/36/GKwRIJEKmdQJAASE_wMCw5ry.jpeg" } },
    { ref: { source: "custom", id: "al:81519744", mediaType: "tv" }, title: "蛊真人| 大爱仙尊|暗黑反派鼻祖|网文三大神作|杀伐果断|精品多播|老宝玉演播|", subtitle: "老宝玉_白玉京 · 3434 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/storages/fbf9-audiofreehighqps/48/F5/GKwRIUEKBineAAbfawLNGKZa.jpeg", backdrop: "https://imagev2.xmcdn.com/storages/fbf9-audiofreehighqps/48/F5/GKwRIUEKBineAAbfawLNGKZa.jpeg" } },
    { ref: { source: "custom", id: "al:23889957", mediaType: "tv" }, title: "重生八零，媳妇有点辣|周也、翟潇闻领衔主演《你好1983》 |君颜演播多人有声剧", subtitle: "君颜讲故事 · 2361 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/group60/M07/E3/A5/wKgLb1zsPbGww3LbAAyIvTdcEV0935.jpg", backdrop: "https://imagev2.xmcdn.com/group60/M07/E3/A5/wKgLb1zsPbGww3LbAAyIvTdcEV0935.jpg" } },
    { ref: { source: "custom", id: "al:47040298", mediaType: "tv" }, title: "万族之劫丨都市玄幻多人有声剧丨一种侃侃｜VIP免费有声小说", subtitle: "一种侃侃 · 3543 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/storages/4689-audiofreehighqps/77/3E/CKwRIDoEqfpVAAudSgC-JaaP.jpg", backdrop: "https://imagev2.xmcdn.com/storages/4689-audiofreehighqps/77/3E/CKwRIDoEqfpVAAudSgC-JaaP.jpg" } },
    { ref: { source: "custom", id: "al:55045267", mediaType: "tv" }, title: "夜的命名术丨年度都市异能霸榜神作丨紫襟领衔有声剧", subtitle: "有声的紫襟 · 1864 集 · 完结", images: { poster: "https://imagev2.xmcdn.com/storages/3536-audiofreehighqps/49/A6/GMCoOSIFdgmSAAHeCwD7aO2S.jpg", backdrop: "https://imagev2.xmcdn.com/storages/3536-audiofreehighqps/49/A6/GMCoOSIFdgmSAAHeCwD7aO2S.jpg" } },
  ]
};
var XM_LOGIN_PLACEHOLDER = { items: [ { ref: { source: "custom", id: "xm:login" }, title: "喜马拉雅登录", subtitle: "检查登录状态；付费集需要登录 Cookie", overview: "点此查看登录步骤" } ] };


/* 登录凭证参数（官方推荐：账号放 widget 实例 params，detail/playback 经 input.params 接收；
   包级 ctx.settings.xmToken 仍保留作全局默认。两者优先级：实例 params > 包 settings） */
var XM_TOKEN_PARAM = {
  name: "xmToken",
  title: "登录 Cookie（喜马拉雅）",
  type: "text",
  default: "",
  description: "粘贴完整 Cookie 或仅 token 值（形如 123456&abcdef...）。留空则用包设置里的 Cookie；都为空则匿名"
};

function xmCtxWithToken(ctx, input) {
  var p = (input && input.params) || {};
  var v = typeof p.xmToken === "string" ? p.xmToken.replace(/^\s+|\s+$/g, "") : "";
  if (!v) return ctx;
  var s = {};
  var src = ctx.settings || {};
  for (var k in src) s[k] = src[k];
  s.xmToken = v;
  var c = {};
  for (var m in ctx) c[m] = ctx[m];
  c.settings = s;
  return c;
}

var XM_EXTENSIONS = [
  /* ---------- 小组件（21 个）---------- */
    {
      type: "widget",
      id: "login",
      params: [XM_TOKEN_PARAM],
      title: "喜马拉雅登录",
      description: "检查登录状态；未登录时点进去看复制 Cookie 的步骤",
      template: "backdrop-rail",
      families: ["extraLarge"],
      placeholderData: XM_LOGIN_PLACEHOLDER,
      cache: { ttlSeconds: 0 },
      load: async function (ctx, input) {
        var has = !!(ctx.settings && String(ctx.settings.xmToken || "").replace(/\s/g, ""));
        return { items: [{
          ref: { source: "custom", id: "xm:login" },
          title: has ? "喜马拉雅登录 · 已填 Cookie" : "喜马拉雅登录 · 未填 Cookie",
          subtitle: has ? "点此 → 点「播放」做付费链路自测" : "点此查看包设置的填写路径",
          overview: has ? "点此进入后点底部播放按钮，用付费集样本验证 Cookie 是否能取流" : "需在包设置（Settings）里填 Cookie，填卡片里只对本卡片生效",
          badges: [{ title: has ? "已填" : "未填", color: has ? "#34C759" : "#FF9500" }]
        }] };
      }
    },
    {
      type: "widget",
      id: "hot-audio",
      title: "有声书热播榜",
      description: "喜马拉雅有声书分类播放量榜 · 前 30",
      template: "backdrop-rail",
      families: ["extraLarge"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:r:3" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx) { return await xmLoadCategory(ctx, "3", 3, 1); }
    },
    {
      type: "widget",
      id: "rank-12",
      title: "相声评书热播榜",
      description: "相声评书分类播放量榜 · 前 30",
      template: "poster-pager",
      families: ["extraLarge"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:r:12" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx) { return await xmLoadCategory(ctx, "12", 3, 1); }
    },
    {
      type: "widget",
      id: "rank-6",
      title: "儿童热播榜",
      description: "儿童分类播放量榜 · 前 30",
      template: "poster-ranked",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:r:6" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx) { return await xmLoadCategory(ctx, "6", 3, 1); }
    },
    {
      type: "widget",
      id: "rank-9",
      title: "历史热播榜",
      description: "历史分类播放量榜 · 前 30",
      template: "poster-ranked",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:r:9" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx) { return await xmLoadCategory(ctx, "9", 3, 1); }
    },
    {
      type: "widget",
      id: "rank-13",
      title: "个人成长热播榜",
      description: "个人成长分类播放量榜 · 前 30",
      template: "poster-ranked",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:r:13" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx) { return await xmLoadCategory(ctx, "13", 3, 1); }
    },
    {
      type: "widget",
      id: "rank-8",
      title: "商业财经热播榜",
      description: "商业财经分类播放量榜 · 前 30",
      template: "poster-ranked",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:r:8" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx) { return await xmLoadCategory(ctx, "8", 3, 1); }
    },
    {
      type: "widget",
      id: "rank-15",
      title: "广播剧热播榜",
      description: "广播剧分类播放量榜 · 前 30",
      template: "poster-ranked",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:r:15" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx) { return await xmLoadCategory(ctx, "15", 3, 1); }
    },
    {
      type: "widget",
      id: "rank-2",
      title: "音乐热播榜",
      description: "音乐分类播放量榜 · 前 30",
      template: "poster-ranked",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:r:2" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx) { return await xmLoadCategory(ctx, "2", 3, 1); }
    },
    {
      type: "widget",
      id: "rank-4",
      title: "娱乐热播榜",
      description: "娱乐分类播放量榜 · 前 30",
      template: "poster-ranked",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:r:4" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx) { return await xmLoadCategory(ctx, "4", 3, 1); }
    },
    {
      type: "widget",
      id: "rank-5",
      title: "外语热播榜",
      description: "外语分类播放量榜 · 前 30",
      template: "poster-ranked",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:r:5" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx) { return await xmLoadCategory(ctx, "5", 3, 1); }
    },
    {
      type: "widget",
      id: "cat-3",
      title: "有声书",
      description: "有声书分类综合排序 · 真实分页",
      template: "poster-grid",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:c:3" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx, input) { return await xmLoadCategory(ctx, "3", 0, xmPage(input && input.page)); }
    },
    {
      type: "widget",
      id: "cat-12",
      title: "相声评书",
      description: "相声评书分类综合排序 · 真实分页",
      template: "poster-grid",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:c:12" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx, input) { return await xmLoadCategory(ctx, "12", 0, xmPage(input && input.page)); }
    },
    {
      type: "widget",
      id: "cat-6",
      title: "儿童",
      description: "儿童分类综合排序 · 真实分页",
      template: "poster-grid",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:c:6" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx, input) { return await xmLoadCategory(ctx, "6", 0, xmPage(input && input.page)); }
    },
    {
      type: "widget",
      id: "cat-9",
      title: "历史",
      description: "历史分类综合排序 · 真实分页",
      template: "poster-grid",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:c:9" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx, input) { return await xmLoadCategory(ctx, "9", 0, xmPage(input && input.page)); }
    },
    {
      type: "widget",
      id: "cat-13",
      title: "个人成长",
      description: "个人成长分类综合排序 · 真实分页",
      template: "poster-grid",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:c:13" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx, input) { return await xmLoadCategory(ctx, "13", 0, xmPage(input && input.page)); }
    },
    {
      type: "widget",
      id: "cat-8",
      title: "商业财经",
      description: "商业财经分类综合排序 · 真实分页",
      template: "poster-grid",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:c:8" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx, input) { return await xmLoadCategory(ctx, "8", 0, xmPage(input && input.page)); }
    },
    {
      type: "widget",
      id: "cat-15",
      title: "广播剧",
      description: "广播剧分类综合排序 · 真实分页",
      template: "poster-grid",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:c:15" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx, input) { return await xmLoadCategory(ctx, "15", 0, xmPage(input && input.page)); }
    },
    {
      type: "widget",
      id: "cat-2",
      title: "音乐",
      description: "音乐分类综合排序 · 真实分页",
      template: "poster-grid",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:c:2" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx, input) { return await xmLoadCategory(ctx, "2", 0, xmPage(input && input.page)); }
    },
    {
      type: "widget",
      id: "cat-4",
      title: "娱乐",
      description: "娱乐分类综合排序 · 真实分页",
      template: "poster-grid",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:c:4" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx, input) { return await xmLoadCategory(ctx, "4", 0, xmPage(input && input.page)); }
    },
    {
      type: "widget",
      id: "cat-5",
      title: "外语",
      description: "外语分类综合排序 · 真实分页",
      template: "poster-grid",
      families: ["small", "medium", "large"],
      params: [XM_TOKEN_PARAM],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:c:5" },
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 1800 },
      load: async function (ctx, input) { return await xmLoadCategory(ctx, "5", 0, xmPage(input && input.page)); }
    },
    {
      type: "widget",
      id: "search",
      params: [XM_TOKEN_PARAM],
      title: "喜马拉雅搜索",
      description: "在参数里填关键词，把搜索结果放上首页",
      template: "poster-grid",
      families: ["small", "medium", "large"],
      headerIntent: "list",
      header: "list",
      ref: { source: "custom", id: "xm:list:all" },
      params: [{ name: "kw", title: "关键词", type: "text", default: "" }],
      placeholderData: XM_PLACEHOLDER,
      cache: { ttlSeconds: 600 },
      load: async function (ctx, input) {
        var kw = xmStr(input && input.params && input.params.kw);
        if (!kw) return { items: [] };
        return await xmDoSearch(ctx, kw, 1);
      }
    },

  /* 搜索：App 搜索页顶部 Tab */
  {
    type: "search",
    id: "main",
    title: "喜马拉雅听书",
    cache: { ttlSeconds: 300 },
    params: [XM_TOKEN_PARAM],
    search: async function (ctx, input) {
      ctx = xmCtxWithToken(ctx, input);
      var query = xmStr(input && input.query);
      if (!query) return { items: [] };
      return await xmDoSearch(ctx, query, xmPage(input && input.page));
    }
  },

  /* 全屏列表：20 个栏目（10 热播榜 + 10 分类），tabs 不联网 */
  {
    type: "list",
    id: "list",
    title: "喜马拉雅栏目",
    style: "grid",
    accepts: { sources: ["custom"] },
    cache: { ttlSeconds: 300 },
    search: { id: "main" },
    tabs: async function (ctx, input) {
      var id = xmStr(input && input.ref && input.ref.id);
      var tabs = [];
      for (var i = 0; i < XM_CATS.length; i++) tabs.push({ id: "r" + XM_CATS[i].id, title: "🔥" + XM_CATS[i].name + "热播榜" });
      for (var k = 0; k < XM_CATS.length; k++) tabs.push({ id: "c" + XM_CATS[k].id, title: XM_CATS[k].name });
      var def = "r3";
      var m = /^xm:list:(r|c):(\d+)$/.exec(id);
      if (m) def = m[1] + m[2];
      return { tabs: tabs, default: def };
    },
    load: async function (ctx, input) {
      var tab = xmStr(input && input.tab);
      var m = /^([rc])(\d+)$/.exec(tab);
      if (!m) return { items: [] };
      var sort = m[1] === "r" ? 3 : 0;
      return await xmLoadCategory(ctx, m[2], sort, xmPage(input && input.page));
    }
  },

  /* 专辑详情（含全集目录） */
  {
    type: "detail",
    id: "detail",
    title: "喜马拉雅专辑详情",
    accepts: { sources: ["custom"] },
    cache: { ttlSeconds: 300 },
    load: async function (ctx, input) { return await xmLoadDetail(xmCtxWithToken(ctx, input), input); }
  },

  /* 取流：免费集直链；登录后付费集依次试 已购 → 听时 */
  {
    type: "playback",
    id: "playback",
    title: "喜马拉雅取流",
    accepts: { sources: ["custom"] },
    cache: { ttlSeconds: 0 },
    sources: async function (ctx, input) { return await xmLoadPlayback(xmCtxWithToken(ctx, input), input); }
  }
];

definePackage({
  id: "conflux.ximalaya",
  title: "喜马拉雅听书",
  description: "喜马拉雅有声书：热播榜/分类浏览、搜索、专辑详情与全集目录；免费集直链播放，付费集可在设置粘贴登录 Cookie 走已购/听时通道",
  author: "Conflux Community",
  icon: "https://maxbo718.github.io/conflux-subscribe/icons/ximalaya.png",
  engine: 1,
  version: VERSION,
  site: "https://www.ximalaya.com",
  permissions: {
    network: [
      "https://www.ximalaya.com",
      "https://mobile.ximalaya.com",
      "https://mpaywsa.ximalaya.com"
    ]
  },
  settings: [
    {
      name: "xmToken",
      title: "登录 Cookie（可选，付费集需要）",
      type: "text",
      default: "",
      description: "粘贴含 1&_token= 的完整 Cookie，或直接填 uid&token。留空=匿名，只能播免费集/限免集"
    }
  ],
  extensions: XM_EXTENSIONS
});
