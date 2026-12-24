// Photo Resizer for AI assistants. The dashboard's MCP server (Tools Dashboard/mcp) loads this file,
// named by "mcp" in addon.json, and hands over ctx.libs.images (what the page does with a canvas) and
// ctx.files. The rules are the page's own (index.js): keep these numbers the same in both.
import path from "node:path";

const TARGET_MIN_DIM = 1500;            // the shorter side of a photo is brought up to this many pixels
const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20 MB
const KINDS = { jpeg: "JPEG", png: "PNG", webp: "WebP", heic: "HEIC" };
const LOOKS_LIKE_PHOTO = /\.(jpe?g|png|webp|heic|heif)$/i;
const mb = (bytes) => `${(bytes / 1048576).toFixed(bytes < 1048576 ? 2 : 1)} MB`;

// One photo -> { name, data, note }. The original bytes are returned untouched when nothing needs doing.
async function resize(file, images) {
  const kind = images.kind(file.bytes);
  if (!kind) throw new Error("not a JPEG, PNG, WebP or HEIC picture");
  const picture = await images.open(file.bytes);
  const { width, height } = picture;
  const small = Math.min(width, height) < TARGET_MIN_DIM, heavy = file.bytes.length >= MAX_FILE_SIZE;
  if (!small && !heavy && (kind === "jpeg" || kind === "png")) return { name: file.name, data: file.bytes, note: `${width} x ${height}, ${mb(file.bytes.length)}: already fine, copied as it is` };

  const scale = small ? TARGET_MIN_DIM / Math.min(width, height) : 1;
  const newWidth = Math.round(width * scale), newHeight = Math.round(height * scale);
  if (small) picture.resize(newWidth, newHeight);
  // Saved as JPEG, at lower quality only if that is what it takes to get under the size limit.
  let quality = 0.95, data;
  for (;;) {
    data = await picture.jpeg(quality * 100);
    if (data.length < MAX_FILE_SIZE || quality <= 0.4) break;
    quality -= 0.1;
  }
  const did = [
    small ? `enlarged from ${width} x ${height} to ${newWidth} x ${newHeight}` : `${width} x ${height}`,
    kind !== "jpeg" ? `${KINDS[kind]} saved as JPEG` : "",
    heavy ? `${mb(file.bytes.length)} brought down to ${mb(data.length)}` : mb(data.length),
    data.length >= MAX_FILE_SIZE ? "STILL OVER 20 MB at the lowest quality" : "",
  ].filter(Boolean).join(", ");
  return { name: file.name.replace(/\.[^.\\/]+$/, "") + ".jpg", data, note: did };
}

async function run(args, ctx) {
  const { files, libs: { images }, ToolError } = ctx;
  // A folder stands for the photos directly inside it.
  const paths = [];
  for (const given of args.files) {
    if (files.isFolder(given)) paths.push(...files.list(given).filter((p) => LOOKS_LIKE_PHOTO.test(p)));
    else paths.push(files.resolve(given, "photo"));
  }
  if (!paths.length) throw new ToolError("No photos were found: the folder holds no .jpg, .jpeg, .png, .webp or .heic files.");

  const prefix = (args.folder_name ?? "Photos_Resized").replace(/[^a-zA-Z0-9_\-]/g, "") || "Photos_Resized";
  const folder = args.output_folder ? files.resolve(args.output_folder, "output folder") : path.join(path.dirname(paths[0]), prefix);
  const done = [], failed = [];
  for (const p of paths) {
    try {
      const file = files.read(p, "photo");
      const { name, data, note } = await resize(file, images);
      const saved = files.save({ name, data, output: folder + path.sep, overwrite: args.overwrite });
      done.push(`  ${path.basename(saved)}: ${note}`);
    } catch (e) {
      failed.push(`  ${path.basename(p)}: ${e.message}`);
    }
  }
  if (!done.length) throw new ToolError(`None of the ${paths.length} ${paths.length === 1 ? "file" : "files"} could be processed:\n${failed.join("\n")}`);
  return [
    `Saved ${done.length} ${done.length === 1 ? "photo" : "photos"} in ${folder}`,
    ...done,
    failed.length ? `${failed.length} could not be processed and ${failed.length === 1 ? "was" : "were"} left out:\n${failed.join("\n")}` : "",
    `The original photos were not changed.`,
  ].filter(Boolean).join("\n");
}

export const tools = [
  {
    name: "photo_resize",
    title: "Photo Resizer",
    description: "Make photos fit what Listing Data Entry accepts: at least 1500 pixels on the shorter side, under 20 MB, and JPEG or PNG. " +
      "A photo that is too small is enlarged, one that is too large in file size is saved again as a smaller JPEG, and WebP and HEIC photos (iPhone) become JPEG. A photo that is already fine is copied unchanged. " +
      "The results go into a new folder beside the first photo (Photos_Resized unless folder_name says otherwise); the originals are not changed.",
    inputSchema: {
      type: "object",
      properties: {
        files: { type: "array", minItems: 1, items: { type: "string" }, description: "Full paths of the photos (.jpg, .jpeg, .png, .webp, .heic), or of folders: a folder means every photo directly inside it." },
        folder_name: { type: "string", description: "Name of the folder the results are saved in, beside the first photo. Letters, digits, _ and - only. Default Photos_Resized." },
        output_folder: { type: "string", description: "Full path of a folder to save the results in, instead of folder_name beside the first photo." },
        overwrite: { type: "boolean", description: "Replace photos of the same name already in the output folder. Default false: the new file gets a number added to its name." },
      },
      required: ["files"], additionalProperties: false,
    },
    run,
  },
];
