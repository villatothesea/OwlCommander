import { deflateRawSync, inflateRawSync } from "zlib";
import type { ArchiveMemberEntry } from "./types";

/**
 * Pure TypeScript + NSH `zlib` ZIP reader & writer (PKZIP 2.0: STORE method 0 & DEFLATE method 8).
 * Enables real in-app `.zip` directory browsing, single-entry preview, full extraction,
 * and archive creation on Android without external binaries.
 */

export interface ZipEntryRecord {
  readonly path: string;
  readonly name: string;
  readonly isDir: boolean;
  readonly method: number;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function readU16LE(buf: Uint8Array, off: number): number {
  return buf[off] | (buf[off + 1] << 8);
}

function readU32LE(buf: Uint8Array, off: number): number {
  return (
    (buf[off] |
      (buf[off + 1] << 8) |
      (buf[off + 2] << 16) |
      (buf[off + 3] << 24)) >>>
    0
  );
}

function writeU16LE(buf: Uint8Array, off: number, val: number): void {
  buf[off] = val & 0xff;
  buf[off + 1] = (val >>> 8) & 0xff;
}

function writeU32LE(buf: Uint8Array, off: number, val: number): void {
  buf[off] = val & 0xff;
  buf[off + 1] = (val >>> 8) & 0xff;
  buf[off + 2] = (val >>> 16) & 0xff;
  buf[off + 3] = (val >>> 24) & 0xff;
}

const utf8Dec = new TextDecoder("utf-8", { fatal: false });
const utf8Enc = new TextEncoder();

/**
 * Parses the Central Directory of a real ZIP archive buffer.
 */
export function parseZipCentralDirectory(bytes: Uint8Array): ZipEntryRecord[] {
  if (bytes.length < 22) {
    throw new Error("Invalid ZIP file: too small");
  }

  // Locate End of Central Directory record (0x06054b50) scanning backwards up to 65 KiB + 22 bytes.
  const minPos = Math.max(0, bytes.length - 65_557);
  let eocdPos = -1;
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error("Invalid ZIP file: EOCD signature not found");
  }

  const totalEntries = readU16LE(bytes, eocdPos + 10);
  const cdSize = readU32LE(bytes, eocdPos + 12);
  const cdOffset = readU32LE(bytes, eocdPos + 16);

  if (cdOffset + cdSize > bytes.length) {
    throw new Error("Invalid ZIP file: central directory out of bounds");
  }

  const entries: ZipEntryRecord[] = [];
  let cursor = cdOffset;

  for (let idx = 0; idx < totalEntries && cursor + 46 <= cdOffset + cdSize; idx++) {
    const sig = readU32LE(bytes, cursor);
    if (sig !== 0x02014b50) break;

    const method = readU16LE(bytes, cursor + 10);
    const entryCrc = readU32LE(bytes, cursor + 16);
    const compressedSize = readU32LE(bytes, cursor + 20);
    const uncompressedSize = readU32LE(bytes, cursor + 24);
    const nameLen = readU16LE(bytes, cursor + 28);
    const extraLen = readU16LE(bytes, cursor + 30);
    const commentLen = readU16LE(bytes, cursor + 32);
    const localHeaderOffset = readU32LE(bytes, cursor + 42);

    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLen);
    const rawPath = utf8Dec.decode(nameBytes).replace(/\\/g, "/");
    const isDir = rawPath.endsWith("/");
    const cleanPath = rawPath.replace(/^\/+|\/+$/g, "");
    const parts = cleanPath.split("/").filter(Boolean);
    const name = parts[parts.length - 1] ?? cleanPath;

    if (cleanPath && !cleanPath.includes("..")) {
      entries.push({
        path: cleanPath,
        name,
        isDir,
        method,
        crc32: entryCrc,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
    }

    cursor += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

/**
 * Extracts one entry's raw bytes from a ZIP archive buffer (supports STORE=0 and DEFLATE=8).
 */
export function extractZipEntry(bytes: Uint8Array, entry: ZipEntryRecord): Uint8Array {
  if (entry.isDir) return new Uint8Array(0);
  const off = entry.localHeaderOffset;
  if (off + 30 > bytes.length || readU32LE(bytes, off) !== 0x04034b50) {
    throw new Error(`Corrupt ZIP local header for ${entry.path}`);
  }
  const nameLen = readU16LE(bytes, off + 26);
  const extraLen = readU16LE(bytes, off + 28);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.length) {
    throw new Error(`Truncated ZIP entry data for ${entry.path}`);
  }
  const compressed = bytes.subarray(dataStart, dataEnd);

  let out: Uint8Array;
  if (entry.method === 0) {
    out = new Uint8Array(compressed);
  } else if (entry.method === 8) {
    const inflated = inflateRawSync(compressed);
    out = new Uint8Array(inflated.buffer, inflated.byteOffset, inflated.byteLength);
  } else {
    throw new Error(`Unsupported ZIP compression method ${entry.method} for ${entry.path}`);
  }

  if (entry.crc32 !== 0 && crc32(out) !== entry.crc32) {
    throw new Error(`ZIP CRC-32 mismatch for ${entry.path}`);
  }
  return out;
}

/**
 * Converts parsed ZIP records into UI-friendly ArchiveMemberEntry rows.
 */
export function zipRecordsToMembers(
  bytes: Uint8Array,
  records: ZipEntryRecord[],
): ArchiveMemberEntry[] {
  const textExts = new Set([
    "md",
    "txt",
    "json",
    "toml",
    "yaml",
    "yml",
    "xml",
    "csv",
    "log",
    "ts",
    "tsx",
    "js",
    "rs",
    "py",
    "ini",
    "cfg",
  ]);
  return records
    .filter((r) => !r.isDir)
    .map((r) => {
      const dot = r.name.lastIndexOf(".");
      const ext = dot > 0 ? r.name.slice(dot + 1).toLowerCase() : "";
      let previewText: string | undefined;
      if (textExts.has(ext) && r.uncompressedSize <= 128 * 1024) {
        try {
          const raw = extractZipEntry(bytes, r);
          previewText = utf8Dec.decode(raw);
        } catch {
          previewText = undefined;
        }
      }
      return {
        path: r.path,
        name: r.name,
        kind: "file" as const,
        size: r.uncompressedSize,
        compressedSize: r.compressedSize,
        ext,
        previewText,
      };
    });
}

/**
 * Builds a valid ZIP archive buffer (DEFLATE when beneficial, else STORE).
 */
export function buildZipArchive(files: Array<{ path: string; data: Uint8Array }>): Uint8Array {
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const cleanPath = file.path.replace(/\\/g, "/").replace(/^\/+/, "");
    const nameBytes = utf8Enc.encode(cleanPath);
    const raw = file.data;
    const sum = crc32(raw);

    let method = 0;
    let payload: Uint8Array = raw;
    if (raw.length > 64) {
      try {
        const deflated = deflateRawSync(raw);
        const deflatedView = new Uint8Array(
          deflated.buffer,
          deflated.byteOffset,
          deflated.byteLength,
        );
        if (deflatedView.length < raw.length) {
          method = 8;
          payload = deflatedView;
        }
      } catch {
        method = 0;
        payload = raw;
      }
    }

    // Local File Header (30 + nameLen)
    const lfh = new Uint8Array(30 + nameBytes.length);
    writeU32LE(lfh, 0, 0x04034b50);
    writeU16LE(lfh, 4, 20); // version needed
    writeU16LE(lfh, 6, 0x0800); // UTF-8 filename flag
    writeU16LE(lfh, 8, method);
    writeU16LE(lfh, 10, 0); // mod time
    writeU16LE(lfh, 12, 0x5986); // mod date
    writeU32LE(lfh, 14, sum);
    writeU32LE(lfh, 18, payload.length);
    writeU32LE(lfh, 22, raw.length);
    writeU16LE(lfh, 26, nameBytes.length);
    writeU16LE(lfh, 28, 0);
    lfh.set(nameBytes, 30);

    localParts.push(lfh, payload);

    // Central Directory Header (46 + nameLen)
    const cdh = new Uint8Array(46 + nameBytes.length);
    writeU32LE(cdh, 0, 0x02014b50);
    writeU16LE(cdh, 4, 20); // version made by
    writeU16LE(cdh, 6, 20); // version needed
    writeU16LE(cdh, 8, 0x0800); // UTF-8 flag
    writeU16LE(cdh, 10, method);
    writeU16LE(cdh, 12, 0);
    writeU16LE(cdh, 14, 0x5986);
    writeU32LE(cdh, 16, sum);
    writeU32LE(cdh, 20, payload.length);
    writeU32LE(cdh, 24, raw.length);
    writeU16LE(cdh, 28, nameBytes.length);
    writeU16LE(cdh, 30, 0);
    writeU16LE(cdh, 32, 0);
    writeU16LE(cdh, 34, 0);
    writeU16LE(cdh, 36, 0);
    writeU32LE(cdh, 38, 0);
    writeU32LE(cdh, 42, offset);
    cdh.set(nameBytes, 46);
    cdParts.push(cdh);

    offset += lfh.length + payload.length;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const c of cdParts) cdSize += c.length;

  const eocd = new Uint8Array(22);
  writeU32LE(eocd, 0, 0x06054b50);
  writeU16LE(eocd, 4, 0);
  writeU16LE(eocd, 6, 0);
  writeU16LE(eocd, 8, files.length);
  writeU16LE(eocd, 10, files.length);
  writeU32LE(eocd, 12, cdSize);
  writeU32LE(eocd, 16, cdOffset);
  writeU16LE(eocd, 20, 0);

  const totalLen = cdOffset + cdSize + eocd.length;
  const result = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of localParts) {
    result.set(part, pos);
    pos += part.length;
  }
  for (const part of cdParts) {
    result.set(part, pos);
    pos += part.length;
  }
  result.set(eocd, pos);
  return result;
}
