/* =============================================================================
 * js/core/qr.js — dependency-free QR Code encoder (byte mode, EC level L)
 * -----------------------------------------------------------------------------
 * Needed for affiliate share links and Binance Pay deep-links. The library is
 * offline-first, so pulling a QR service or npm package at runtime is not an
 * option — but a wrong QR is worse than none, so this is a faithful
 * implementation of ISO/IEC 18004 rather than an approximation:
 *
 *   - Reed–Solomon over GF(256) with the standard 0x11D primitive polynomial
 *   - correct interleaving of multi-block data and EC codewords
 *   - all eight data masks evaluated with the four penalty rules; lowest wins
 *   - BCH(15,5) format information and BCH(18,6) version information
 *
 * Versions 1–10 at EC level L (up to 271 bytes) — comfortably more than any
 * URL this app produces.
 *
 *   window.QRCode = {
 *     encode(text)              -> { size, modules:[[0|1]], version, mask }
 *     svg(text, size, opts)     -> SVG string | null
 *     capacity()                -> max bytes
 *   }
 * ========================================================================== */
(function () {
  'use strict';

  /* --------------------------------------------------------- GF(256) tables */
  var EXP = new Array(512), LOG = new Array(256);
  (function () {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x = (x << 1) ^ ((x & 0x80) ? 0x11D : 0);
    }
    for (var j = 255; j < 512; j++) EXP[j] = EXP[j - 255];
  })();

  function mul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  /* --------------------------------------------------- EC level L block spec
   * version -> [ totalCodewords, ecCodewordsPerBlock, [[blockCount, dataLen]] ]
   */
  var SPEC = {
    1:  [26,   7, [[1, 19]]],
    2:  [44,  10, [[1, 34]]],
    3:  [70,  15, [[1, 55]]],
    4:  [100, 20, [[1, 80]]],
    5:  [134, 26, [[1, 108]]],
    6:  [172, 18, [[2, 68]]],
    7:  [196, 20, [[2, 78]]],
    8:  [242, 24, [[2, 97]]],
    9:  [292, 30, [[2, 116]]],
    10: [346, 18, [[2, 68], [2, 69]]]
  };
  var MAX_VERSION = 10;

  function dataCapacity(version) {
    return SPEC[version][2].reduce(function (n, g) { return n + g[0] * g[1]; }, 0);
  }

  /** Byte-mode character-count indicator width. */
  function lengthBits(version) { return version < 10 ? 8 : 16; }

  function capacity() {
    return dataCapacity(MAX_VERSION) - 1 - Math.ceil(lengthBits(MAX_VERSION) / 8);
  }

  /* --------------------------------------------- alignment pattern positions */
  function alignPositions(version) {
    if (version === 1) return [];
    var size = version * 4 + 17;
    var count = Math.floor(version / 7) + 2;
    var step = Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
    var pos = [6];
    for (var p = size - 7; pos.length < count; p -= step) pos.splice(1, 0, p);
    return pos;
  }

  /* ------------------------------------------------------------ BCH encoders */
  function formatBits(ecBits, mask) {
    var data = (ecBits << 3) | mask;          // 5 bits: 2 EC + 3 mask
    var rem = data;
    for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    return ((data << 10) | (rem & 0x3FF)) ^ 0x5412;
  }

  function versionBits(version) {
    var rem = version;
    for (var i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >> 11) * 0x1F25);
    return (version << 12) | (rem & 0xFFF);
  }

  /* ------------------------------------------------------- Reed–Solomon ECC */
  function rsGenerator(degree) {
    var poly = [1];
    for (var i = 0; i < degree; i++) {
      var next = new Array(poly.length + 1).fill(0);
      for (var j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= mul(poly[j], EXP[i]);
      }
      poly = next;
    }
    return poly.slice(1);   // drop the leading 1
  }

  function rsRemainder(data, degree) {
    var gen = rsGenerator(degree);
    var rem = new Array(degree).fill(0);
    for (var i = 0; i < data.length; i++) {
      var factor = data[i] ^ rem[0];
      rem.shift();
      rem.push(0);
      for (var j = 0; j < degree; j++) rem[j] ^= mul(gen[j], factor);
    }
    return rem;
  }

  /* ------------------------------------------------------- codeword assembly */
  function buildCodewords(bytes, version) {
    var spec = SPEC[version];
    var ecLen = spec[1];
    var cap = dataCapacity(version);

    /* bit stream: mode indicator + length + payload + terminator + padding */
    var bits = [];
    function push(value, len) {
      for (var i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
    }
    push(4, 4);                                  // 0b0100 = byte mode
    push(bytes.length, lengthBits(version));
    for (var b = 0; b < bytes.length; b++) push(bytes[b], 8);

    var capBits = cap * 8;
    push(0, Math.min(4, capBits - bits.length));         // terminator
    while (bits.length % 8 !== 0) bits.push(0);          // byte align

    var data = [];
    for (var i = 0; i < bits.length; i += 8) {
      var byte = 0;
      for (var k = 0; k < 8; k++) byte = (byte << 1) | bits[i + k];
      data.push(byte);
    }
    var padBytes = [0xEC, 0x11], pi = 0;
    while (data.length < cap) data.push(padBytes[pi++ % 2]);

    /* split into blocks, append EC, then interleave */
    var dataBlocks = [], ecBlocks = [], offset = 0;
    spec[2].forEach(function (group) {
      for (var n = 0; n < group[0]; n++) {
        var block = data.slice(offset, offset + group[1]);
        offset += group[1];
        dataBlocks.push(block);
        ecBlocks.push(rsRemainder(block, ecLen));
      }
    });

    var maxData = Math.max.apply(null, dataBlocks.map(function (b) { return b.length; }));
    var out = [];
    for (var c = 0; c < maxData; c++) {
      dataBlocks.forEach(function (blk) { if (c < blk.length) out.push(blk[c]); });
    }
    for (var e = 0; e < ecLen; e++) {
      ecBlocks.forEach(function (blk) { out.push(blk[e]); });
    }
    return out;
  }

  /* --------------------------------------------------------- matrix building */
  function newMatrix(size) {
    var m = [];
    for (var y = 0; y < size; y++) m.push(new Array(size).fill(0));
    return m;
  }

  function drawFunctionPatterns(modules, isFn, version) {
    var size = modules.length;

    function set(x, y, dark) {
      modules[y][x] = dark ? 1 : 0;
      isFn[y][x] = true;
    }

    /* timing patterns */
    for (var i = 0; i < size; i++) {
      set(6, i, i % 2 === 0);
      set(i, 6, i % 2 === 0);
    }

    /* finder patterns + separators */
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (c) {
      for (var dy = -4; dy <= 4; dy++) {
        for (var dx = -4; dx <= 4; dx++) {
          var dist = Math.max(Math.abs(dx), Math.abs(dy));
          var x = c[0] + dx, y = c[1] + dy;
          if (x >= 0 && x < size && y >= 0 && y < size) {
            set(x, y, dist !== 2 && dist !== 4);
          }
        }
      }
    });

    /* alignment patterns */
    var pos = alignPositions(version);
    for (var a = 0; a < pos.length; a++) {
      for (var b = 0; b < pos.length; b++) {
        // skip the three corners occupied by finder patterns
        if ((a === 0 && b === 0) ||
            (a === 0 && b === pos.length - 1) ||
            (a === pos.length - 1 && b === 0)) continue;
        for (var dy2 = -2; dy2 <= 2; dy2++) {
          for (var dx2 = -2; dx2 <= 2; dx2++) {
            set(pos[a] + dx2, pos[b] + dy2,
                Math.max(Math.abs(dx2), Math.abs(dy2)) !== 1);
          }
        }
      }
    }

    /* Reserve the format-information areas; real values are written later.
       The first copy is 9 modules on each axis around the top-left finder;
       the two halves of the second copy are 8 modules each. Reserving one
       module too many here silently steals data cells, so the counts differ
       on purpose. */
    for (var f = 0; f <= 8; f++) {
      if (f === 6) continue;      // row 6 / column 6 belong to the timing patterns
      set(8, f, false);
      set(f, 8, false);
    }
    for (var g = 0; g < 8; g++) {
      set(size - 1 - g, 8, false);
      set(8, size - 8 + g, false);
    }

    /* version information (version 7 and up) */
    if (version >= 7) {
      var vb = versionBits(version);
      for (var v = 0; v < 18; v++) {
        var bit = (vb >>> v) & 1;
        var aa = size - 11 + (v % 3), bb = Math.floor(v / 3);
        set(aa, bb, bit);
        set(bb, aa, bit);
      }
    }
  }

  function drawFormatBits(modules, isFn, mask) {
    var size = modules.length;
    var bits = formatBits(0x01, mask);   // 0b01 = EC level L

    function set(x, y, dark) { modules[y][x] = dark ? 1 : 0; isFn[y][x] = true; }
    function bit(i) { return (bits >>> i) & 1; }

    /* first copy — around the top-left finder */
    for (var i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (var j = 9; j < 15; j++) set(14 - j, 8, bit(j));

    /* second copy — split across the other two finders */
    for (var k = 0; k < 8; k++) set(size - 1 - k, 8, bit(k));
    for (var n = 8; n < 15; n++) set(8, size - 15 + n, bit(n));

    set(8, size - 8, true);   // always-dark module
  }

  function drawCodewords(modules, isFn, codewords) {
    var size = modules.length;
    var i = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;                 // skip the vertical timing column
      for (var vert = 0; vert < size; vert++) {
        for (var j = 0; j < 2; j++) {
          var x = right - j;
          var upward = ((right + 1) & 2) === 0;
          var y = upward ? size - 1 - vert : vert;
          if (!isFn[y][x] && i < codewords.length * 8) {
            modules[y][x] = (codewords[i >>> 3] >>> (7 - (i & 7))) & 1;
            i++;
          }
        }
      }
    }
    return i;
  }

  /* ------------------------------------------------------------------ masking */
  function maskBit(mask, x, y) {
    switch (mask) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
      case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
      case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
      case 7: return ((((x + y) % 2) + ((x * y) % 3)) % 2) === 0;
    }
    return false;
  }

  function applyMask(modules, isFn, mask) {
    var size = modules.length;
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        if (!isFn[y][x] && maskBit(mask, x, y)) modules[y][x] ^= 1;
      }
    }
  }

  /* ------------------------------------------------------- penalty scoring */
  var N1 = 3, N2 = 3, N3 = 40, N4 = 10;

  function penalty(modules) {
    var size = modules.length, result = 0, x, y;

    function countPatterns(hist) {
      var n = hist[1];
      var core = n > 0 && hist[2] === n && hist[3] === n * 3 &&
                 hist[4] === n && hist[5] === n;
      return (core && hist[0] >= n * 4 && hist[6] >= n ? 1 : 0) +
             (core && hist[6] >= n * 4 && hist[0] >= n ? 1 : 0);
    }
    function addHistory(run, hist) {
      if (hist[0] === 0) run += size;      // light border before the first run
      hist.pop();
      hist.unshift(run);
    }
    function terminate(color, run, hist) {
      if (color) { addHistory(run, hist); run = 0; }
      run += size;                          // light border after the final run
      addHistory(run, hist);
      return countPatterns(hist);
    }

    /* rule 1 + rule 3 — rows */
    for (y = 0; y < size; y++) {
      var hist = [0, 0, 0, 0, 0, 0, 0], color = 0, run = 0;
      for (x = 0; x < size; x++) {
        if (modules[y][x] === color) {
          run++;
          if (run === 5) result += N1;
          else if (run > 5) result++;
        } else {
          addHistory(run, hist);
          if (!color) result += countPatterns(hist) * N3;
          color = modules[y][x];
          run = 1;
        }
      }
      result += terminate(color, run, hist) * N3;
    }
    /* rule 1 + rule 3 — columns */
    for (x = 0; x < size; x++) {
      var histC = [0, 0, 0, 0, 0, 0, 0], colorC = 0, runC = 0;
      for (y = 0; y < size; y++) {
        if (modules[y][x] === colorC) {
          runC++;
          if (runC === 5) result += N1;
          else if (runC > 5) result++;
        } else {
          addHistory(runC, histC);
          if (!colorC) result += countPatterns(histC) * N3;
          colorC = modules[y][x];
          runC = 1;
        }
      }
      result += terminate(colorC, runC, histC) * N3;
    }

    /* rule 2 — 2x2 blocks of one colour */
    for (y = 0; y < size - 1; y++) {
      for (x = 0; x < size - 1; x++) {
        var c = modules[y][x];
        if (c === modules[y][x + 1] && c === modules[y + 1][x] &&
            c === modules[y + 1][x + 1]) result += N2;
      }
    }

    /* rule 4 — global dark/light balance */
    var dark = 0;
    for (y = 0; y < size; y++) for (x = 0; x < size; x++) dark += modules[y][x];
    var total = size * size;
    var k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    result += k * N4;

    return result;
  }

  /* ------------------------------------------------------------------ encode */
  function encode(text, opts) {
    opts = opts || {};
    var bytes = toUtf8(text);

    /* smallest version that fits */
    var version = 0;
    for (var v = 1; v <= MAX_VERSION; v++) {
      var need = 4 + lengthBits(v) + bytes.length * 8;
      if (dataCapacity(v) * 8 >= need) { version = v; break; }
    }
    if (!version) return null;

    var codewords = buildCodewords(bytes, version);
    var size = version * 4 + 17;

    var best = null;
    var masks = opts.mask != null ? [opts.mask] : [0, 1, 2, 3, 4, 5, 6, 7];
    for (var mi = 0; mi < masks.length; mi++) {
      var mask = masks[mi];
      var modules = newMatrix(size);
      var isFn = [];
      for (var r = 0; r < size; r++) isFn.push(new Array(size).fill(false));

      drawFunctionPatterns(modules, isFn, version);
      drawCodewords(modules, isFn, codewords);
      drawFormatBits(modules, isFn, mask);
      applyMask(modules, isFn, mask);

      var score = penalty(modules);
      if (!best || score < best.score) {
        best = { score: score, modules: modules, mask: mask };
      }
    }

    return { size: size, modules: best.modules, version: version, mask: best.mask };
  }

  function toUtf8(text) {
    if (typeof TextEncoder !== 'undefined') {
      return Array.from(new TextEncoder().encode(String(text)));
    }
    var s = unescape(encodeURIComponent(String(text))), out = [];
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }

  /* --------------------------------------------------------------------- SVG */
  function svg(text, pixels, opts) {
    opts = opts || {};
    var enc;
    try { enc = encode(text, opts); } catch (e) { enc = null; }
    if (!enc) return null;

    var quiet = opts.quiet != null ? opts.quiet : 4;
    var total = enc.size + quiet * 2;
    var px = pixels || 220;
    var fg = opts.fg || 'currentColor';
    var bg = opts.bg || 'transparent';

    var path = '';
    for (var y = 0; y < enc.size; y++) {
      var run = 0;
      for (var x = 0; x <= enc.size; x++) {
        if (x < enc.size && enc.modules[y][x]) { run++; continue; }
        if (run) {
          path += 'M' + (x - run + quiet) + ' ' + (y + quiet) + 'h' + run + 'v1h-' + run + 'z';
          run = 0;
        }
      }
    }

    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + px + '" height="' + px +
      '" viewBox="0 0 ' + total + ' ' + total +
      '" shape-rendering="crispEdges" role="img" aria-label="' +
      (opts.label || 'QR code') + '">' +
      (bg !== 'transparent'
        ? '<rect width="' + total + '" height="' + total + '" fill="' + bg + '"/>' : '') +
      '<path d="' + path + '" fill="' + fg + '"/></svg>';
  }

  window.QRCode = {
    encode: encode,
    svg: svg,
    capacity: capacity,
    maxVersion: MAX_VERSION
  };
})();
