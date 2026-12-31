"use client";

// QR join code, generated locally so the private room code never
// leaves the device (legacy used the vendored qrcode-generator;
// that script is not served by the Next stack and no QR package is
// installed, so this is a compact byte-mode encoder, EC level M,
// versions 1-6 — an invite URL fits comfortably). Mask 0 is used
// directly: any mask is valid when the format bits name it, so the
// penalty-scoring pass legacy ran is not needed for scannability.

const EC_TABLE: Array<{ ecPerBlock: number; blocks: number; dataCodewords: number }> = [
  { ecPerBlock: 10, blocks: 1, dataCodewords: 16 }, // v1-M
  { ecPerBlock: 16, blocks: 1, dataCodewords: 28 }, // v2-M
  { ecPerBlock: 26, blocks: 1, dataCodewords: 44 }, // v3-M
  { ecPerBlock: 18, blocks: 2, dataCodewords: 64 }, // v4-M
  { ecPerBlock: 24, blocks: 2, dataCodewords: 86 }, // v5-M
  { ecPerBlock: 16, blocks: 4, dataCodewords: 108 }, // v6-M
];
const ALIGNMENT: Record<number, number[]> = {
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
};
const REMAINDER_BITS: Record<number, number> = { 1: 0, 2: 7, 3: 7, 4: 7, 5: 7, 6: 7 };

// GF(256) with primitive polynomial x^8+x^4+x^3+x^2+1 (0x11d).
const GF_EXP = new Array<number>(512);
const GF_LOG = new Array<number>(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}
const gfMul = (a: number, b: number) => (a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0);

function rsGenerator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= gfMul(poly[j], GF_EXP[i]);
      next[j + 1] ^= poly[j];
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: number[], ecLength: number): number[] {
  const generator = rsGenerator(ecLength);
  const result = new Array<number>(ecLength).fill(0);
  for (const byte of data) {
    const factor = byte ^ result.shift()!;
    result.push(0);
    for (let i = 0; i < ecLength; i++) result[i] ^= gfMul(generator[ecLength - 1 - i], factor);
  }
  return result;
}

function dataCodewords(bytes: number[], version: number): number[] {
  const capacity = EC_TABLE[version - 1].dataCodewords;
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  push(0b0100, 4); // byte mode
  push(bytes.length, 8); // length (versions 1-9)
  for (const byte of bytes) push(byte, 8);
  const capacityBits = capacity * 8;
  push(0, Math.min(4, capacityBits - bits.length)); // terminator
  while (bits.length % 8) bits.push(0);
  const pad = [0xec, 0x11];
  for (let i = 0; bits.length < capacityBits; i++) push(pad[i % 2], 8);
  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8)
    codewords.push(bits.slice(i, i + 8).reduce((acc, bit) => (acc << 1) | bit, 0));
  return codewords;
}

function finalCodewords(bytes: number[], version: number): number[] {
  const { ecPerBlock, blocks } = EC_TABLE[version - 1];
  const data = dataCodewords(bytes, version);
  const blockSize = data.length / blocks;
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  for (let b = 0; b < blocks; b++) {
    const block = data.slice(b * blockSize, (b + 1) * blockSize);
    dataBlocks.push(block);
    ecBlocks.push(rsRemainder(block, ecPerBlock));
  }
  const out: number[] = [];
  for (let i = 0; i < blockSize; i++) for (const block of dataBlocks) out.push(block[i]);
  for (let i = 0; i < ecPerBlock; i++) for (const block of ecBlocks) out.push(block[i]);
  return out;
}

function formatBits(mask: number): number {
  // EC level M = 0b00; BCH(15,5) generator 0x537, mask 0x5412.
  const data = (0b00 << 3) | mask;
  let remainder = data;
  for (let i = 0; i < 10; i++) remainder = (remainder << 1) ^ (((remainder >> 9) & 1) * 0x537);
  return (((data << 10) | (remainder & 0x3ff)) ^ 0x5412) & 0x7fff;
}

/** Module matrix (true = dark), or null when the text is too long. */
export function qrMatrix(text: string): boolean[][] | null {
  const bytes = [...new TextEncoder().encode(text)];
  let version = 0;
  for (let v = 1; v <= 6; v++) {
    // Byte capacity: data bits minus mode+length header.
    if (bytes.length <= EC_TABLE[v - 1].dataCodewords - 2) {
      version = v;
      break;
    }
  }
  if (!version) return null;
  const size = version * 4 + 17;
  const modules: Array<Array<boolean | null>> = Array.from({ length: size }, () =>
    new Array<boolean | null>(size).fill(null),
  );
  const set = (x: number, y: number, dark: boolean) => {
    if (x >= 0 && x < size && y >= 0 && y < size) modules[y][x] = dark;
  };
  const finder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);
  for (let i = 8; i < size - 8; i++) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }
  const centers = ALIGNMENT[version] ?? [];
  for (const cy of centers)
    for (const cx of centers) {
      if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6)) continue;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  // Reserve format-information cells (filled after data placement).
  const reserveFormat = () => {
    for (let i = 0; i < 9; i++) {
      if (modules[8][i] === null) modules[8][i] = false;
      if (modules[i][8] === null) modules[i][8] = false;
    }
    for (let i = 0; i < 8; i++) {
      if (modules[8][size - 1 - i] === null) modules[8][size - 1 - i] = false;
      if (modules[size - 1 - i][8] === null) modules[size - 1 - i][8] = false;
    }
    modules[size - 8][8] = true; // dark module
  };
  reserveFormat();

  const codewords = finalCodewords(bytes, version);
  const bits: number[] = [];
  for (const cw of codewords) for (let i = 7; i >= 0; i--) bits.push((cw >> i) & 1);
  for (let i = 0; i < (REMAINDER_BITS[version] ?? 0); i++) bits.push(0);

  // Zig-zag placement from bottom-right, skipping column 6; mask 0
  // flips modules where (row + col) is even.
  let bitIndex = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step;
      for (const x of [right, right - 1]) {
        if (modules[y][x] !== null) continue;
        let dark = bitIndex < bits.length ? bits[bitIndex++] === 1 : false;
        if ((x + y) % 2 === 0) dark = !dark;
        modules[y][x] = dark;
      }
    }
    upward = !upward;
  }

  const format = formatBits(0);
  const bit = (i: number) => ((format >> i) & 1) === 1;
  // First copy, around the top-left finder.
  const firstCopy: Array<[number, number]> = [
    [8, 0],
    [8, 1],
    [8, 2],
    [8, 3],
    [8, 4],
    [8, 5],
    [8, 7],
    [8, 8],
    [7, 8],
    [5, 8],
    [4, 8],
    [3, 8],
    [2, 8],
    [1, 8],
    [0, 8],
  ];
  firstCopy.forEach(([x, y], i) => {
    set(x, y, bit(14 - i));
  });
  // Second copy, split along the other two finders.
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(14 - i));
  for (let i = 0; i < 7; i++) set(8, size - 7 + i, bit(6 - i));
  set(8, size - 8, true);

  return modules.map((row) => row.map((cell) => cell === true));
}

export function QrCode({ value, label }: { value: string; label: string }) {
  const matrix = qrMatrix(value);
  if (!matrix) return null;
  const size = matrix.length;
  const quiet = 2;
  const total = size + quiet * 2;
  let path = "";
  matrix.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) path += `M${x + quiet} ${y + quiet}h1v1h-1z`;
    });
  });
  return (
    <svg
      viewBox={`0 0 ${total} ${total}`}
      role="img"
      aria-label={label}
      className="h-auto w-full max-w-[260px] rounded-[var(--radius)] bg-[var(--qr-bg)] p-0"
      shapeRendering="crispEdges"
    >
      <rect width={total} height={total} fill="var(--qr-bg)" />
      <path d={path} fill="var(--qr-fg)" />
    </svg>
  );
}
