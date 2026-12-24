// Pictures without a browser: what the dashboard does with a canvas, done with jimp (plain JavaScript,
// so the same install works on Windows, macOS and Linux). HEIC photos are read with heic-decode.
// The libraries are large, so they are loaded the first time a picture is opened, not when the server starts.
let loading = null;
const load = () => (loading ??= (async () => {
  const [{ createJimp }, { defaultFormats, defaultPlugins, ResizeStrategy }, { default: webp }, { default: heicDecode }] =
    await Promise.all([import("@jimp/core"), import("jimp"), import("@jimp/wasm-webp"), import("heic-decode")]);
  return { Picture: createJimp({ formats: [...defaultFormats, webp], plugins: defaultPlugins }), BICUBIC: ResizeStrategy.BICUBIC, heicDecode };
})());

const ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));
const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);

// What a file really is, from its first bytes (a name can lie): "jpeg", "png", "webp", "heic" or "".
export function imageKind(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes[0] === 0x89 && ascii(bytes, 1, 4) === "PNG") return "png";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "webp";
  if (ascii(bytes, 4, 8) === "ftyp" && HEIC_BRANDS.has(ascii(bytes, 8, 12))) return "heic";
  return "";
}

function wrap(image, BICUBIC) {
  return {
    get width() { return image.width; },
    get height() { return image.height; },
    // A smooth resize, like a canvas with high quality smoothing.
    resize(width, height) { image.resize({ w: width, h: height, mode: BICUBIC }); return this; },
    jpeg: (quality = 95) => image.getBuffer("image/jpeg", { quality: Math.round(quality) }),
    png: () => image.getBuffer("image/png"),
  };
}

// bytes -> a picture, turned the right way up (a phone photo's rotation is applied).
export async function openImage(bytes) {
  const kind = imageKind(bytes);
  if (!kind) throw new Error("not a JPEG, PNG, WebP or HEIC picture");
  const { Picture, BICUBIC, heicDecode } = await load();
  if (kind === "heic") {
    const { width, height, data } = await heicDecode({ buffer: bytes });
    return wrap(Picture.fromBitmap({ width, height, data: Buffer.from(data.buffer, data.byteOffset, data.byteLength) }), BICUBIC);
  }
  return wrap(await Picture.read(bytes), BICUBIC);
}

export const images = { kind: imageKind, open: openImage };