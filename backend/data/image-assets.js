const fs = require("node:fs");
const path = require("node:path");

const ROOT_DIR = path.resolve(__dirname, "..", "..");
const FRONTEND_ASSETS_DIR = path.join(ROOT_DIR, "frontend", "assets");
const IMAGE_EXTENSIONS = new Set([".gif", ".jpeg", ".jpg", ".png", ".svg", ".webp"]);

const assetDirectories = {
  roles: path.join(FRONTEND_ASSETS_DIR, "roles"),
  scripts: path.join(FRONTEND_ASSETS_DIR, "scripts"),
};

// The pictures of a script made from the big ones (scripts/generate-script-art.py): art/<id>-<kind>.webp. A banner also
// has a small copy, <id>-banner-small.webp, and a title an outlined one, <id>-title-outline.webp: they are there whenever
// the picture is and not listed by themselves.
const SCRIPT_ART_DIRECTORY = path.join(assetDirectories.scripts, "art");
const SCRIPT_ART_KINDS = ["title", "banner", "cover", "sheet"];

function isRemoteImage(value) {
  return /^https?:\/\//i.test(String(value || "").trim());
}

// directory -> { mtimeMs, files }. Asked once for each of the thousands of roles: the directory is only read again after
// a file was added or removed, which changes its time.
const listings = new Map();

function listImages(directory) {
  const mtimeMs = fs.statSync(directory, { throwIfNoEntry: false })?.mtimeMs;
  if (mtimeMs === undefined) return new Map();
  const known = listings.get(directory);
  if (known?.mtimeMs === mtimeMs) return known.files;

  const files = new Map(
    fs
      .readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
      .map((entry) => [entry.name.slice(0, entry.name.indexOf(".")), entry.name]),
  );
  listings.set(directory, { mtimeMs, files });
  return files;
}

function findCachedImage(kind, id) {
  const directory = assetDirectories[kind];
  const itemId = String(id || "").trim();
  const file = directory && itemId ? listImages(directory).get(itemId) : "";
  return file ? `/assets/${kind}/${file}` : "";
}

// Which of them are stored for this script, in the order of SCRIPT_ART_KINDS.
function findScriptArt(id) {
  const files = listImages(SCRIPT_ART_DIRECTORY);
  return SCRIPT_ART_KINDS.filter((kind) => files.has(`${id}-${kind}`));
}

// Width and height from the first bytes of a WebP, or null. https://developers.google.com/speed/webp/docs/riff_container
function readWebpSize(header) {
  if (header.toString("latin1", 0, 4) !== "RIFF" || header.toString("latin1", 8, 12) !== "WEBP") return null;
  switch (header.toString("latin1", 12, 16)) {
    case "VP8 ":
      return [header.readUInt16LE(26) & 0x3fff, header.readUInt16LE(28) & 0x3fff];
    case "VP8L": {
      const bits = header.readUInt32LE(21);
      return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
    }
    case "VP8X":
      return [header.readUIntLE(24, 3) + 1, header.readUIntLE(27, 3) + 1];
    default:
      return null;
  }
}

/**
 * [width, height] of a script's banner, or null without one. They come in two shapes, and the page has to keep the right
 * place free before the picture is there.
 */
function readBannerSize(id) {
  const file = listImages(SCRIPT_ART_DIRECTORY).get(`${id}-banner`);
  if (!file) return null;
  const header = Buffer.alloc(30);
  const descriptor = fs.openSync(path.join(SCRIPT_ART_DIRECTORY, file), "r");
  try {
    fs.readSync(descriptor, header, 0, header.length, 0);
  } finally {
    fs.closeSync(descriptor);
  }
  return readWebpSize(header);
}

function resolveCatalogImage(item, kind) {
  const sourceImage = String(item?.image || "").trim();
  if (!sourceImage) {
    return {
      image: "",
      imageCached: false,
      sourceImageUrl: "",
    };
  }

  if (!isRemoteImage(sourceImage)) {
    return {
      image: sourceImage,
      imageCached: sourceImage.startsWith("/assets/"),
      sourceImageUrl: "",
    };
  }

  const cachedImage = findCachedImage(kind, item.id);
  return {
    image: cachedImage || sourceImage,
    imageCached: Boolean(cachedImage),
    sourceImageUrl: sourceImage,
  };
}

function withResolvedImage(item, kind) {
  const { image, imageCached, sourceImageUrl } = resolveCatalogImage(item, kind);
  return {
    ...item,
    image,
    ...(imageCached ? { imageCached: true } : {}),
    ...(sourceImageUrl ? { sourceImageUrl } : {}),
  };
}

function getImageAssetDirectories() {
  return Object.values(assetDirectories);
}

module.exports = {
  SCRIPT_ART_DIRECTORY,
  SCRIPT_ART_KINDS,
  findCachedImage,
  findScriptArt,
  getImageAssetDirectories,
  isRemoteImage,
  readBannerSize,
  readWebpSize,
  withResolvedImage,
};
