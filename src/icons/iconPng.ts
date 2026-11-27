// Makes the 64×64 PNG Minecraft shows in its server list (server-icon.png).
// The backend decodes the result again and refuses anything that isn't a 64×64 PNG.
import { iconById } from "./serverIcons";

const SIZE = 64;

function canvasPng(c: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((res, rej) => c.toBlob(async (b) => (b ? res(new Uint8Array(await b.arrayBuffer())) : rej(new Error("toBlob failed"))), "image/png"));
}

/** Draw one of the app's 8×8 glyphs as crisp 8×8-pixel blocks. */
export function glyphPng(id: string): Promise<Uint8Array> {
  const def = iconById(id);
  const c = document.createElement("canvas");
  c.width = c.height = SIZE;
  const g = c.getContext("2d")!;
  const cell = SIZE / 8;
  def.rows.forEach((row, y) => row.split("").forEach((ch, x) => {
    if (ch === ".") return;
    g.fillStyle = def.pal[ch];
    g.fillRect(x * cell, y * cell, cell, cell);
  }));
  return canvasPng(c);
}

export const ICON_MAX_BYTES = 15 * 1024 * 1024;
export const ICON_MAX_SIDE = 8192;
export type IconKind = "png" | "jpg" | "gif" | "webp" | "bmp";

/** Identify an image by its first bytes (never by file name). SVG and anything else is refused. */
export function sniffImage(b: Uint8Array): IconKind | null {
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (at(0, 0xff, 0xd8, 0xff)) return "jpg";
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return "gif";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "webp";
  if (at(0, 0x42, 0x4d)) return "bmp";
  return null;
}

export interface LoadedImage { bmp: ImageBitmap; bytes: Uint8Array; kind: IconKind; w: number; h: number }

/** Read an uploaded picture safely. Throws an Error with a plain-English message. */
export async function loadIconImage(f: File): Promise<LoadedImage> {
  if (f.size > ICON_MAX_BYTES) throw new Error(`That picture is ${(f.size / 1048576).toFixed(1)} MB. Use one under 15 MB.`);
  const bytes = new Uint8Array(await f.arrayBuffer());
  const kind = sniffImage(bytes);
  if (!kind) throw new Error("That file isn’t a picture we can use. Choose a PNG, JPEG, GIF, WebP or BMP image.");
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: `image/${kind === "jpg" ? "jpeg" : kind}` })); }
  catch { throw new Error("That picture couldn’t be read. It may be damaged."); }
  if (bmp.width > ICON_MAX_SIDE || bmp.height > ICON_MAX_SIDE) { bmp.close(); throw new Error(`That picture is ${bmp.width}×${bmp.height} pixels. Use one up to ${ICON_MAX_SIDE}×${ICON_MAX_SIDE}.`); }
  if (bmp.width < 8 || bmp.height < 8) { bmp.close(); throw new Error("That picture is too small. Use one at least 8×8 pixels."); }
  return { bmp, bytes, kind, w: bmp.width, h: bmp.height };
}

/** Crop settings: `side` is the square's size in source pixels, (cx, cy) its centre. */
export interface Crop { side: number; cx: number; cy: number; smooth: boolean }

export function defaultCrop(img: { w: number; h: number }): Crop {
  return { side: Math.min(img.w, img.h), cx: img.w / 2, cy: img.h / 2, smooth: Math.max(img.w, img.h) > 128 };
}

/** Keep the crop centre so the square stays over the picture where it can. */
export function clampCrop(c: Crop, img: { w: number; h: number }): Crop {
  const side = Math.max(4, Math.min(c.side, Math.max(img.w, img.h)));
  const fit = (v: number, len: number) => side >= len ? len / 2 : Math.max(side / 2, Math.min(len - side / 2, v));
  return { ...c, side, cx: fit(c.cx, img.w), cy: fit(c.cy, img.h) };
}

/** Draw the crop at `size` px. Parts outside the picture stay transparent. */
export function drawCrop(g: CanvasRenderingContext2D, bmp: CanvasImageSource, c: Crop, size: number) {
  g.clearRect(0, 0, size, size);
  g.imageSmoothingEnabled = c.smooth;
  g.imageSmoothingQuality = "high";
  const k = size / c.side;
  g.drawImage(bmp, (c.side / 2 - c.cx) * k, (c.side / 2 - c.cy) * k, (bmp as ImageBitmap).width * k, (bmp as ImageBitmap).height * k);
}

export function cropPng(bmp: ImageBitmap, c: Crop): Promise<Uint8Array> {
  const cv = document.createElement("canvas");
  cv.width = cv.height = SIZE;
  const g = cv.getContext("2d")!;
  if (c.smooth && c.side > SIZE * 2) {
    // Step down in halves for a cleaner smooth result from big photos.
    let cur: HTMLCanvasElement = document.createElement("canvas");
    let n = Math.min(4096, Math.round(c.side));
    cur.width = cur.height = n;
    drawCrop(cur.getContext("2d")!, bmp, c, n);
    while (n / 2 >= SIZE) {
      const nx = document.createElement("canvas"); const m = Math.max(SIZE, Math.round(n / 2));
      nx.width = nx.height = m; const ng = nx.getContext("2d")!; ng.imageSmoothingQuality = "high"; ng.drawImage(cur, 0, 0, m, m); cur = nx; n = m;
    }
    g.imageSmoothingQuality = "high"; g.drawImage(cur, 0, 0, SIZE, SIZE);
  } else drawCrop(g, bmp, c, SIZE);
  return canvasPng(cv);
}
