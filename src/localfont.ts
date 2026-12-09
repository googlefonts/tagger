// Fonts the user gives as files, for families that are not on Google Fonts
// yet. This module reads what the app needs out of a TTF or OTF file (family
// name, axes, a guess at the scripts) and makes the file available to the
// page under its family name.

import type { Axis } from "./models";

export type ParsedFont = {
  fileName: string;
  familyName: string;
  axes: Axis[];
  italic: boolean;
  weight: number; // OS/2 usWeightClass
  codepoints: number[]; // What the cmap table maps
  buffer: ArrayBuffer;
  format: "ttf" | "otf";
};

const TAG_TRUETYPE = 0x00010000;
const TAG_TRUE = 0x74727565; // 'true'
const TAG_OTTO = 0x4f54544f;
const TAG_WOFF = 0x774f4646;
const TAG_WOFF2 = 0x774f4632;
const TAG_TTC = 0x74746366;

type TableDirectory = Record<string, { offset: number; length: number }>;

function tagAt(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

function readDirectory(view: DataView): TableDirectory {
  if (view.byteLength < 12) {
    throw new Error("This is not a font file.");
  }
  const signature = view.getUint32(0);
  if (signature === TAG_WOFF || signature === TAG_WOFF2) {
    throw new Error("WOFF files are not supported. Use the TTF or OTF file.");
  }
  if (signature === TAG_TTC) {
    throw new Error("Font collections are not supported. Use one TTF or OTF file for each font.");
  }
  if (signature !== TAG_TRUETYPE && signature !== TAG_TRUE && signature !== TAG_OTTO) {
    throw new Error("This is not a TTF or OTF file.");
  }
  const numTables = view.getUint16(4);
  const tables: TableDirectory = {};
  for (let i = 0; i < numTables; i++) {
    const record = 12 + i * 16;
    const offset = view.getUint32(record + 8);
    const length = view.getUint32(record + 12);
    if (offset + length > view.byteLength) {
      throw new Error("The font file is damaged: a table goes past the end of the file.");
    }
    tables[tagAt(view, record)] = { offset, length };
  }
  return tables;
}

function decodeName(bytes: Uint8Array, platformID: number): string {
  // Windows and Unicode names are UTF-16BE. Macintosh names are Mac Roman.
  const encoding = platformID === 1 ? "macintosh" : "utf-16be";
  try {
    return new TextDecoder(encoding).decode(bytes);
  } catch {
    return String.fromCharCode(...bytes);
  }
}

// The family name: the typographic family (name ID 16) when the font has
// one, else the family (name ID 1). For "Foo Sans Light", ID 1 is
// "Foo Sans Light" and ID 16 is "Foo Sans".
function readFamilyName(view: DataView, tables: TableDirectory): string {
  const table = tables["name"];
  if (!table) throw new Error("The font has no name table.");
  const count = view.getUint16(table.offset + 2);
  const storage = table.offset + view.getUint16(table.offset + 4);
  let best: { rank: number; text: string } | null = null;
  for (let i = 0; i < count; i++) {
    const record = table.offset + 6 + i * 12;
    const platformID = view.getUint16(record);
    const languageID = view.getUint16(record + 4);
    const nameID = view.getUint16(record + 6);
    if (nameID !== 16 && nameID !== 1) continue;
    // Lower is better. Name ID 16 wins over ID 1. Then Windows English,
    // other Windows, Unicode, Macintosh English, other Macintosh.
    let platformRank: number;
    if (platformID === 3) platformRank = languageID === 0x409 ? 0 : 1;
    else if (platformID === 0) platformRank = 2;
    else if (platformID === 1) platformRank = languageID === 0 ? 3 : 4;
    else continue;
    const rank = (nameID === 16 ? 0 : 10) + platformRank;
    if (best && best.rank <= rank) continue;
    const length = view.getUint16(record + 8);
    const start = storage + view.getUint16(record + 10);
    if (start + length > view.byteLength) continue;
    const text = decodeName(new Uint8Array(view.buffer, view.byteOffset + start, length), platformID).trim();
    if (text) best = { rank, text };
  }
  if (!best) throw new Error("The font has no family name.");
  return best.text;
}

function readAxes(view: DataView, tables: TableDirectory): Axis[] {
  const table = tables["fvar"];
  if (!table) return [];
  const axesOffset = table.offset + view.getUint16(table.offset + 4);
  const axisCount = view.getUint16(table.offset + 8);
  const axisSize = view.getUint16(table.offset + 10);
  const fixed = (offset: number) => view.getInt32(offset) / 65536;
  const axes: Axis[] = [];
  for (let i = 0; i < axisCount; i++) {
    const record = axesOffset + i * axisSize;
    const tag = tagAt(view, record);
    const min = fixed(record + 4);
    const max = fixed(record + 12);
    // The Google Fonts metadata gives wght 400 as the default when the range
    // has it, whatever the default in the font, so a family opens at
    // Regular. The other axes keep the default of the font.
    const displayValue = tag === "wght" ? Math.min(Math.max(400, min), max) : fixed(record + 8);
    axes.push({ tag, min, max, displayValue });
  }
  return axes;
}

// More than any font maps. A damaged cmap table cannot fill the memory.
const MAX_CODEPOINTS = 400000;

function readCodepoints(view: DataView, tables: TableDirectory): number[] {
  const table = tables["cmap"];
  if (!table) return [];
  const codepoints = new Set<number>();
  const addRange = (start: number, end: number) => {
    end = Math.min(end, 0x10ffff);
    for (let cp = start; cp <= end && codepoints.size < MAX_CODEPOINTS; cp++) {
      codepoints.add(cp);
    }
  };
  const seen = new Set<number>();
  const numTables = view.getUint16(table.offset + 2);
  for (let i = 0; i < numTables; i++) {
    const record = table.offset + 4 + i * 8;
    const platformID = view.getUint16(record);
    // Unicode and Windows subtables only
    if (platformID !== 0 && platformID !== 3) continue;
    const subtable = table.offset + view.getUint32(record + 4);
    // Two records can point to the same subtable
    if (seen.has(subtable) || subtable + 16 > view.byteLength) continue;
    seen.add(subtable);
    const format = view.getUint16(subtable);
    if (format === 4) {
      const segCount = view.getUint16(subtable + 6) / 2;
      const endCodes = subtable + 14;
      const startCodes = endCodes + segCount * 2 + 2;
      if (startCodes + segCount * 2 > view.byteLength) continue;
      for (let s = 0; s < segCount; s++) {
        const start = view.getUint16(startCodes + s * 2);
        const end = view.getUint16(endCodes + s * 2);
        // The last segment is always 0xFFFF, which maps no character
        if (start === 0xffff) continue;
        addRange(start, Math.min(end, 0xfffe));
      }
    } else if (format === 12) {
      const numGroups = view.getUint32(subtable + 12);
      if (subtable + 16 + numGroups * 12 > view.byteLength) continue;
      for (let g = 0; g < numGroups; g++) {
        const group = subtable + 16 + g * 12;
        addRange(view.getUint32(group), view.getUint32(group + 4));
      }
    }
  }
  return [...codepoints].sort((a, b) => a - b);
}

function readStyle(view: DataView, tables: TableDirectory): { italic: boolean; weight: number } {
  const os2 = tables["OS/2"];
  if (os2 && os2.length >= 64) {
    return {
      weight: view.getUint16(os2.offset + 4),
      italic: (view.getUint16(os2.offset + 62) & 1) !== 0,
    };
  }
  const head = tables["head"];
  if (head && head.length >= 46) {
    const macStyle = view.getUint16(head.offset + 44);
    return { weight: macStyle & 1 ? 700 : 400, italic: (macStyle & 2) !== 0 };
  }
  return { weight: 400, italic: false };
}

// Read a TTF or OTF file. Throws an Error with a message for the user when
// the file is not a font the app can use.
export function parseFont(buffer: ArrayBuffer, fileName: string): ParsedFont {
  const view = new DataView(buffer);
  let tables: TableDirectory;
  try {
    tables = readDirectory(view);
    const style = readStyle(view, tables);
    return {
      fileName,
      familyName: readFamilyName(view, tables),
      axes: readAxes(view, tables),
      italic: style.italic,
      weight: style.weight,
      codepoints: readCodepoints(view, tables),
      buffer,
      format: view.getUint32(0) === TAG_OTTO ? "otf" : "ttf",
    };
  } catch (error) {
    // A read past the end of a damaged file
    if (error instanceof RangeError) {
      throw new Error("The font file is damaged.");
    }
    throw error;
  }
}

// Ask the browser to decode the file. A file can have good name and fvar
// tables and still be a font the browser refuses.
export async function checkBrowserAccepts(font: ParsedFont): Promise<void> {
  try {
    await new FontFace("tagger-font-check", font.buffer).load();
  } catch {
    throw new Error("The browser cannot read this font.");
  }
}

// The app shows one file for each family, as it does for the families on
// Google Fonts: the variable font when there is one, else the upright file
// nearest to Regular.
export function pickPreviewFont(fonts: ParsedFont[]): ParsedFont {
  const cost = (f: ParsedFont) =>
    (f.axes.length > 0 ? 0 : 10000) + (f.italic ? 1000 : 0) + Math.abs(f.weight - 400);
  return [...fonts].sort((a, b) => cost(a) - cost(b))[0];
}

// Subsets that are not the lower-case name of a Unicode script: the script
// to count, and the count that shows support when the usual rule is wrong.
const SCRIPT_RULES: Record<string, { script: string; min?: number }> = {
  japanese: { script: "Hiragana" },
  // The fonts of other languages have the Hangul letters, but not the
  // thousands of syllables
  korean: { script: "Hangul", min: 1000 },
  signwriting: { script: "SignWriting" },
};
// A font supports a script when it maps this many of the script's
// characters, or half of the script when the script is small. A Latin font
// with a few Greek letters for mathematics is not a Greek font. The numbers
// come from the families on Google Fonts: the fonts listed for Greek,
// Cyrillic, Hebrew, Arabic and Devanagari map 66 or more characters of the
// script, a Latin font maps 52 or more, and most fonts not listed map
// fewer than 50.
const MIN_SCRIPT_CODEPOINTS = 50;
// Vietnamese is Latin with the letters of this block
const VIETNAMESE_BLOCK: [number, number] = [0x1ea0, 0x1ef9];
const MIN_VIETNAMESE_CODEPOINTS = 60;

function textOf(codepoints: number[]): string {
  let text = "";
  for (let i = 0; i < codepoints.length; i += 4096) {
    text += String.fromCodePoint(...codepoints.slice(i, i + 4096));
  }
  return text;
}

function countMatches(text: string, pattern: RegExp): number {
  const matches = text.match(pattern);
  return matches ? matches.length : 0;
}

// How many characters Unicode has for each script, filled in when needed
const scriptSizes = new Map<string, number>();

// Guess which Google Fonts subsets a font supports, from the characters it
// maps. `candidates` are the subset names the app knows. Most are Unicode
// script names ("old-turkic" is Old_Turkic), and those are counted. The
// others ("math", "symbols", the three kinds of Chinese) get no guess: the
// user adds them by hand.
export function guessSubsets(codepoints: number[], candidates: string[]): string[] {
  const text = textOf(codepoints);
  // Every character of Unicode, made only if a small script needs its size
  let allOfUnicode: string | null = null;
  const found: string[] = [];
  for (const subset of candidates) {
    if (subset === "vietnamese") {
      const [first, last] = VIETNAMESE_BLOCK;
      const count = codepoints.filter((cp) => cp >= first && cp <= last).length;
      if (count >= MIN_VIETNAMESE_CODEPOINTS) found.push(subset);
      continue;
    }
    const rule = SCRIPT_RULES[subset];
    const script = rule
      ? rule.script
      : subset
          .split("-")
          .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
          .join("_");
    let pattern: RegExp;
    try {
      pattern = new RegExp(`\\p{Script=${script}}`, "gu");
    } catch {
      continue; // Not a script name this browser knows
    }
    const count = countMatches(text, pattern);
    if (count === 0) continue;
    let min = (rule && rule.min) || MIN_SCRIPT_CODEPOINTS;
    if (count < min && !(rule && rule.min)) {
      let size = scriptSizes.get(script);
      if (size === undefined) {
        if (allOfUnicode === null) {
          const all: number[] = [];
          for (let cp = 0; cp <= 0x10ffff; cp++) {
            if (cp < 0xd800 || cp > 0xdfff) all.push(cp);
          }
          allOfUnicode = textOf(all);
        }
        size = countMatches(allOfUnicode, pattern);
        scriptSizes.set(script, size);
      }
      min = Math.min(min, Math.ceil(size / 2));
    }
    if (count >= min) found.push(subset);
  }
  // A Korean font has the Japanese kana too
  if (found.includes("korean")) {
    return found.filter((subset) => subset !== "japanese").sort();
  }
  return found.sort();
}

function cssString(text: string): string {
  return '"' + text.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

const installed = new Map<string, { style: HTMLStyleElement; url: string }>();

// Make the file the font of this family name on the page. The descriptors
// match the ones the Google Fonts stylesheet gives a variable family, so the
// previews behave the same for a local font. A second call for the same
// name replaces the first file.
export function installLocalFont(familyName: string, font: ParsedFont) {
  removeLocalFont(familyName);
  const url = URL.createObjectURL(new Blob([font.buffer], { type: `font/${font.format}` }));
  let css = `@font-face { font-family: ${cssString(familyName)}; src: url("${url}");`;
  const wght = font.axes.find((a) => a.tag === "wght");
  if (wght) {
    css += ` font-weight: ${Math.max(1, wght.min)} ${Math.min(1000, wght.max)};`;
  }
  const wdth = font.axes.find((a) => a.tag === "wdth");
  if (wdth && wdth.min > 0) {
    css += ` font-stretch: ${wdth.min}% ${wdth.max}%;`;
  }
  css += " }";
  const style = document.createElement("style");
  style.dataset.localFont = familyName;
  style.textContent = css;
  document.head.appendChild(style);
  installed.set(familyName, { style, url });
}

export function removeLocalFont(familyName: string) {
  const entry = installed.get(familyName);
  if (!entry) return;
  entry.style.remove();
  URL.revokeObjectURL(entry.url);
  installed.delete(familyName);
}

function isFontFileName(name: string): boolean {
  return /\.(ttf|otf)$/i.test(name);
}

function entryFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

async function directoryEntries(directory: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = directory.createReader();
  const all: FileSystemEntry[] = [];
  // readEntries gives the entries in batches, and an empty batch at the end
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject)
    );
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}

async function fontFilesIn(directory: FileSystemDirectoryEntry): Promise<File[]> {
  const files: File[] = [];
  for (const entry of await directoryEntries(directory)) {
    if (entry.isDirectory) {
      files.push(...(await fontFilesIn(entry as FileSystemDirectoryEntry)));
    } else if (isFontFileName(entry.name)) {
      files.push(await entryFile(entry as FileSystemFileEntry));
    }
  }
  return files;
}

// The files of a drop. A dropped file is kept whatever it is, so the user
// gets a message when it is not a font. A dropped folder gives the TTF and
// OTF files in it, so the user can drop a family folder with its licence and
// metadata files.
export async function filesFromDrop(data: DataTransfer): Promise<File[]> {
  // The browser clears the items when the drop event ends. Get the files
  // and the folders before the first await.
  const files: File[] = [];
  const folders: FileSystemDirectoryEntry[] = [];
  for (const item of Array.from(data.items)) {
    if (item.kind !== "file") continue;
    const entry = typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null;
    if (entry && entry.isDirectory) {
      folders.push(entry as FileSystemDirectoryEntry);
    } else {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  for (const folder of folders) {
    files.push(...(await fontFilesIn(folder)));
  }
  return files;
}
