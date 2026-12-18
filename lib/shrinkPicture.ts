// A PICTURE, MADE SMALL ENOUGH TO KEEP (0478's plan pictures; 0481's design references and renders). The browser
// re-encodes it — so what is stored is always pixels the browser drew, never the file as uploaded — at most 1800px on its
// long side, as a WebP (a JPEG where the browser can't write WebP), under the database's 900 KB limit.
export const TOO_BIG = "That picture is too large even when shrunk — try a smaller one.";
const MAX = 880_000;   // under the 900 KB cap

/** A file or a drawn canvas, as a data: URL under the limit; throws TOO_BIG when even the smallest step is over. */
export async function shrinkPicture(src: File | HTMLCanvasElement): Promise<string> {
  const bmp = src instanceof HTMLCanvasElement ? src : await createImageBitmap(src);
  for (const [edge, q] of [[1800, 0.82], [1500, 0.78], [1200, 0.74], [1000, 0.7], [800, 0.66]] as const) {
    const s = Math.min(1, edge / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL("image/webp", q);
    if (url.startsWith("data:image/webp") && url.length <= MAX) return url;
    const jpg = c.toDataURL("image/jpeg", q);
    if (jpg.length <= MAX) return jpg;
  }
  throw new Error(TOO_BIG);
}
