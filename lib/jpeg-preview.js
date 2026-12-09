/**
 * dsh-nai-imagegen — lightweight JPEG preview generator (zero external dependencies).
 *
 * NovelAI outputs lossless PNGs (typically 1.5–4 MB each with embedded generation
 * metadata). Keeping the original PNG intact on disk is essential for saving
 * lossless art, `nai_read_image`, img2img and inpaint — but embedding multi-MB
 * PNGs directly into chat transcripts (Antigravity / DSH) or scrolling dozens of
 * them in the gallery wall inflates memory and slows down rendering.
 *
 * This module writes companion JPEG previews under `<outputDir>/previews/<stem>.jpg`
 * (typically 100–200 KB, ~90–95% smaller) using:
 *   1. Host `sharp` when present (e.g. DSH desktop / DSH Go), OR
 *   2. A built-in, standards-compliant pure-JS PNG decoder + Baseline 4:2:0 DCT
 *      JPEG encoder (using only Node's built-in `node:zlib`), so Antigravity and
 *      standalone Node installs work out of the box with zero npm dependencies.
 */
import { createRequire } from 'node:module'
import { mkdir, readFile, stat, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { atomicWriteFile } from './json-store.js'

export const PREVIEW_DIR_NAME = 'previews'
export const DEFAULT_PREVIEW_QUALITY = 82
export const DEFAULT_PREVIEW_MAX_EDGE = 1280

const MAX_INFLATE_BYTES = 128 * 1024 * 1024

/** Deduplicate concurrent lazy preview generation per target file. */
const inFlight = new Map()

let sharpModule
let sharpResolved = false

function loadSharp() {
  if (sharpResolved) return sharpModule
  sharpResolved = true
  const bases = []
  if (typeof process.argv[1] === 'string' && process.argv[1] !== '') bases.push(process.argv[1])
  bases.push('/opt/dsh/package.json')
  for (const base of bases) {
    try {
      sharpModule = createRequire(base)('sharp')
      return sharpModule
    } catch {
      // try next base
    }
  }
  sharpModule = null
  return null
}

/**
 * Compute the companion JPEG preview path for a rendered PNG inside `outputDir`.
 * Stored in `<outputDir>/previews/<stem>.jpg` (no leading dot so OS/app viewers
 * never hide it, and a subdirectory so flat PNG listings in `outputDir` ignore it).
 */
export function previewPathFor(outputDir, pngName) {
  const safe = basename(String(pngName ?? ''))
  if (!/\.png$/i.test(safe)) return null
  const stem = safe.replace(/\.png$/i, '')
  return join(outputDir, PREVIEW_DIR_NAME, `${stem}.jpg`)
}

/** Best-effort removal of a companion preview JPEG when its PNG is deleted/pruned. */
export async function removePreviewFor(outputDir, pngName) {
  const target = previewPathFor(outputDir, pngName)
  if (!target) return
  try {
    await unlink(target)
  } catch {
    // ignore missing preview
  }
}

// ------------------------------------------------------------ Pure-JS PNG --

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function paethPredictor(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

/**
 * Decode a standard non-interlaced PNG buffer into a flat 8-bit RGB Uint8Array.
 * Supports color types 0 (Gray), 2 (RGB), 3 (Indexed/PLTE), 4 (Gray+Alpha), 6 (RGBA),
 * bit depths 8 and 16. Returns `null` for unsupported/interlaced PNGs.
 */
export function decodePngToRgb(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33) return null
  if (!buf.subarray(0, 8).equals(PNG_SIG)) return null

  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = -1
  let interlace = 0
  let palette = null
  let trns = null
  const idatChunks = []

  let offset = 8
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset)
    const type = buf.toString('ascii', offset + 4, offset + 8)
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > buf.length) break
    if (type === 'IHDR' && length >= 13) {
      width = buf.readUInt32BE(dataStart)
      height = buf.readUInt32BE(dataStart + 4)
      bitDepth = buf[dataStart + 8]
      colorType = buf[dataStart + 9]
      const compression = buf[dataStart + 10]
      const filter = buf[dataStart + 11]
      interlace = buf[dataStart + 12]
      if (compression !== 0 || filter !== 0 || interlace !== 0) return null
    } else if (type === 'PLTE') {
      palette = buf.subarray(dataStart, dataEnd)
    } else if (type === 'tRNS') {
      trns = buf.subarray(dataStart, dataEnd)
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd))
    } else if (type === 'IEND') {
      break
    }
    offset = dataEnd + 4
  }

  if (width <= 0 || height <= 0 || idatChunks.length === 0) return null
  if (bitDepth !== 8 && bitDepth !== 16) return null
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0
  if (channels === 0) return null
  if (colorType === 3 && (!palette || bitDepth !== 8)) return null

  const bytesPerChannel = bitDepth === 16 ? 2 : 1
  const bpp = channels * bytesPerChannel
  const stride = width * bpp
  const expectedLen = (stride + 1) * height
  if (expectedLen > MAX_INFLATE_BYTES) return null

  const raw = inflateSync(Buffer.concat(idatChunks), { maxOutputLength: MAX_INFLATE_BYTES })
  if (raw.length < expectedLen) return null

  const prev = new Uint8Array(stride)
  const curr = new Uint8Array(stride)
  const rgb = new Uint8Array(width * height * 3)

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1)
    const filterType = raw[rowStart]
    for (let x = 0; x < stride; x += 1) {
      const sample = raw[rowStart + 1 + x]
      const left = x >= bpp ? curr[x - bpp] : 0
      const up = prev[x]
      const upLeft = x >= bpp ? prev[x - bpp] : 0
      let val
      if (filterType === 0) val = sample
      else if (filterType === 1) val = (sample + left) & 0xff
      else if (filterType === 2) val = (sample + up) & 0xff
      else if (filterType === 3) val = (sample + ((left + up) >> 1)) & 0xff
      else if (filterType === 4) val = (sample + paethPredictor(left, up, upLeft)) & 0xff
      else return null
      curr[x] = val
    }

    const outRow = y * width * 3
    if (colorType === 2 && bytesPerChannel === 1) {
      rgb.set(curr, outRow)
    } else if (colorType === 6 && bytesPerChannel === 1) {
      for (let x = 0, si = 0, di = outRow; x < width; x += 1, si += 4, di += 3) {
        const a = curr[si + 3]
        if (a === 255) {
          rgb[di] = curr[si]
          rgb[di + 1] = curr[si + 1]
          rgb[di + 2] = curr[si + 2]
        } else if (a === 0) {
          rgb[di] = 255
          rgb[di + 1] = 255
          rgb[di + 2] = 255
        } else {
          const inv = 255 - a
          rgb[di] = (curr[si] * a + 255 * inv + 127) / 255
          rgb[di + 1] = (curr[si + 1] * a + 255 * inv + 127) / 255
          rgb[di + 2] = (curr[si + 2] * a + 255 * inv + 127) / 255
        }
      }
    } else if (colorType === 2 && bytesPerChannel === 2) {
      for (let x = 0, si = 0, di = outRow; x < width; x += 1, si += 6, di += 3) {
        rgb[di] = curr[si]
        rgb[di + 1] = curr[si + 2]
        rgb[di + 2] = curr[si + 4]
      }
    } else if (colorType === 6 && bytesPerChannel === 2) {
      for (let x = 0, si = 0, di = outRow; x < width; x += 1, si += 8, di += 3) {
        const a = curr[si + 6]
        const inv = 255 - a
        rgb[di] = (curr[si] * a + 255 * inv + 127) / 255
        rgb[di + 1] = (curr[si + 2] * a + 255 * inv + 127) / 255
        rgb[di + 2] = (curr[si + 4] * a + 255 * inv + 127) / 255
      }
    } else if (colorType === 0) {
      for (let x = 0, di = outRow; x < width; x += 1, di += 3) {
        const g = curr[x * bytesPerChannel]
        rgb[di] = g
        rgb[di + 1] = g
        rgb[di + 2] = g
      }
    } else if (colorType === 4) {
      for (let x = 0, di = outRow; x < width; x += 1, di += 3) {
        const g = curr[x * bpp]
        const a = curr[x * bpp + bytesPerChannel]
        const v = (g * a + 255 * (255 - a) + 127) / 255
        rgb[di] = v
        rgb[di + 1] = v
        rgb[di + 2] = v
      }
    } else if (colorType === 3) {
      for (let x = 0, di = outRow; x < width; x += 1, di += 3) {
        const idx = curr[x]
        const pOff = idx * 3
        const r = pOff + 2 < palette.length ? palette[pOff] : 0
        const g = pOff + 2 < palette.length ? palette[pOff + 1] : 0
        const b = pOff + 2 < palette.length ? palette[pOff + 2] : 0
        const a = trns && idx < trns.length ? trns[idx] : 255
        if (a === 255) {
          rgb[di] = r
          rgb[di + 1] = g
          rgb[di + 2] = b
        } else {
          const inv = 255 - a
          rgb[di] = (r * a + 255 * inv + 127) / 255
          rgb[di + 1] = (g * a + 255 * inv + 127) / 255
          rgb[di + 2] = (b * a + 255 * inv + 127) / 255
        }
      }
    }
    prev.set(curr)
  }

  return { width, height, rgb }
}

/** Downscale RGB buffer with bilinear sampling when either edge exceeds `maxEdge`. */
function downscaleRgb(rgb, width, height, maxEdge) {
  if (!maxEdge || maxEdge <= 0 || (width <= maxEdge && height <= maxEdge)) {
    return { width, height, rgb }
  }
  const scale = maxEdge / Math.max(width, height)
  const dstW = Math.max(1, Math.round(width * scale))
  const dstH = Math.max(1, Math.round(height * scale))
  const out = new Uint8Array(dstW * dstH * 3)
  const xRatio = width / dstW
  const yRatio = height / dstH

  for (let dy = 0; dy < dstH; dy += 1) {
    const sy = (dy + 0.5) * yRatio - 0.5
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(sy)))
    const y1 = Math.min(height - 1, y0 + 1)
    const fy = Math.max(0, sy - y0)
    const iy = 1 - fy
    const row0 = y0 * width * 3
    const row1 = y1 * width * 3
    const dstRow = dy * dstW * 3

    for (let dx = 0; dx < dstW; dx += 1) {
      const sx = (dx + 0.5) * xRatio - 0.5
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(sx)))
      const x1 = Math.min(width - 1, x0 + 1)
      const fx = Math.max(0, sx - x0)
      const ix = 1 - fx
      const w00 = ix * iy
      const w10 = fx * iy
      const w01 = ix * fy
      const w11 = fx * fy
      const p00 = row0 + x0 * 3
      const p10 = row0 + x1 * 3
      const p01 = row1 + x0 * 3
      const p11 = row1 + x1 * 3
      const di = dstRow + dx * 3
      out[di] = Math.round(rgb[p00] * w00 + rgb[p10] * w10 + rgb[p01] * w01 + rgb[p11] * w11)
      out[di + 1] = Math.round(rgb[p00 + 1] * w00 + rgb[p10 + 1] * w10 + rgb[p01 + 1] * w01 + rgb[p11 + 1] * w11)
      out[di + 2] = Math.round(rgb[p00 + 2] * w00 + rgb[p10 + 2] * w10 + rgb[p01 + 2] * w01 + rgb[p11 + 2] * w11)
    }
  }
  return { width: dstW, height: dstH, rgb: out }
}

// -------------------------------------------------- Pure-JS Baseline JPEG --

const ZIGZAG = new Uint8Array([
  0, 1, 5, 6, 14, 15, 27, 28,
  2, 4, 7, 13, 16, 26, 29, 42,
  3, 8, 12, 17, 25, 30, 41, 43,
  9, 11, 18, 24, 31, 40, 44, 53,
  10, 19, 23, 32, 39, 45, 52, 54,
  20, 22, 33, 38, 46, 51, 55, 60,
  21, 34, 37, 47, 50, 56, 59, 61,
  35, 36, 48, 49, 57, 58, 62, 63
])

const STD_Y_QUANT = new Uint8Array([
  16, 11, 10, 16, 24, 40, 51, 61,
  12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77,
  24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99
])

const STD_UV_QUANT = new Uint8Array([
  17, 18, 24, 47, 99, 99, 99, 99,
  18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99
])

// Standard ITU-T T.81 Annex K Huffman tables
const STD_DC_LUM_NRCODES = [0, 0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0]
const STD_DC_LUM_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
const STD_DC_CHR_NRCODES = [0, 0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0]
const STD_DC_CHR_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]

const STD_AC_LUM_NRCODES = [0, 0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d]
const STD_AC_LUM_VALUES = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
  0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa
]

const STD_AC_CHR_NRCODES = [0, 0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77]
const STD_AC_CHR_VALUES = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71,
  0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
  0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
  0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
  0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
  0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
  0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
  0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
  0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
  0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa
]

const AAN_SCALE = [1.0, 1.387039845, 1.306562965, 1.175875602, 1.0, 0.785694958, 0.5411961, 0.275899379]

function buildHuffTable(nrcodes, values) {
  const codes = new Int32Array(256)
  const lengths = new Uint8Array(256)
  let k = 0
  let code = 0
  for (let len = 1; len <= 16; len += 1) {
    for (let j = 1; j <= nrcodes[len]; j += 1) {
      const sym = values[k++]
      codes[sym] = code
      lengths[sym] = len
      code += 1
    }
    code <<= 1
  }
  return { codes, lengths }
}

const Y_DC_HT = buildHuffTable(STD_DC_LUM_NRCODES, STD_DC_LUM_VALUES)
const UV_DC_HT = buildHuffTable(STD_DC_CHR_NRCODES, STD_DC_CHR_VALUES)
const Y_AC_HT = buildHuffTable(STD_AC_LUM_NRCODES, STD_AC_LUM_VALUES)
const UV_AC_HT = buildHuffTable(STD_AC_CHR_NRCODES, STD_AC_CHR_VALUES)

// Precomputed category & bitcode lookup for signed coefficients [-2047, 2047]
const BIT_CAT = new Uint8Array(4096)
const BIT_VAL = new Uint16Array(4096)
for (let v = -2047; v <= 2047; v += 1) {
  let abs = v < 0 ? -v : v
  let cat = 0
  while (abs > 0) {
    cat += 1
    abs >>= 1
  }
  BIT_CAT[v + 2048] = cat
  BIT_VAL[v + 2048] = v < 0 ? v + ((1 << cat) - 1) : v
}

function buildQuantTables(quality) {
  const q = Math.min(100, Math.max(1, Math.round(quality)))
  const sf = q < 50 ? Math.floor(5000 / q) : 200 - q * 2
  const yTable = new Uint8Array(64)
  const uvTable = new Uint8Array(64)
  const fdtblY = new Float64Array(64)
  const fdtblUV = new Float64Array(64)

  for (let i = 0; i < 64; i += 1) {
    let t = Math.floor((STD_Y_QUANT[i] * sf + 50) / 100)
    yTable[ZIGZAG[i]] = Math.min(255, Math.max(1, t))
    t = Math.floor((STD_UV_QUANT[i] * sf + 50) / 100)
    uvTable[ZIGZAG[i]] = Math.min(255, Math.max(1, t))
  }
  let idx = 0
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const denom = AAN_SCALE[row] * AAN_SCALE[col] * 8
      fdtblY[idx] = 1.0 / (yTable[ZIGZAG[idx]] * denom)
      fdtblUV[idx] = 1.0 / (uvTable[ZIGZAG[idx]] * denom)
      idx += 1
    }
  }
  return { yTable, uvTable, fdtblY, fdtblUV }
}

/** In-place AA&N 8x8 FDCT + quantization into zigzag order `out`. */
function fdctQuant(data, fdtbl, out) {
  // Pass 1: rows
  for (let off = 0; off < 64; off += 8) {
    const tmp0 = data[off] + data[off + 7]
    const tmp7 = data[off] - data[off + 7]
    const tmp1 = data[off + 1] + data[off + 6]
    const tmp6 = data[off + 1] - data[off + 6]
    const tmp2 = data[off + 2] + data[off + 5]
    const tmp5 = data[off + 2] - data[off + 5]
    const tmp3 = data[off + 3] + data[off + 4]
    const tmp4 = data[off + 3] - data[off + 4]

    const tmp10 = tmp0 + tmp3
    const tmp13 = tmp0 - tmp3
    const tmp11 = tmp1 + tmp2
    const tmp12 = tmp1 - tmp2

    data[off] = tmp10 + tmp11
    data[off + 4] = tmp10 - tmp11

    const z1 = (tmp12 + tmp13) * 0.707106781
    data[off + 2] = tmp13 + z1
    data[off + 6] = tmp13 - z1

    const tmp10b = tmp4 + tmp5
    const tmp11b = tmp5 + tmp6
    const tmp12b = tmp6 + tmp7

    const z5 = (tmp10b - tmp12b) * 0.382683433
    const z2 = 0.5411961 * tmp10b + z5
    const z4 = 1.306562965 * tmp12b + z5
    const z3 = tmp11b * 0.707106781

    const z11 = tmp7 + z3
    const z13 = tmp7 - z3
    data[off + 5] = z13 + z2
    data[off + 3] = z13 - z2
    data[off + 1] = z11 + z4
    data[off + 7] = z11 - z4
  }
  // Pass 2: columns
  for (let col = 0; col < 8; col += 1) {
    const tmp0 = data[col] + data[col + 56]
    const tmp7 = data[col] - data[col + 56]
    const tmp1 = data[col + 8] + data[col + 48]
    const tmp6 = data[col + 8] - data[col + 48]
    const tmp2 = data[col + 16] + data[col + 40]
    const tmp5 = data[col + 16] - data[col + 40]
    const tmp3 = data[col + 24] + data[col + 32]
    const tmp4 = data[col + 24] - data[col + 32]

    const tmp10 = tmp0 + tmp3
    const tmp13 = tmp0 - tmp3
    const tmp11 = tmp1 + tmp2
    const tmp12 = tmp1 - tmp2

    data[col] = tmp10 + tmp11
    data[col + 32] = tmp10 - tmp11

    const z1 = (tmp12 + tmp13) * 0.707106781
    data[col + 16] = tmp13 + z1
    data[col + 48] = tmp13 - z1

    const tmp10b = tmp4 + tmp5
    const tmp11b = tmp5 + tmp6
    const tmp12b = tmp6 + tmp7

    const z5 = (tmp10b - tmp12b) * 0.382683433
    const z2 = 0.5411961 * tmp10b + z5
    const z4 = 1.306562965 * tmp12b + z5
    const z3 = tmp11b * 0.707106781

    const z11 = tmp7 + z3
    const z13 = tmp7 - z3
    data[col + 40] = z13 + z2
    data[col + 24] = z13 - z2
    data[col + 8] = z11 + z4
    data[col + 56] = z11 - z4
  }
  // Quantize + zigzag
  for (let i = 0; i < 64; i += 1) {
    const v = data[i] * fdtbl[i]
    out[ZIGZAG[i]] = v > 0 ? Math.floor(v + 0.5) : Math.ceil(v - 0.5)
  }
}

/**
 * Encode an 8-bit RGB Uint8Array into a Baseline 4:2:0 JFIF JPEG Buffer.
 */
export function encodeRgbToJpeg(rgb, width, height, quality = DEFAULT_PREVIEW_QUALITY) {
  const { yTable, uvTable, fdtblY, fdtblUV } = buildQuantTables(quality)

  let capacity = Math.max(4096, Math.ceil((width * height) / 2))
  let outBuf = Buffer.allocUnsafe(capacity)
  let pos = 0

  function ensureSpace(extra) {
    if (pos + extra <= capacity) return
    capacity = Math.max(capacity * 2, pos + extra + 4096)
    const next = Buffer.allocUnsafe(capacity)
    outBuf.copy(next, 0, 0, pos)
    outBuf = next
  }

  function writeByte(b) {
    ensureSpace(1)
    outBuf[pos++] = b & 0xff
  }

  function writeWord(w) {
    ensureSpace(2)
    outBuf[pos++] = (w >> 8) & 0xff
    outBuf[pos++] = w & 0xff
  }

  function writeBytes(arr) {
    ensureSpace(arr.length)
    for (let i = 0; i < arr.length; i += 1) outBuf[pos++] = arr[i]
  }

  // SOI
  writeWord(0xffd8)
  // APP0 (JFIF 1.01)
  writeWord(0xffe0)
  writeWord(16)
  writeBytes([0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0])
  // DQT (Y + UV)
  writeWord(0xffdb)
  writeWord(132)
  writeByte(0)
  writeBytes(yTable)
  writeByte(1)
  writeBytes(uvTable)
  // SOF0 (Baseline DCT, 4:2:0 subsampling: Y=2x2, Cb=1x1, Cr=1x1)
  writeWord(0xffc0)
  writeWord(17)
  writeByte(8)
  writeWord(height)
  writeWord(width)
  writeByte(3)
  writeBytes([1, 0x22, 0]) // Y: H=2, V=2, Q=0
  writeBytes([2, 0x11, 1]) // Cb: H=1, V=1, Q=1
  writeBytes([3, 0x11, 1]) // Cr: H=1, V=1, Q=1
  // DHT (4 tables)
  const writeDht = (tableInfo, nrcodes, values) => {
    writeWord(0xffc4)
    writeWord(2 + 1 + 16 + values.length)
    writeByte(tableInfo)
    for (let i = 1; i <= 16; i += 1) writeByte(nrcodes[i])
    writeBytes(values)
  }
  writeDht(0x00, STD_DC_LUM_NRCODES, STD_DC_LUM_VALUES)
  writeDht(0x10, STD_AC_LUM_NRCODES, STD_AC_LUM_VALUES)
  writeDht(0x01, STD_DC_CHR_NRCODES, STD_DC_CHR_VALUES)
  writeDht(0x11, STD_AC_CHR_NRCODES, STD_AC_CHR_VALUES)
  // SOS
  writeWord(0xffda)
  writeWord(12)
  writeByte(3)
  writeBytes([1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0])

  // Entropy bit writer with 0xFF byte stuffing
  let bitBuf = 0
  let bitCount = 0

  function writeBits(bits, count) {
    bitBuf = (bitBuf << count) | (bits & ((1 << count) - 1))
    bitCount += count
    while (bitCount >= 8) {
      bitCount -= 8
      const byte = (bitBuf >> bitCount) & 0xff
      ensureSpace(2)
      outBuf[pos++] = byte
      if (byte === 0xff) outBuf[pos++] = 0x00
    }
  }

  function flushBits() {
    if (bitCount > 0) {
      writeBits((1 << (8 - bitCount)) - 1, 8 - bitCount)
    }
  }

  const du = new Int32Array(64)
  const yBlock = new Float64Array(64)
  const cbBlock = new Float64Array(64)
  const crBlock = new Float64Array(64)

  function encodeBlock(block, fdtbl, prevDC, dcHt, acHt) {
    fdctQuant(block, fdtbl, du)
    const diff = du[0] - prevDC
    const clampedDiff = Math.max(-2047, Math.min(2047, diff))
    const dcCat = BIT_CAT[clampedDiff + 2048]
    writeBits(dcHt.codes[dcCat], dcHt.lengths[dcCat])
    if (dcCat > 0) writeBits(BIT_VAL[clampedDiff + 2048], dcCat)

    let end0 = 63
    while (end0 > 0 && du[end0] === 0) end0 -= 1
    if (end0 === 0) {
      writeBits(acHt.codes[0x00], acHt.lengths[0x00]) // EOB
      return du[0]
    }
    let i = 1
    while (i <= end0) {
      const start = i
      while (du[i] === 0 && i <= end0) i += 1
      let zeros = i - start
      while (zeros >= 16) {
        writeBits(acHt.codes[0xf0], acHt.lengths[0xf0]) // ZRL
        zeros -= 16
      }
      const val = Math.max(-2047, Math.min(2047, du[i]))
      const acCat = BIT_CAT[val + 2048]
      const sym = (zeros << 4) | acCat
      writeBits(acHt.codes[sym], acHt.lengths[sym])
      writeBits(BIT_VAL[val + 2048], acCat)
      i += 1
    }
    if (end0 !== 63) {
      writeBits(acHt.codes[0x00], acHt.lengths[0x00]) // EOB
    }
    return du[0]
  }

  let dcY = 0
  let dcCb = 0
  let dcCr = 0
  const maxX = width - 1
  const maxY = height - 1
  const rowStride = width * 3

  // Process 16x16 MCUs (4:2:0)
  for (let mcuY = 0; mcuY < height; mcuY += 16) {
    for (let mcuX = 0; mcuX < width; mcuX += 16) {
      // 4 luminance 8x8 blocks: (0,0), (8,0), (0,8), (8,8)
      for (let by = 0; by < 16; by += 8) {
        for (let bx = 0; bx < 16; bx += 8) {
          let bi = 0
          for (let dy = 0; dy < 8; dy += 1) {
            const py = Math.min(maxY, mcuY + by + dy) * rowStride
            for (let dx = 0; dx < 8; dx += 1) {
              const px = py + Math.min(maxX, mcuX + bx + dx) * 3
              const r = rgb[px]
              const g = rgb[px + 1]
              const b = rgb[px + 2]
              yBlock[bi++] = 0.299 * r + 0.587 * g + 0.114 * b - 128
            }
          }
          dcY = encodeBlock(yBlock, fdtblY, dcY, Y_DC_HT, Y_AC_HT)
        }
      }
      // 2x2 averaged Cb and Cr 8x8 blocks
      let ci = 0
      for (let dy = 0; dy < 16; dy += 2) {
        const y0 = Math.min(maxY, mcuY + dy) * rowStride
        const y1 = Math.min(maxY, mcuY + dy + 1) * rowStride
        for (let dx = 0; dx < 16; dx += 2) {
          const x0 = Math.min(maxX, mcuX + dx) * 3
          const x1 = Math.min(maxX, mcuX + dx + 1) * 3
          const r = (rgb[y0 + x0] + rgb[y0 + x1] + rgb[y1 + x0] + rgb[y1 + x1]) * 0.25
          const g = (rgb[y0 + x0 + 1] + rgb[y0 + x1 + 1] + rgb[y1 + x0 + 1] + rgb[y1 + x1 + 1]) * 0.25
          const b = (rgb[y0 + x0 + 2] + rgb[y0 + x1 + 2] + rgb[y1 + x0 + 2] + rgb[y1 + x1 + 2]) * 0.25
          cbBlock[ci] = -0.168736 * r - 0.331264 * g + 0.5 * b
          crBlock[ci] = 0.5 * r - 0.418688 * g - 0.081312 * b
          ci += 1
        }
      }
      dcCb = encodeBlock(cbBlock, fdtblUV, dcCb, UV_DC_HT, UV_AC_HT)
      dcCr = encodeBlock(crBlock, fdtblUV, dcCr, UV_DC_HT, UV_AC_HT)
    }
  }

  flushBits()
  // EOI
  writeWord(0xffd9)
  return outBuf.subarray(0, pos)
}

/**
 * Convert a PNG buffer into a compressed JPEG buffer.
 * Uses host `sharp` when available, otherwise falls back to the built-in pure-JS encoder.
 */
export async function pngToJpegBuffer(pngBuf, options = {}) {
  const quality = Math.min(95, Math.max(40, Math.round(Number(options.quality) || DEFAULT_PREVIEW_QUALITY)))
  const rawMaxEdge = options.maxEdge === undefined ? DEFAULT_PREVIEW_MAX_EDGE : Number(options.maxEdge)
  const maxEdge = Number.isFinite(rawMaxEdge) && rawMaxEdge > 0 ? Math.min(4096, Math.max(256, Math.round(rawMaxEdge))) : 0

  const sharp = loadSharp()
  if (sharp !== null) {
    try {
      let pipeline = sharp(pngBuf)
      if (maxEdge > 0) {
        pipeline = pipeline.resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
      }
      return await pipeline.flatten({ background: '#ffffff' }).jpeg({ quality }).toBuffer()
    } catch {
      // fall through to built-in pure-JS encoder
    }
  }

  const decoded = decodePngToRgb(pngBuf)
  if (!decoded) return null
  const resized = downscaleRgb(decoded.rgb, decoded.width, decoded.height, maxEdge)
  return encodeRgbToJpeg(resized.rgb, resized.width, resized.height, quality)
}

/**
 * Ensure a compressed JPEG preview exists for a PNG in `outputDir`.
 * Returns `{ previewFile, previewBytes }` or `null` if generation fails.
 */
export async function ensureJpegPreview({ outputDir, pngName, pngBytes = null, quality = DEFAULT_PREVIEW_QUALITY, maxEdge = DEFAULT_PREVIEW_MAX_EDGE }) {
  const target = previewPathFor(outputDir, pngName)
  if (!target) return null
  try {
    const existing = await stat(target)
    if (existing.isFile() && existing.size > 0) {
      return { previewFile: target, previewBytes: existing.size }
    }
  } catch {
    // not created yet
  }
  if (inFlight.has(target)) return inFlight.get(target)
  const task = (async () => {
    try {
      const sourceBuf = Buffer.isBuffer(pngBytes) ? pngBytes : await readFile(join(outputDir, basename(pngName)))
      const jpg = await pngToJpegBuffer(sourceBuf, { quality, maxEdge })
      if (!jpg || jpg.length === 0) return null
      await mkdir(join(outputDir, PREVIEW_DIR_NAME), { recursive: true })
      await atomicWriteFile(target, jpg)
      return { previewFile: target, previewBytes: jpg.length }
    } catch {
      return null
    } finally {
      inFlight.delete(target)
    }
  })()
  inFlight.set(target, task)
  return task
}
