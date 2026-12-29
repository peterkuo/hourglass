// Procedural Studio Hourglass icon generator (180, 192, 512 PNG, zero external deps).
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;

function roundBoxDist(px, py, cx, cy, hx, hy, r) {
  const dx = Math.abs(px - cx) - hx + r;
  const dy = Math.abs(py - cy) - hy + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function glassOuterR(ny) {
  // ny in [-1, 1] across glass span
  const ay = Math.abs(ny);
  const y2 = ny * ny;
  const u = clamp01((ay - 0.56) / 0.44);
  const tap = u * u * (3 - 2 * u);
  return 0.044 + 0.178 * (1 - Math.exp(-y2 / 0.072)) - 0.058 * tap * tap;
}

function glassInnerR(ny) {
  const ay = Math.abs(ny);
  if (ay >= 0.975) return 0;
  const y2 = ny * ny;
  const wall = 0.013 + 0.016 * Math.exp(-y2 / 0.025);
  const dome = ay > 0.89 ? Math.sqrt(Math.max(0, 1 - Math.pow((ay - 0.89) / 0.085, 2))) : 1;
  return Math.max(0, (glassOuterR(ny) - wall) * dome);
}

function renderPixel(u, v) {
  // Warm studio stone background with soft key vignette
  const rg = Math.hypot(u - 0.48, (v - 0.44) * 0.92);
  let r = mix(228, 174, clamp01(rg * 1.18));
  let g = mix(222, 168, clamp01(rg * 1.18));
  let b = mix(212, 159, clamp01(rg * 1.18));

  const topCapY = 0.155;
  const botCapY = 0.845;
  const glassTop = 0.19;
  const glassBot = 0.81;
  const midY = 0.5 * (glassTop + glassBot);
  const halfH = 0.5 * (glassBot - glassTop);

  // Soft contact shadow on studio table under bottom walnut disc
  const shD = Math.hypot((u - 0.51) * 0.88, (v - 0.875) * 3.8);
  const shA = smoothstep(0.31, 0.06, shD);
  r = mix(r, r * 0.62, shA * 0.52);
  g = mix(g, g * 0.61, shA * 0.52);
  b = mix(b, b * 0.60, shA * 0.52);

  // Rear brass pillar (subtle golden rod behind clear glass)
  if (v >= topCapY + 0.02 && v <= botCapY - 0.02) {
    const rearX = 0.465;
    const dRear = Math.abs(u - rearX);
    const aRear = smoothstep(0.011, 0.005, dRear);
    if (aRear > 0) {
      const sh = 0.5 + 0.5 * Math.cos((u - rearX) * 280);
      r = mix(r, mix(132, 218, sh), aRear * 0.78);
      g = mix(g, mix(104, 184, sh), aRear * 0.78);
      b = mix(b, mix(58, 118, sh), aRear * 0.78);
    }
  }

  // Borosilicate glass bulb & warm quartz sand
  if (v >= glassTop - 0.01 && v <= glassBot + 0.01) {
    const ny = (midY - v) / halfH; // +1 at top, -1 at bottom
    const dx = u - 0.5;
    const ax = Math.abs(dx);
    const rOut = glassOuterR(ny);
    const rIn = glassInnerR(ny);

    const outAlpha = smoothstep(rOut + 0.005, rOut - 0.004, ax);
    if (outAlpha > 0) {
      const nx = clamp01(ax / Math.max(0.001, rOut)) * (dx < 0 ? -1 : 1);
      const nz = Math.sqrt(Math.max(0, 1 - nx * nx));

      // Crystal-clear glass interior refraction tint (almost pure transparent at center!)
      let gr = r * 0.985 + 3;
      let gg = g * 0.990 + 4;
      let gb = b * 0.992 + 5;

      // Sand inside inner cavity
      if (ax < rIn + 0.003 && Math.abs(ny) < 0.97) {
        const inMask = smoothstep(rIn + 0.003, rIn - 0.004, ax);
        let sandMask = 0;
        let sandShade = 0.65;

        if (ny > 0) {
          // Upper draining sand with central funnel crater
          const hTop = 0.44 + 0.56 * ax;
          if (ny < hTop) {
            sandMask = smoothstep(hTop + 0.012, hTop - 0.012, ny);
            const craterShadow = smoothstep(0.14, 0.0, ax) * smoothstep(0.28, 0.52, ny);
            sandShade = clamp01(0.76 - nx * 0.24 - craterShadow * 0.22);
          }
        } else {
          // Lower accumulating sand cone (32 deg angle of repose)
          const hBot = -0.44 - 0.92 * ax;
          if (ny < hBot) {
            sandMask = smoothstep(hBot + 0.012, hBot - 0.012, ny);
            sandShade = clamp01(0.78 - nx * 0.28 + (ny + 0.95) * 0.10);
          }
        }

        // Falling fine sand stream through neck down to lower cone peak
        if (ny <= 0.04 && ny >= -0.46) {
          const streamA = smoothstep(0.010, 0.003, ax);
          if (streamA > sandMask) {
            sandMask = streamA * 0.92;
            sandShade = 0.86;
          }
        }

        if (sandMask > 0) {
          const sr = mix(156, 236, sandShade);
          const sg = mix(121, 198, sandShade);
          const sb = mix(76, 142, sandShade);
          gr = mix(gr, sr, sandMask * inMask);
          gg = mix(gg, sg, sandMask * inMask);
          gb = mix(gb, sb, sandMask * inMask);
        }
      }

      // Double-wall borosilicate rim & left studio softbox strip highlight
      const fresnel = Math.pow(1 - nz, 3.6);
      const wallBand = smoothstep(rIn - 0.004, rIn + 0.005, ax) * smoothstep(rOut + 0.002, rOut - 0.005, ax);
      const leftStrip = Math.exp(-Math.pow((nx + 0.62) / 0.13, 2)) * (1 - 0.25 * ny * ny);
      const rightRim = Math.exp(-Math.pow((nx - 0.78) / 0.09, 2)) * 0.55;
      const spec = fresnel * 0.52 + wallBand * 0.18 + leftStrip * 0.68 + rightRim * 0.35;

      gr = mix(gr, 252, clamp01(spec));
      gg = mix(gg, 251, clamp01(spec));
      gb = mix(gb, 248, clamp01(spec));

      r = mix(r, gr, outAlpha);
      g = mix(g, gg, outAlpha);
      b = mix(b, gb, outAlpha);
    }
  }

  // Front left & right polished brass pillars
  for (const px of [0.255, 0.745]) {
    if (v >= topCapY + 0.015 && v <= botCapY - 0.015) {
      const d = Math.abs(u - px);
      const a = smoothstep(0.016, 0.008, d);
      if (a > 0) {
        const nx = (u - px) / 0.016;
        const sheen = Math.pow(Math.max(0, 1 - Math.abs(nx + 0.28)), 2.4);
        const brR = mix(118, 248, sheen);
        const brG = mix(88, 218, sheen);
        const brB = mix(42, 142, sheen);
        r = mix(r, brR, a);
        g = mix(g, brG, a);
        b = mix(b, brB, a);
      }
    }
  }

  // Recessed brass collar ferrules at top & bottom glass seats
  for (const cy of [glassTop + 0.004, glassBot - 0.004]) {
    const cd = roundBoxDist(u, v, 0.5, cy, 0.138, 0.013, 0.005);
    const ca = smoothstep(0.005, -0.002, cd);
    if (ca > 0) {
      const sheen = 0.5 + 0.5 * Math.cos((u - 0.44) * 14);
      r = mix(r, mix(136, 236, sheen), ca);
      g = mix(g, mix(106, 202, sheen), ca);
      b = mix(b, mix(54, 126, sheen), ca);
    }
  }

  // Oiled American Black Walnut circular end caps (top & bottom)
  for (const cy of [topCapY, botCapY]) {
    const wd = roundBoxDist(u, v, 0.5, cy, 0.285, 0.031, 0.014);
    const wa = smoothstep(0.006, -0.003, wd);
    if (wa > 0) {
      const grain = 0.5 + 0.5 * Math.sin(u * 52 + Math.sin(v * 110) * 1.3);
      const bevel = smoothstep(cy + 0.01, cy - 0.028, v);
      const sideLight = 1 - 0.32 * Math.abs(u - 0.44);
      const wr = (mix(58, 96, grain * 0.6) + bevel * 30) * sideLight;
      const wg = (mix(36, 62, grain * 0.6) + bevel * 21) * sideLight;
      const wb = (mix(23, 40, grain * 0.6) + bevel * 14) * sideLight;
      r = mix(r, wr, wa);
      g = mix(g, wg, wa);
      b = mix(b, wb, wa);
    }
  }

  return [
    Math.round(clamp01(r / 255) * 255),
    Math.round(clamp01(g / 255) * 255),
    Math.round(clamp01(b / 255) * 255)
  ];
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  const data = Buffer.alloc((n * 3 + 1) * n);
  for (let y = 0; y < n; y++) {
    const rowOff = y * (n * 3 + 1);
    data[rowOff] = 0;
    const v = (y + 0.5) / n;
    for (let x = 0; x < n; x++) {
      const u = (x + 0.5) / n;
      const [r, g, b] = renderPixel(u, v);
      const off = rowOff + 1 + x * 3;
      data[off] = r;
      data[off + 1] = g;
      data[off + 2] = b;
    }
  }
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(n), u32(n), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(data)),
    chunk('IEND', Buffer.alloc(0))
  ]);
  writeFileSync('icons/app-' + n + '.png', png);
}
