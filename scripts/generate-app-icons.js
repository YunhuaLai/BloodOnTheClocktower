#!/usr/bin/env node
// Generates the app icons in frontend/assets/icons/ (the Web App Manifest's icons, the iOS
// apple-touch-icon and the SVG favicon) from one hand-written drawing: a clock tower on the brand
// mark's red, the same red square with a dark border as .brand-mark (frontend/styles/base.css) in the light
// palette. The icons do not follow dark mode.
//
// Only Node built-ins: the drawing is a handful of rectangles, circles and polygons, so this script
// rasterises them itself (4x4 supersampling per pixel) and writes the PNGs with node:zlib. The same
// shape list is written out as icon.svg, so the PNGs and the SVG cannot drift apart.
//
//   node scripts/generate-app-icons.js          # dry run: says which files would change
//   node scripts/generate-app-icons.js --write  # writes them
//
// The generated files are committed; run this again only after changing the drawing below.

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const OUTPUT_DIR = path.resolve(__dirname, "..", "frontend", "assets", "icons");
const DESIGN_SIZE = 512;
const CENTER = DESIGN_SIZE / 2;
const SUPERSAMPLE = 4;

// The light palette's --red, --ink and --paper (frontend/styles/theme.css).
const RED = "#b21f2d";
const INK = "#151515";
const PAPER = "#f4f5f1";

// The clock tower, in a 512 x 512 design space, back to front.
function clockTower() {
  const handWidth = 11;
  return [
    // Roof, with a round red window.
    { type: "polygon", points: [[256, 88], [340, 184], [172, 184]], fill: PAPER },
    { type: "circle", cx: 256, cy: 150, r: 11, fill: RED },
    // Tower body.
    { type: "rect", x: 188, y: 176, w: 136, h: 232, fill: PAPER },
    // Clock face: dark rim, light dial, dark hands (a few minutes before midnight).
    { type: "circle", cx: 256, cy: 262, r: 52, fill: INK },
    { type: "circle", cx: 256, cy: 262, r: 41, fill: PAPER },
    hand(256, 262, 0, 30, handWidth, INK),
    hand(256, 262, -50, 35, handWidth * 0.8, INK),
    { type: "circle", cx: 256, cy: 262, r: 8, fill: INK },
    // Arched door.
    { type: "rect", x: 234, y: 352, w: 44, h: 50, fill: RED },
    { type: "circle", cx: 256, cy: 352, r: 22, fill: RED },
    // Base step.
    { type: "rect", x: 164, y: 396, w: 184, h: 32, fill: PAPER },
  ];
}

// A clock hand from (cx, cy) pointing at angleDegrees (0 = twelve o'clock, clockwise), as a polygon.
function hand(cx, cy, angleDegrees, length, width, fill) {
  const angle = (angleDegrees * Math.PI) / 180;
  const dx = Math.sin(angle);
  const dy = -Math.cos(angle);
  const nx = -dy * (width / 2);
  const ny = dx * (width / 2);
  const back = 4;
  const start = [cx - dx * back, cy - dy * back];
  const end = [cx + dx * length, cy + dy * length];
  return {
    type: "polygon",
    points: [
      [start[0] + nx, start[1] + ny],
      [end[0] + nx, end[1] + ny],
      [end[0] - nx, end[1] - ny],
      [start[0] - nx, start[1] - ny],
    ],
    fill,
  };
}

function scaleShape(shape, factor) {
  const s = (value) => CENTER + (value - CENTER) * factor;
  switch (shape.type) {
    case "rect":
      return { ...shape, x: s(shape.x), y: s(shape.y), w: shape.w * factor, h: shape.h * factor, r: (shape.r || 0) * factor };
    case "circle":
      return { ...shape, cx: s(shape.cx), cy: s(shape.cy), r: shape.r * factor };
    case "polygon":
      return { ...shape, points: shape.points.map(([x, y]) => [s(x), s(y)]) };
    default:
      throw new Error(`Unknown shape ${shape.type}`);
  }
}

// "any" icons: the brand mark itself, a rounded red square with a dark border on transparency.
function roundedMark() {
  return [
    { type: "rect", x: 0, y: 0, w: 512, h: 512, r: 112, fill: INK },
    { type: "rect", x: 24, y: 24, w: 464, h: 464, r: 90, fill: RED },
    ...clockTower(),
  ];
}

// Maskable / apple-touch-icon: full-bleed red (the platform cuts its own shape), the drawing shrunk
// to stay inside the maskable safe zone (a circle of 40% of the size around the centre).
function fullBleed() {
  return [
    { type: "rect", x: 0, y: 0, w: 512, h: 512, fill: RED },
    ...clockTower().map((shape) => scaleShape(shape, 0.88)),
  ];
}

const OUTPUTS = [
  { file: "icon.svg", shapes: roundedMark, svg: true },
  { file: "icon-96.png", shapes: roundedMark, size: 96 },
  { file: "icon-192.png", shapes: roundedMark, size: 192 },
  { file: "icon-512.png", shapes: roundedMark, size: 512 },
  { file: "icon-maskable-192.png", shapes: fullBleed, size: 192 },
  { file: "icon-maskable-512.png", shapes: fullBleed, size: 512 },
  { file: "apple-touch-icon.png", shapes: fullBleed, size: 180 },
];

// --- Rasterising -------------------------------------------------------------------------------------

function parseColor(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

function insideRect(shape, x, y) {
  if (x < shape.x || y < shape.y || x > shape.x + shape.w || y > shape.y + shape.h) {
    return false;
  }
  const r = Math.min(shape.r || 0, shape.w / 2, shape.h / 2);
  if (!r) {
    return true;
  }
  const cx = Math.min(Math.max(x, shape.x + r), shape.x + shape.w - r);
  const cy = Math.min(Math.max(y, shape.y + r), shape.y + shape.h - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function insidePolygon(points, x, y) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function contains(shape, x, y) {
  switch (shape.type) {
    case "rect":
      return insideRect(shape, x, y);
    case "circle":
      return (x - shape.cx) ** 2 + (y - shape.cy) ** 2 <= shape.r * shape.r;
    case "polygon":
      return insidePolygon(shape.points, x, y);
    default:
      throw new Error(`Unknown shape ${shape.type}`);
  }
}

function bounds(shape) {
  switch (shape.type) {
    case "rect":
      return [shape.x, shape.y, shape.x + shape.w, shape.y + shape.h];
    case "circle":
      return [shape.cx - shape.r, shape.cy - shape.r, shape.cx + shape.r, shape.cy + shape.r];
    case "polygon": {
      const xs = shape.points.map(([x]) => x);
      const ys = shape.points.map(([, y]) => y);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    }
    default:
      throw new Error(`Unknown shape ${shape.type}`);
  }
}

// RGBA pixels (straight alpha). Every fill is opaque, so a pixel's colour is the mean of the colours of
// its covered subsamples and its alpha the covered fraction. Only the shapes whose bounding box touches a
// pixel are tested; a pixel that lies wholly inside the topmost of them (every shape here is convex, so
// its four corners are enough) is filled without supersampling.
function rasterize(shapes, size) {
  const fills = shapes.map((shape) => parseColor(shape.fill));
  const boxes = shapes.map(bounds);
  const pixels = Buffer.alloc(size * size * 4);
  const unit = DESIGN_SIZE / size;
  const samples = SUPERSAMPLE * SUPERSAMPLE;

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      const left = px * unit;
      const top = py * unit;
      const right = left + unit;
      const bottom = top + unit;
      const candidates = [];
      for (let index = shapes.length - 1; index >= 0; index -= 1) {
        const [x0, y0, x1, y1] = boxes[index];
        if (x0 < right && x1 > left && y0 < bottom && y1 > top) {
          candidates.push(index);
        }
      }
      const offset = (py * size + px) * 4;
      if (!candidates.length) {
        continue;
      }
      const topmost = shapes[candidates[0]];
      if (
        contains(topmost, left, top) &&
        contains(topmost, right, top) &&
        contains(topmost, left, bottom) &&
        contains(topmost, right, bottom)
      ) {
        const color = fills[candidates[0]];
        pixels[offset] = color[0];
        pixels[offset + 1] = color[1];
        pixels[offset + 2] = color[2];
        pixels[offset + 3] = 255;
        continue;
      }

      let covered = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy += 1) {
        for (let sx = 0; sx < SUPERSAMPLE; sx += 1) {
          const x = (px + (sx + 0.5) / SUPERSAMPLE) * unit;
          const y = (py + (sy + 0.5) / SUPERSAMPLE) * unit;
          for (const index of candidates) {
            if (contains(shapes[index], x, y)) {
              const color = fills[index];
              covered += 1;
              r += color[0];
              g += color[1];
              b += color[2];
              break;
            }
          }
        }
      }
      if (covered) {
        pixels[offset] = Math.round(r / covered);
        pixels[offset + 1] = Math.round(g / covered);
        pixels[offset + 2] = Math.round(b / covered);
        pixels[offset + 3] = Math.round((covered / samples) * 255);
      }
    }
  }
  return pixels;
}

// --- PNG encoding ------------------------------------------------------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(pixels, size) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  // compression, filter and interlace methods stay 0

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (stride + 1)] = 0; // filter: none
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// --- SVG ---------------------------------------------------------------------------------------------

function number(value) {
  return String(Math.round(value * 100) / 100);
}

function svgElement(shape) {
  switch (shape.type) {
    case "rect": {
      const radius = shape.r ? ` rx="${number(shape.r)}"` : "";
      return `<rect x="${number(shape.x)}" y="${number(shape.y)}" width="${number(shape.w)}" height="${number(shape.h)}"${radius} fill="${shape.fill}"/>`;
    }
    case "circle":
      return `<circle cx="${number(shape.cx)}" cy="${number(shape.cy)}" r="${number(shape.r)}" fill="${shape.fill}"/>`;
    case "polygon":
      return `<polygon points="${shape.points.map(([x, y]) => `${number(x)},${number(y)}`).join(" ")}" fill="${shape.fill}"/>`;
    default:
      throw new Error(`Unknown shape ${shape.type}`);
  }
}

function renderSvg(shapes) {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${DESIGN_SIZE} ${DESIGN_SIZE}">`,
    ...shapes.map((shape) => `  ${svgElement(shape)}`),
    "</svg>",
    "",
  ].join("\n");
}

// --- Reading the committed files back ----------------------------------------------------------------

// Width, height and RGBA pixels of a PNG as this script writes it (8-bit RGBA, not interlaced, filter type
// 0 on every row), or null for anything else, a broken file or a bad chunk CRC included.
function decodePng(buffer) {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buffer.length < 8 || signature.some((byte, index) => buffer[index] !== byte)) {
    return null;
  }
  let offset = 8;
  let header = null;
  const data = [];
  let ended = false;
  while (offset + 12 <= buffer.length && !ended) {
    const length = buffer.readUInt32BE(offset);
    if (offset + 12 + length > buffer.length) {
      return null;
    }
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const body = buffer.subarray(offset + 4, offset + 8 + length);
    if (buffer.readUInt32BE(offset + 8 + length) !== crc32(body)) {
      return null;
    }
    const content = body.subarray(4);
    if (type === "IHDR") {
      header = {
        width: content.readUInt32BE(0),
        height: content.readUInt32BE(4),
        bitDepth: content[8],
        colorType: content[9],
        interlace: content[12],
      };
    } else if (type === "IDAT") {
      data.push(content);
    } else if (type === "IEND") {
      ended = true;
    }
    offset += 12 + length;
  }
  if (!header || !ended || header.bitDepth !== 8 || header.colorType !== 6 || header.interlace !== 0) {
    return null;
  }

  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(data));
  } catch (error) {
    return null;
  }
  const stride = header.width * 4;
  if (raw.length !== (stride + 1) * header.height) {
    return null;
  }
  const pixels = Buffer.alloc(stride * header.height);
  for (let y = 0; y < header.height; y += 1) {
    if (raw[y * (stride + 1)] !== 0) {
      return null;
    }
    raw.copy(pixels, y * stride, y * (stride + 1) + 1, (y + 1) * (stride + 1));
  }
  return { width: header.width, height: header.height, pixels };
}

// --- Main --------------------------------------------------------------------------------------------

function render(output) {
  const shapes = output.shapes();
  return output.svg ? Buffer.from(renderSvg(shapes)) : encodePng(rasterize(shapes, output.size), output.size);
}

// Whether the committed file already holds what the drawing gives. PNGs are compared by their pixels,
// not their bytes: zlib builds of different Node versions may compress the same pixels differently. The
// SVG is compared as text, ignoring CRLF line endings (a Windows checkout with core.autocrlf).
function isUpToDate(output, current) {
  if (!current) {
    return false;
  }
  const shapes = output.shapes();
  if (output.svg) {
    return current.toString("utf8").replace(/\r\n/g, "\n") === renderSvg(shapes);
  }
  const image = decodePng(current);
  return Boolean(
    image &&
      image.width === output.size &&
      image.height === output.size &&
      image.pixels.equals(rasterize(shapes, output.size)),
  );
}

function main() {
  const write = process.argv.includes("--write");
  let changed = 0;

  OUTPUTS.forEach((output) => {
    const filePath = path.join(OUTPUT_DIR, output.file);
    const current = fs.existsSync(filePath) ? fs.readFileSync(filePath) : null;
    if (isUpToDate(output, current)) {
      console.log(`unchanged  ${output.file}`);
      return;
    }
    changed += 1;
    const content = render(output);
    if (write) {
      fs.mkdirSync(OUTPUT_DIR, { recursive: true });
      fs.writeFileSync(filePath, content);
    }
    console.log(`${write ? "written" : "would write"}  ${output.file} (${content.length} bytes)`);
  });

  if (changed && !write) {
    console.log("\nDry run: these icons are out of date. Run `npm run icons:generate` to write them.");
    // Like the other checks, so this can gate a commit or CI.
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main();
}

module.exports = { OUTPUTS, crc32, decodePng, encodePng, isUpToDate, rasterize, render, renderSvg };
