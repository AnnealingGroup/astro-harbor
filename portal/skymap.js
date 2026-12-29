/* StarWhisper • Galactocentric model in kpc. WebGL and Canvas share the same
   seeded populations, perspective camera and disk-space illumination map. */
(function () {
  "use strict";
  const RA_NGP = 192.85948, DEC_NGP = 27.12825, L_NCP = 122.93192;
  const RAD = Math.PI / 180, TAU = 2 * Math.PI;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function seededRand(seed) {
    let s = seed >>> 0;
    return function () {
      s = (1664525 * s + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function smoothstep(x) {
    const t = Math.max(0, Math.min(1, x));
    return t * t * (3 - 2 * t);
  }

  // Same J2000 convention and input formats as server/app.py.
  function parseRaDeg(value) {
    const text = String(value).trim().replace(/^ra\s*/i, "");
    if (/^\+?(?:\d+(?:\.\d*)?|\.\d+)\s*°?$/.test(text)) {
      const degrees = parseFloat(text);
      return degrees <= 360 ? degrees % 360 : null;
    }
    const hms = /^(\d{1,2})h\s*(\d{1,2})m(?:\s*(\d+(?:\.\d+)?)s)?$/i.exec(text);
    if (!hms) return null;
    const h = +hms[1], m = +hms[2], s = +(hms[3] || 0);
    return h < 24 && m < 60 && s < 60 ? 15 * (h + m / 60 + s / 3600) : null;
  }

  function parseDecDeg(value) {
    const text = String(value).trim().replace(/−/g, "-").replace(/^dec\s*/i, "");
    if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)\s*°?$/.test(text)) {
      const degrees = parseFloat(text);
      return Math.abs(degrees) <= 90 ? degrees : null;
    }
    const dms = /^([+-]?\d{1,2})°\s*(\d{1,2})['′](?:\s*(\d+(?:\.\d+)?)["″])?$/.exec(text);
    if (!dms) return null;
    const d = Math.abs(+dms[1]), m = +dms[2], s = +(dms[3] || 0);
    const degrees = d + m / 60 + s / 3600;
    if (degrees > 90 || m >= 60 || s >= 60) return null;
    return dms[1][0] === "-" ? -degrees : degrees;
  }

  function eqToGalactic(ra, dec) {
    const delta = (ra - RA_NGP) * RAD, d = dec * RAD, p = DEC_NGP * RAD;
    const x = Math.sin(d) * Math.cos(p) - Math.cos(d) * Math.sin(p) * Math.cos(delta);
    const y = Math.cos(d) * Math.sin(delta);
    const z = Math.sin(d) * Math.sin(p) + Math.cos(d) * Math.cos(p) * Math.cos(delta);
    const l = (L_NCP - Math.atan2(y, x) / RAD + 360) % 360;
    return { l, b: Math.asin(clamp(z, -1, 1)) / RAD };
  }

  function classifyDiscoveryMarker(d) {
    if (d.category === "exoplanet") return "exoplanet";
    const label = String(d.categoryLabel || "") + " " + String(d.categoryLabelEn || "") + " " + String(d.title || "");
    if (d.category === "variability" || d.category === "artifact" ||
        /光变|variab|flare|artifact|系统效应|扫频|周期|变星|谐波/i.test(label)) return "variability";
    return "blackhole";
  }

  function surface(width, height = width) {
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    return c;
  }

  const SPECTRA = ["#b9d8ff", "#edf4ff", "#fffbf2", "#ffe8be", "#ffd093", "#ffb584"];

  function makePSF(hex, bright) {
    const rgb = hex.match(/\w\w/g).map(pair => parseInt(pair, 16));
    const size = 96, sprite = surface(size), g = sprite.getContext("2d");
    const pixels = g.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      const x = Math.abs((i % size + 0.5) * 2 / size - 1);
      const y = Math.abs((Math.floor(i / size) + 0.5) * 2 / size - 1);
      const r = Math.hypot(x, y);
      // Moffat seeing disk (alpha = 0.122, beta = 2.6) plus scattered light.
      const core = Math.pow(1 + (r / 0.122) ** 2, -2.6);
      const wing = 0.25 * Math.exp(-5.1 * r) * (1 - smoothstep((r - 0.65) / 0.35));
      const needle = bright ? 0.36 * Math.exp(-Math.min(x, y) * 46) * (1 - Math.max(x, y)) ** 2 : 0;
      for (let c = 0; c < 3; c++) {
        pixels.data[4 * i + c] = rgb[c] + (255 - rgb[c]) * core ** 0.8;
      }
      pixels.data[4 * i + 3] = 255 * (core + wing + needle);
    }
    g.putImageData(pixels, 0, 0);
    // Box-filter in stages so even a sub-pixel star retains its flux on a 1x screen.
    const levels = [sprite];
    for (let n = size / 2; n >= 6; n /= 2) {
      const mip = surface(n);
      mip.getContext("2d").drawImage(levels[0], 0, 0, n, n);
      levels.unshift(mip);
    }
    return levels;
  }

  function drawPSF(g, levels, x, y, size, opacity, dpr) {
    const px = size * dpr;
    const image = levels[px <= 7 ? 0 : px <= 14 ? 1 : px <= 28 ? 2 : px <= 56 ? 3 : 4];
    g.globalAlpha = Math.min(1, opacity);
    g.drawImage(image, x - size / 2, y - size / 2, size, size);
  }

  // Bake the lens, host orbit and beacon halos once at four samples per CSS pixel.
  function makeMarker(kind) {
    const sprite = surface(192), g = sprite.getContext("2d");
    g.setTransform(4, 0, 0, 4, 96, 96);
    const hole = kind === "blackhole", planet = kind === "exoplanet";
    const radius = hole ? 18 : planet ? 22 : 16.5;
    const glow = g.createRadialGradient(0, 0, 0, 0, 0, radius);
    glow.addColorStop(0, hole ? "#ffedb9b0" : planet ? "#b9d8ffb8" : "#9be7e8cc");
    glow.addColorStop(0.31, hole ? "#ffbf684e" : planet ? "#458dff2b" : "#779aff40");
    glow.addColorStop(0.57, hole ? "#cf792612" : planet ? "#79baff12" : "#a095ff0a");
    glow.addColorStop(1, "transparent");
    g.fillStyle = glow;
    g.fillRect(-24, -24, 48, 48);
    if (hole) {
      g.rotate(-0.32);
      const disk = g.createLinearGradient(-10, 0, 10, 0);
      disk.addColorStop(0, "#ffb35a00");
      disk.addColorStop(0.27, "#fff5c7ad");
      disk.addColorStop(0.78, "#ffc27b78");
      disk.addColorStop(1, "#ffb35a00");
      g.strokeStyle = disk;
      g.lineWidth = 0.5;
      g.beginPath();
      g.ellipse(0, 0, 10, 1.85, 0, 0, TAU);
      g.stroke();

      // Offset the shadow toward the receding limb to taper the bright crescent.
      const ring = g.createLinearGradient(-4.3, -3, 4.3, 3);
      ring.addColorStop(0, "#fffef1");
      ring.addColorStop(0.16, "#ffedbd");
      ring.addColorStop(0.46, "#e5aa62");
      ring.addColorStop(1, "#8b522d");
      g.fillStyle = ring;
      g.beginPath();
      g.arc(0, 0, 5.3, 0, TAU);
      g.fill();
      g.fillStyle = "#000";
      g.beginPath();
      g.arc(0.38, 0.26, 4.4, 0, TAU);
      g.fill();
    } else if (planet) {
      g.rotate(-0.55);
      const orbit = g.createLinearGradient(-10, -4, 10, 4);
      orbit.addColorStop(0, "#d2eeffef");
      orbit.addColorStop(0.55, "#94cbff57");
      orbit.addColorStop(1, "#a6d5ffed");
      g.strokeStyle = orbit;
      g.lineWidth = 0.9;
      g.beginPath();
      g.ellipse(0, 0, 10.5, 5, 0, 0, TAU);
      g.stroke();
    }
    return sprite;
  }

  const SUN = [0, -8.2, 0.02], CENTER = [0, 0, 0];
  const BAR = -63 * RAD, PITCH = 12.5 * RAD;
  const COLORS = SPECTRA.map(hex => hex.match(/\w\w/g).map(c => parseInt(c, 16) / 255));
  const GALAXY_STARS = 32000, HALO_STARS = 1200;
  const MAP_SIZE = 128, MAP_SPAN = 36;

  // Column-major matrix. The last row gives relative perspective depth.
  function camera(w, h, yaw, pitch) {
    const c = Math.cos(yaw), s = Math.sin(yaw), p = Math.sin(pitch), q = Math.cos(pitch);
    const a = Math.cos(-9 * RAD), b = Math.sin(-9 * RAD);
    const basis = new Float32Array([
      a * c + b * p * s, b * c - a * p * s, s * q / 58,
      -a * s + b * p * c, -b * s - a * p * c, c * q / 58,
      b * q, -a * q, -p / 58
    ]);
    const small = smoothstep((830 - w) / 470);
    const scale = Math.min(w * (0.032 + small * 0.004), h * 0.073);
    const cx = w * (0.579 - small * 0.06), cy = h * (0.541 + small * 0.12);
    return { w, h, basis, cx, cy, scale };
  }

  function project(cam, xyz, out = {}) {
    const m = cam.basis, x = xyz[0], y = xyz[1], z = xyz[2];
    const k = cam.scale / (1 + m[2] * x + m[5] * y + m[8] * z);
    out.x = cam.cx + k * (m[0] * x + m[3] * y + m[6] * z);
    out.y = cam.cy + k * (m[1] * x + m[4] * y + m[7] * z);
    out.k = k;
    return out;
  }

  function diskIntersection(cam, sx, sy) {
    // Invert the perspective homography on z=0, including roll and foreshortening.
    const m = cam.basis, u = (sx - cam.cx) / cam.scale, v = (sy - cam.cy) / cam.scale;
    const a = m[0] - u * m[2], b = m[3] - u * m[5];
    const c = m[1] - v * m[2], d = m[4] - v * m[5];
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-8) return null;
    const x = (d * u - b * v) / det, y = (a * v - c * u) / det;
    return x * x + y * y <= 256 ? [x, y, 0] : null;
  }

  function polar(r, angle, z) {
    return [r * Math.cos(angle), r * Math.sin(angle), z];
  }

  // Scutum–Centaurus, Perseus, Sagittarius–Carina, Norma–Outer.
  // Two secondary ridges bifurcate outside the bar instead of crossing it.
  function spiral(arm, r) {
    const branch = arm >= 2 ? 1.53 * smoothstep((r - 3.2) / 3.5) : 0;
    return BAR + (arm % 2) * Math.PI + Math.log(r / 3.2) / Math.tan(PITCH)
      + branch + 0.064 * Math.sin(1.36 * r + arm * 2.2);
  }

  function warp(r, angle) {
    return 0.49 * smoothstep((r - 9) / 6) * Math.sin(angle - 0.36);
  }

  function galaxy() {
    const random = seededRand(20261228);
    const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(TAU * random());
    const height = scale => scale * Math.atanh(clamp(2 * random() - 1, -0.9999, 0.9999));
    function diskRadius(min) {
      // Area-weighted exponential disk, p(r) proportional to r exp(-r/3.4).
      let r;
      do { r = -3.4 * Math.log((1 - random()) * (1 - random())); } while (r < min || r > 15);
      return r;
    }
    function bar(major, minor, z) {
      return [major * Math.cos(BAR) - minor * Math.sin(BAR),
        major * Math.sin(BAR) + minor * Math.cos(BAR), z];
    }
    function spur(t, spread) {
      const angle = -Math.PI / 2 + t;
      return polar(8.2 + t * 1.55 + normal() * spread, angle, height(0.105));
    }

    const stars = [], clouds = [], dust = [], knots = [];
    for (let i = 0; i < GALAXY_STARS + HALO_STARS; i++) {
      let pos, color, gain = 1;
      const pick = random();
      if (i >= GALAXY_STARS) {
        const r = 18 + 14 * random(), z = 2 * random() - 1;
        pos = polar(r * Math.sqrt(1 - z * z), TAU * random(), r * z);
        color = pick < 0.33 ? 1 : pick < 0.68 ? 3 : 4;
        gain = 2.35;
      } else if (i < 5100) {
        const x = clamp(normal() * 1.83, -4.1, 4.1);
        const peanut = 0.46 + 0.29 * Math.exp(-((Math.abs(x) - 1.5) ** 2));
        pos = bar(x, normal() * 0.69, height(peanut));
        color = pick < 0.12 ? 2 : pick < 0.54 ? 3 : pick < 0.9 ? 4 : 5;
        gain = 0.75;
      } else if (i < 16400) {
        const r = diskRadius(0), angle = random() * TAU;
        pos = polar(r, angle, warp(r, angle) + height(random() < 0.19 ? 0.85 : 0.27));
        color = pick < 0.24 ? 1 : pick < 0.62 ? 2 : pick < 0.87 ? 3 : 4;
        gain = 0.83;
      } else {
        const r = diskRadius(3.2), angle = spiral(i % 4, r);
        const width = 0.14 + 0.043 * r;
        pos = i < 17100 ? spur((random() - 0.5) * 0.87, 0.22)
          : polar(r + normal() * width, angle, warp(r, angle) + height(0.145));
        color = pick < 0.36 ? 0 : pick < 0.72 ? 1 : pick < 0.91 ? 2 : 3;
        gain = 0.92 + 0.2 * Math.sin(4 * r + i % 4);
      }
      const flux = (1 - 0.999 * random()) ** -0.65;
      const bright = flux > 19;
      const size = 3.5 + Math.log(flux) * 2.05 + (bright ? 4.5 : 0);
      const light = gain * Math.min(1.9, 0.21 * flux ** 0.70);
      stars.push({ pos, color, size, light, bright });
    }

    function puff(batch, pos, angle, width, depth, tint, strength) {
      batch.push({ pos, angle, width, depth, tint, strength });
    }
    // Soft tilted ellipsoids. Width and depth are half extents in kpc.
    for (let i = 0; i < 64; i++) {
      const x = normal() * 1.48, z = height(0.57 + 0.24 * Math.sin(x) ** 2);
      puff(clouds, bar(x, normal() * 0.46, z), BAR + normal() * 0.19,
        2.5 + random() * 1.6, 1.6 + random() * 0.95, i % 3, 0.104);
    }
    for (let i = 0; i < 108; i++) {
      const r = diskRadius(1.8), a = random() * TAU;
      puff(clouds, polar(r, a, height(0.29) + warp(r, a)), a + Math.PI / 2,
        3.7 + random() * 2, 2.4 + random() * 1.6, r < 5 ? 2 : 3, 0.048);
    }
    for (let i = 0; i < 228; i++) {
      const arm = i % 4, r = 3.2 + 11.8 * (Math.floor(i / 4) + random()) / 57;
      const a = spiral(arm, r);
      const taper = 1 - smoothstep((r - 11.4) / 4.3);
      puff(clouds, polar(r + normal() * 0.16, a, warp(r, a) + height(0.135)),
        a + Math.PI / 2 - PITCH, 2.3 + random() * 2.1, 1.1 + 0.09 * r + random() * 0.4,
        r < 4.6 ? 2 : (i % 3 ? 4 : 3), (0.085 + random() * 0.16) * taper
        * (0.88 + 0.30 * Math.sin(r * 2.6 + arm * 4) + 0.15 * Math.sin(7 * r)));
    }
    for (let i = 0; i < 20; i++) {
      const t = (random() - 0.5) * 0.92;
      puff(clouds, spur(t, 0.18), t - 0.17, 2.25, 0.95, 3, 0.082);
    }
    for (let i = 0; i < 720; i++) {
      const arm = i % 4, r = 3.3 + 11.4 * (Math.floor(i / 4) + random()) / 180;
      const a = spiral(arm, r);
      const offset = 0.33 + 0.022 * r + 0.14 * Math.sin(4 * r + arm);
      const size = 0.5 + random() * 0.94;
      puff(dust, polar(r - Math.max(0.06, offset + normal() * 0.20), a, 0.135 * Math.tanh(normal())),
        a + Math.PI / 2 - PITCH + normal() * 0.12, size, size * (0.23 + random() * 0.27), 5,
        (0.24 + random() * 0.49) * (1 - smoothstep((r - 11) / 4))
          * (arm < 2 ? 1 : 0.78 * smoothstep((r - 3.4) / 2.4)));
    }
    for (let i = 0; i < 80; i++) {
      const x = (random() - 0.5) * 8.4;
      puff(dust, bar(x, Math.tanh(x * 2) * 0.69 + 0.31 * normal(), 0.13 * Math.tanh(normal())),
        BAR + normal() * 0.19, 0.55 + random(), 0.21 + random() * 0.33, 5, 0.27);
    }
    for (let i = 0; i < 74; i++) {
      const r = 5 + 8.5 * random(), a = spiral(i % 4, r);
      puff(knots, polar(r + normal() * 0.15, a, warp(r, a)), a + Math.PI / 2 - PITCH,
        0.34 + random() * 0.63, 0.21 + random() * 0.31, 6 + i % 2, 0.16 + random() * 0.17);
    }
    return { stars, clouds, dust, knots };
  }

  const TINTS = [[1, .76, .51], [1, .88, .67], [1, .955, .86], [.8, .855, 1],
    [.60, .75, 1], [.031, .024, .039], [1, .52, .51], [.93, .65, .87]];

  // Persistent pioneers are accumulated once. Red stores sustained light, green
  // stores the passing wave of an arrival. No per-star uniform arrays.
  function illuminationMap() {
    const n = MAP_SIZE, bytes = new Uint8Array(n * n * 2), pioneers = new Uint8Array(bytes.length);
    const settled = new Uint8Array(bytes.length);
    let stamp = -1, count = 0, waves = false;
    function deposit(buffer, s, intensity, wave) {
      const x = n * (0.5 + s.pos[0] / MAP_SPAN) - 0.5;
      const y = n * (0.5 + s.pos[1] / MAP_SPAN) - 0.5;
      for (let j = Math.max(0, Math.ceil(y - 10)); j <= Math.min(n - 1, y + 10); j++) {
        for (let i = Math.max(0, Math.ceil(x - 10)); i <= Math.min(n - 1, x + 10); i++) {
          const d2 = (i - x) ** 2 + (j - y) ** 2;
          if (d2 > 100) continue;
          const k = 2 * (j * n + i), weight = 1 - 0.01 * d2;
          buffer[k] += Math.round((255 - buffer[k]) * weight * weight * weight * intensity);
          if (wave) {
            const pulse = (1 - s.birthAge) * Math.exp(-((Math.sqrt(d2) - s.birthAge * 7) ** 2) / 9);
            buffer[k + 1] = Math.max(buffer[k + 1], 255 * pulse);
          }
        }
      }
    }
    return {
      bytes, version: 0,
      claim(s) {
        deposit(pioneers, s, 0.95, false);
        stamp = -1;
      },
      update(day, explorers, claims) {
        const tick = Math.round(day * 32);
        if (stamp === tick && !waves) return;
        // Fold fully lit sectors into a cache. Rebuild on rewind or a claim.
        if (stamp < 0 || tick < stamp) {
          settled.set(pioneers);
          count = 0;
        }
        stamp = tick;
        while (count < explorers.length && explorers[count].day <= day - 0.45) {
          deposit(settled, explorers[count++], 0.62, false);
        }
        bytes.set(settled);
        waves = false;
        for (let i = 0; i < explorers.length; i++) {
          const s = explorers[i];
          if (s.day > day + 0.02) break;
          if (i < count && s.birthAge >= 1) continue;
          waves ||= s.birthAge < 1;
          const gain = i < count ? 0 : 0.62 * smoothstep((day - s.day + 0.25) / 0.7);
          deposit(bytes, s, gain, s.birthAge < 1);
        }
        for (let i = claims.length - 1; i >= 0 && claims[i].birthAge < 1; i--) {
          deposit(bytes, claims[i], 0, true);
          waves = true;
        }
        this.version++;
      }
    };
  }

  // The same matrix and perspective divide as project(), in CSS pixels.
  const VIEW = `
    uniform mat3 basis;
    uniform vec4 view;
    uniform float scale;
    vec4 projectPoint(vec3 pos) {
      vec3 p = basis * pos;
      float w = 1.0 + p.z;
      vec2 clip = (2.0 * (view.zw * w + p.xy * scale) / view.xy - w) * vec2(1.,-1.);
      return vec4(clip, 0., w);
    }
  `;
  const LIGHT = `
    uniform sampler2D influence;
    uniform float progress;
    vec2 lightAt(vec2 pos) {
      vec2 sector = texture(influence, 0.5 + pos / 36.0).rg;
      return vec2(0.38 + 0.40 * progress + 0.29 * sector.r, sector.g);
    }
  `;
  const CLOUD_VS = `
    layout(location=0) in vec3 center;
    layout(location=1) in vec3 shape;
    layout(location=2) in vec4 tint;
    out vec2 local;
    out vec3 world;
    out vec4 color;
    void main() {
      local = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
      float c = cos(shape.z), s = sin(shape.z);
      vec2 offset = mat2(c,s,-s,c) * (local * shape.xy);
      world = center + vec3(offset,0.);
      gl_Position = projectPoint(world);
      color = tint;
    }
  `;
  const CLOUD_FS = `
    in vec2 local;
    in vec3 world;
    in vec4 color;
    uniform sampler2D noiseMap;
    uniform bool absorbing;
    out vec4 pixel;
    // Tileable value noise sampled at rotated octaves in world space. Domain
    // warping keeps the dust filaments continuous between neighboring clouds.
    float fbm(vec2 p) {
      mat2 turn = mat2(1.62,1.28,-1.28,1.62);
      vec2 curl = texture(noiseMap, p * 0.0017).rg - 0.5;
      p = (p + 1.65 * curl) / 256.;
      float n = texture(noiseMap,p).r * .37;
      p = turn * p;
      n += texture(noiseMap,p).g * .26;
      p = turn * p;
      n += texture(noiseMap,p).r * .18;
      p = turn * p;
      n += texture(noiseMap,p).g * .115;
      n += texture(noiseMap,turn*p).r * .075;
      return n;
    }
    void main() {
      float r2 = dot(local,local);
      if (r2 > 1.) discard;
      float envelope = exp(-3.7*r2) * (1. - smoothstep(.45, 1., r2));
      vec2 gas = mat2(.83,.56,-.56,.83) * world.xy;
      float n = fbm(gas * 3.65 + world.z * .78);
      float grain = texture(noiseMap,world.xy*.154).g;
      n += .155 * (grain-.5);
      if (absorbing) {
        float alpha = color.a * envelope * smoothstep(.30,.70,n) * 1.50;
        pixel = vec4(color.rgb, min(.93, alpha));
      } else {
        vec2 lum = lightAt(world.xy);
        float density = .22 + 3.11*n*n*n + .72*n*n;
        vec3 light = color.rgb * lum.x + vec3(.48,.29,.12)*lum.y;
        pixel = vec4(light * density * color.a * envelope, 0.);
      }
    }
  `;
  const QUAD_VS = `
    out vec2 uv;
    void main() {
      uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
      gl_Position = vec4(2.*uv-1.,0.,1.);
    }
  `;
  const SKY_FS = `
    in vec2 uv;
    uniform sampler2D clouds;
    out vec4 pixel;
    void main() {
      vec3 c = texture(clouds,uv).rgb;
      float peak = max(max(c.r, c.g), c.b);
      c *= 1.42 / (1. + 1.40*peak);
      vec2 d = (uv - vec2(.16,.80)) * vec2(4.1,3.3);
      pixel = vec4(c * (1. - .39*exp(-dot(d,d))),1.);
    }
  `;
  const STAR_VS = `
    layout(location=0) in vec3 position;
    layout(location=1) in vec3 spectrum;
    layout(location=2) in vec3 optics;
    uniform float dpr;
    uniform float time;
    out vec3 light;
    out float bright;
    out vec2 screen;
    out float behind;
    void main() {
      gl_Position = projectPoint(position);
      screen = gl_Position.xy / gl_Position.w * .5 + .5;
      float size = optics.x * clamp(scale / 44., .67, 1.18) / gl_Position.w;
      gl_PointSize = max(2., size * dpr);
      vec2 lum = lightAt(position.xy);
      float twinkle = 1. + .042*sin(time*1.35 + position.x*17. + position.y*11.);
      vec2 d = (screen - vec2(.16,.80))*vec2(4.1,3.3);
      light = spectrum * optics.y * twinkle * (.32 + .78*lum.x + .24*lum.y) * (1. - .45*exp(-dot(d,d)));
      bright = optics.z;
      behind = 1. - smoothstep(-.1,.46,position.z);
    }
  `;
  const STAR_FS = `
    in vec3 light;
    in float bright;
    in vec2 screen;
    in float behind;
    uniform sampler2D clouds;
    out vec4 pixel;
    void main() {
      vec2 d = abs(2.*gl_PointCoord - 1.);
      float r2 = dot(d,d);
      if (r2 > 1.) discard;
      float core = pow(1. + r2*64., -2.55);
      float wing = .17 * exp(-5.5 * sqrt(r2));
      float spike = bright * .31 * exp(-min(d.x,d.y)*43.) * pow(1.-max(d.x,d.y),2.);
      float extinction = 1. - behind * texture(clouds, screen).a * .94;
      vec3 c = light * (core + wing + spike) * extinction;
      pixel = vec4(c/(1.+.58*c), 1.);
    }
  `;

  function webglGalaxy(layer, model, map, gl) {
    function program(vertex, fragment) {
      const handle = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, "#version 300 es\nprecision highp float;\n" + source);
        gl.compileShader(shader);
        gl.attachShader(handle, shader);
        gl.deleteShader(shader);
      }
      gl.linkProgram(handle);
      if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
        const logs = gl.getAttachedShaders(handle).map(shader => gl.getShaderInfoLog(shader));
        throw new Error(logs.join("\n") + gl.getProgramInfoLog(handle));
      }
      gl.useProgram(handle);
      const uniforms = {};
      for (let i = 0; i < gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS); i++) {
        const name = gl.getActiveUniform(handle, i).name;
        uniforms[name] = gl.getUniformLocation(handle, name);
      }
      ["influence", "noiseMap", "clouds"].forEach((name, unit) => {
        if (uniforms[name]) gl.uniform1i(uniforms[name], unit);
      });
      return { handle, ...uniforms };
    }

    function buffer(rows, layout, instanced) {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(rows), gl.STATIC_DRAW);
      const stride = layout.reduce((a, b) => a + b, 0) * 4;
      let offset = 0;
      layout.forEach((count, i) => {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, count, gl.FLOAT, false, stride, offset);
        gl.vertexAttribDivisor(i, instanced ? 1 : 0);
        offset += count * 4;
      });
      gl.bindVertexArray(null);
      return vao;
    }
    function sheets(batch) {
      const vao = buffer(batch.flatMap(s => [...s.pos, s.width, s.depth, s.angle,
        ...TINTS[s.tint], s.strength]), [3, 3, 4], true);
      return () => {
        gl.bindVertexArray(vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, batch.length);
      };
    }
    const cloud = program(VIEW + CLOUD_VS, LIGHT + CLOUD_FS);
    const resolve = program(QUAD_VS, SKY_FS);
    const point = program(VIEW + LIGHT + STAR_VS, STAR_FS);
    const glow = sheets(model.clouds), dust = sheets(model.dust), knots = sheets(model.knots);
    const stars = buffer(model.stars.flatMap(s => [...s.pos, ...COLORS[s.color],
      s.size, s.light, Number(s.bright)]), [3, 3, 3], false);

    function texture(unit, repeat) {
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      return tex;
    }
    texture(0, false);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG8, MAP_SIZE, MAP_SIZE);
    texture(1, true);
    const random = seededRand(7671);
    const noise = Uint8Array.from({ length: 256 * 256 * 2 }, () => random() * 256);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 256, 256, 0, gl.RG, gl.UNSIGNED_BYTE, noise);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const nebula = texture(2, false), fbo = gl.createFramebuffer();
    const hdr = gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float");
    let version = -1, width = 0, height = 0;
    function prepare(w, h) {
      width = w;
      height = h;
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, nebula);
      gl.texImage2D(gl.TEXTURE_2D, 0, hdr ? gl.RGBA16F : gl.RGBA8, w, h, 0,
        gl.RGBA, hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, nebula, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error("Cloud framebuffer unavailable");
      }
    }
    function activate(pass, cam, progress) {
      gl.useProgram(pass.handle);
      gl.uniformMatrix3fv(pass.basis, false, cam.basis);
      gl.uniform4f(pass.view, cam.w, cam.h, cam.cx, cam.cy);
      gl.uniform1f(pass.scale, cam.scale);
      gl.uniform1f(pass.progress, progress);
    }
    return function render(cam, progress, time, dpr) {
      if (version !== map.version) {
        gl.activeTexture(gl.TEXTURE0);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, MAP_SIZE, MAP_SIZE, gl.RG, gl.UNSIGNED_BYTE, map.bytes);
        version = map.version;
      }
      // Diffuse emission and absorption share a CSS-resolution HDR target.
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      const w = Math.round(cam.w), h = Math.round(cam.h);
      if (w !== width || h !== height) prepare(w, h);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      activate(cloud, cam, progress);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.uniform1i(cloud.absorbing, 0);
      glow();
      // Store accumulated extinction in alpha for the background stars.
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1i(cloud.absorbing, 1);
      dust();
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.uniform1i(cloud.absorbing, 0);
      knots();

      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, layer.width, layer.height);
      gl.useProgram(resolve.handle);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.BLEND);
      activate(point, cam, progress);
      gl.uniform1f(point.dpr, dpr);
      gl.uniform1f(point.time, time);
      gl.bindVertexArray(stars);
      gl.drawArrays(gl.POINTS, 0, model.stars.length);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
    };
  }

  // Canvas fallback shares the three-dimensional populations and camera. Bake
  // noisy soft sprites once and accumulate unresolved stellar flux into one image.
  function canvasGalaxy(layer, model, map, psf, bright) {
    const g = layer.getContext("2d", { alpha: false });
    const random = seededRand(8823);
    const sprites = TINTS.map((tint, index) => {
      const c = surface(128), ctx = c.getContext("2d");
      const pixels = ctx.createImageData(128, 128);
      const noise = new Float32Array(128 * 128);
      for (let size = 4; size <= 128; size *= 2) {
        const grid = Float32Array.from({ length: (size + 1) ** 2 }, random);
        for (let i = 0; i < noise.length; i++) {
          const x = (i % 128) * size / 128, y = (i >> 7) * size / 128;
          const j = Math.floor(y) * (size + 1) + Math.floor(x);
          const u = x % 1, v = y % 1;
          noise[i] += ((grid[j] * (1 - u) + grid[j + 1] * u) * (1 - v)
            + (grid[j + size + 1] * (1 - u) + grid[j + size + 2] * u) * v) / Math.sqrt(size);
        }
      }
      for (let i = 0; i < noise.length; i++) {
        const r2 = ((i % 128 - 64) ** 2 + ((i >> 7) - 64) ** 2) / 4096;
        const density = Math.exp(-3.7 * r2) * (1 - smoothstep((r2 - 0.45) / 0.55));
        const contrast = index === 5 ? 2.1 : 1.35;
        for (let j = 0; j < 3; j++) pixels.data[4 * i + j] = 255 * tint[j];
        pixels.data[4 * i + 3] = density * 255 * (noise[i] / 0.74) ** contrast;
      }
      ctx.putImageData(pixels, 0, 0);
      return c;
    });
    const haze = surface(1), field = surface(1), f = field.getContext("2d");
    const h = haze.getContext("2d", { willReadFrequently: true });
    let pixels, last = -1, lastProgress = -1;
    function gain(pos, progress) {
      const x = Math.floor(MAP_SIZE * (0.5 + pos[0] / MAP_SPAN));
      const y = Math.floor(MAP_SIZE * (0.5 + pos[1] / MAP_SPAN));
      if (x < 0 || x >= MAP_SIZE || y < 0 || y >= MAP_SIZE) return 0.59;
      const i = 2 * (y * MAP_SIZE + x);
      return 0.38 + 0.40 * progress + 0.29 * map.bytes[i] / 255 + 0.32 * map.bytes[i + 1] / 255;
    }
    function drawBatch(cam, batch, progress, dust) {
      h.globalCompositeOperation = dust ? "source-over" : "lighter";
      const m = cam.basis;
      for (const s of batch) {
        const p = project(cam, s.pos);
        const a = Math.cos(s.angle), b = Math.sin(s.angle);
        const w = s.width * p.k / 64, d = s.depth * p.k / 64;
        h.setTransform((m[0]*a + m[3]*b)*w, (m[1]*a + m[4]*b)*w,
          (m[3]*a - m[0]*b)*d, (m[4]*a - m[1]*b)*d, p.x, p.y);
        h.globalAlpha = s.strength * (dust ? 1 : gain(s.pos, progress) * 0.60);
        h.drawImage(sprites[s.tint], -64, -64);
      }
    }
    return function render(cam, progress, time, dpr) {
      const w = Math.round(cam.w), height = Math.round(cam.h);
      if (field.width !== w || field.height !== height) {
        haze.width = field.width = w;
        haze.height = field.height = height;
        pixels = f.createImageData(w, height);
      } else if (time - last < 1 / 30 && Math.abs(progress - lastProgress) < 0.02) {
        return;
      }
      last = time;
      lastProgress = progress;
      h.save();
      h.clearRect(0, 0, w, height);
      drawBatch(cam, model.clouds, progress, false);
      drawBatch(cam, model.dust, progress, true);
      drawBatch(cam, model.knots, progress, false);
      h.restore();
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.globalAlpha = 1;
      g.globalCompositeOperation = "source-over";
      g.fillStyle = "#000";
      g.fillRect(0, 0, w + 1, height + 1);
      g.drawImage(haze, 0, 0);
      const data = pixels.data, p = {};
      data.fill(0);
      g.globalCompositeOperation = "lighter";
      for (const s of model.stars) {
        project(cam, s.pos, p);
        const x = Math.floor(p.x), y = Math.floor(p.y);
        if (x < 0 || y < 0 || x >= w || y >= height) continue;
        const intensity = s.light * (0.32 + 0.78 * gain(s.pos, progress));
        if (s.size > 8) {
          drawPSF(g, (s.bright ? bright : psf)[s.color], p.x, p.y,
            s.size * clamp(p.k / 44, 0.67, 1.2), intensity, dpr);
        } else {
          const i = 4 * (x + y * w), flux = intensity * s.size * s.size * 2.7;
          for (let j = 0; j < 3; j++) data[i + j] += flux * COLORS[s.color][j];
          data[i + 3] = 255;
        }
      }
      f.putImageData(pixels, 0, 0);
      g.globalAlpha = 1;
      g.drawImage(field, 0, 0);
    };
  }

  function drawGrid(ctx, cam, active, en, controls, nodes) {
    ctx.save();
    ctx.lineWidth = 0.8;
    ctx.font = (cam.w < 660 ? 9 : 11) + "px ui-monospace, monospace";
    function label(str, p, dx, dy) {
      ctx.save();
      ctx.strokeStyle = "rgba(0,0,0,.82)";
      ctx.fillStyle = "#cee1f4";
      ctx.lineWidth = 3;
      ctx.lineJoin = "round";
      const x = clamp(p.x + dx, 8, cam.w - 65), y = clamp(p.y + dy, 15, cam.h - 10);
      ctx.strokeText(str, x, y);
      ctx.fillText(str, x, y);
      ctx.restore();
    }
    for (const radius of [4, 8.2, 12, 15]) {
      ctx.beginPath();
      for (let i = 0; i <= 168; i++) {
        const p = project(cam, polar(radius, TAU * i / 168, 0));
        ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = radius === 8.2 ? "#c3ddffa1" : "#bbd7ff61";
      ctx.stroke();
    }
    const sun = project(cam, SUN), gc = project(cam, CENTER);
    for (let l = 0; l < 360; l += 90) {
      const dx = Math.sin(l * RAD), dy = Math.cos(l * RAD);
      const t = 8.2 * dy + Math.sqrt(225 - (8.2 * dx) ** 2);
      const end = project(cam, [dx * t, SUN[1] + dy * t, 0]);
      ctx.beginPath();
      ctx.moveTo(sun.x, sun.y);
      ctx.lineTo(end.x, end.y);
      ctx.strokeStyle = "#cedef795";
      ctx.stroke();
      // Slide labels along the projected spoke, clear of the legend and markers.
      let x, y;
      for (const t of [0.78, 0.65, 0.89, 0.54, 0.42, 0.32]) {
        x = sun.x + t * (end.x - sun.x);
        y = sun.y + t * (end.y - sun.y);
        if (x < 8 || x > cam.w - 65 || y < 24 || y > cam.h - 18) continue;
        if (controls.some(r => x + 70 > r.x && x < r.x + r.w + 8 &&
            y > r.y - 6 && y < r.y + r.h + 25)) continue;
        if (!nodes.some(n => Math.abs(n.x - x - 27) < 43 && Math.abs(n.y - y + 10) < 18)) break;
      }
      label("l = " + l + "°", { x, y }, 2, -6);
    }
    label("GC", gc, 5, -6);
    label(en ? "☉ Sun" : "☉ 太阳", sun, 5, -6);
    if (active) {
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = "#ffebb7c7";
      ctx.beginPath();
      ctx.moveTo(sun.x, sun.y);
      ctx.lineTo(active.x, active.y);
      ctx.stroke();
    }
    ctx.restore();
  }
  function createSkyMap(canvas, tooltipEl, opts) {
    const stage = canvas.parentElement;
    const layer = stage.querySelector(".sky-canvas-gl") || document.createElement("canvas");
    layer.className = "sky-canvas sky-canvas-gl";
    layer.setAttribute("aria-hidden", "true");
    stage.insertBefore(layer, canvas);
    const ctx = canvas.getContext("2d");
    const psf = SPECTRA.map(hex => makePSF(hex, false));
    const bright = SPECTRA.map(hex => makePSF(hex, true));
    const pearl = makePSF("#9be7e8", false);
    const markers = {
      blackhole: makeMarker("blackhole"),
      exoplanet: makeMarker("exoplanet"),
      variability: makeMarker("variability")
    };

    const model = galaxy(), map = illuminationMap();
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let w, h, dpr, cam, render, background = layer;
    let rotation = 0, yaw = 0, pitch = 0, mouseX = 0, mouseY = 0;
    const rand = seededRand(20261227);
    const state = {
      day: 1, visualDay: 1, playing: true, autoWake: true, wakeElapsed: 0,
      showGrid: false, hovered: null, selectedExplorer: null, lang: "zh",
      focusDim: 0, lastStatusKey: ""
    };
    const userClaims = [];
    let discoveryStates = [];

    const EXPLORER_PREFIXES = ["AstroLab", "Astro-Team", "USTC-Orbit", "PKU-Transit", "SHAO-Star", "NJU-Gaia", "THU-Sky", "CitizenSky", "BNU-Epoch", "WHU-Spec"];
    const AFFILIATIONS = [
      { zh: "高校联合研究组", en: "University Research Group" },
      { zh: "清华大学天文系", en: "Tsinghua Astronomy" },
      { zh: "北京大学科维理所", en: "PKU Kavli Institute" },
      { zh: "中国科学技术大学", en: "USTC Astronomy" },
      { zh: "南京大学天文学院", en: "Nanjing Univ. Astronomy" },
      { zh: "上海天文台合作组", en: "Shanghai Obs. Team" },
      { zh: "公众天文探索者", en: "Citizen Sky Explorer" },
      { zh: "紫金山合作小组", en: "Purple Mountain Team" }
    ];
    const ROLES = [
      { zh: "轨道复核者", en: "Orbit Reviewer" },
      { zh: "反例排查者", en: "Counterexample Hunter" },
      { zh: "问题发起人", en: "Question Proposer" },
      { zh: "测光检验者", en: "Photometry Verifier" }
    ];

    function fallback() {
      if (canvas.dataset.renderer === "canvas2d") return;
      // A WebGL canvas cannot acquire a 2D context. Keep it for restoration.
      background = layer.cloneNode(false);
      layer.replaceWith(background);
      render = canvasGalaxy(background, model, map, psf, bright);
      canvas.dataset.renderer = "canvas2d";
      if (cam) {
        background.width = canvas.width;
        background.height = canvas.height;
        render(cam, (state.visualDay - 1) / 19, performance.now() / 1000, dpr);
      }
    }

    function startRenderer() {
      try {
        const gl = layer.getContext("webgl2", {
          antialias: false, depth: false, stencil: false, alpha: false,
          preserveDrawingBuffer: false, powerPreference: "low-power"
        });
        if (!gl) return fallback();
        const draw = webglGalaxy(layer, model, map, gl);
        if (background !== layer) {
          layer.width = canvas.width;
          layer.height = canvas.height;
          background.replaceWith(layer);
          background = layer;
        }
        render = draw;
        canvas.dataset.renderer = "webgl2";
      } catch {
        fallback();
      }
    }
    layer.addEventListener("webglcontextlost", event => {
      event.preventDefault();
      fallback();
    });
    layer.addEventListener("webglcontextrestored", startRenderer);
    startRenderer();

    // The survey starts in the solar neighborhood and expands along all ridges.
    const explorers = [];
    for (let idx = 0; idx < 260; idx++) {
      const day = clamp(1 + idx * 19 / 259 + (rand() - 0.5) * 0.26, 1, 20);
      const r = clamp(3.4 + idx / 259 * 9.2 + (rand() - 0.5) * 4.6, 3.2, 13.9);
      const angle = spiral(idx % 4, r) + (rand() - 0.5) * 0.19;
      const pos = idx < 18 ? [8.2 * Math.sin((idx - 8) * 0.042), -8.2 + (rand() - 0.5) * 1.5, 0.02]
        : polar(r + rand() - 0.5, angle, warp(r, angle) + 0.36 * (rand() - 0.5));
      const pfx = EXPLORER_PREFIXES[idx % EXPLORER_PREFIXES.length];
      const aff = AFFILIATIONS[Math.floor(rand() * AFFILIATIONS.length)];
      const role = ROLES[Math.floor(rand() * ROLES.length)];
      const expId = `EXP-${String(idx + 1).padStart(3, "0")}`;
      explorers.push({
        id: expId,
        name: `${pfx}-${String((idx % 48) + 1).padStart(2, "0")}`,
        affiliationZh: aff.zh,
        affiliationEn: aff.en,
        roleZh: role.zh,
        roleEn: role.en,
        points: Math.round(28 + rand() * 158),
        submissions: Math.floor(rand() * 4),
        verifiedReviews: 1 + Math.floor(rand() * 11),
        pos,
        day,
        size: 15 + rand() * 8,
        peakLum: 0.77 + rand() * 0.22,
        color: [1, 2, 2, 3, 3, 3, 4, 4, 5][Math.floor(rand() * 9)],
        phase: rand() * TAU,
        linkedId: null,
        relation: "verify",
        birthAge: 1
      });
    }
    explorers.sort((a, b) => a.day - b.day);

    function refreshDiscoveries() {
      clearHover();
      for (const s of explorers) {
        s.linkedId = null;
        s.distance = Infinity;
      }
      const rawDiscs = (opts.getDiscoveries() || []).slice();
      // Never show black holes, exoplanets, or anomalies on Day 1: if any item has appearDay < 4,
      // deterministically stagger the whole list across Day 4.5 -> Day 18.5 by chronology / id.
      const needsStagger = rawDiscs.some(d => !Number.isFinite(d.appearDay) || d.appearDay < 4.0);
      const staggerMap = new Map();
      if (needsStagger) {
        const ordered = rawDiscs.slice().sort((a, b) => {
          const ca = String(a.createdAt || a.date || ""), cb = String(b.createdAt || b.date || "");
          return ca !== cb ? ca.localeCompare(cb) : String(a.id).localeCompare(String(b.id));
        });
        const denom = Math.max(1, ordered.length - 1);
        ordered.forEach((item, idx) => {
          staggerMap.set(item.id, ordered.length === 1 ? 6.0 : +(4.5 + (idx / denom) * 14.0).toFixed(2));
        });
      }
      discoveryStates = rawDiscs.map(d => {
        const ra = parseRaDeg(d.ra), dec = parseDecDeg(d.dec);
        const gal = ra !== null && dec !== null ? eqToGalactic(ra, dec) : null;
        // Without a measured distance, use a stable display distance only.
        let seed = 0;
        for (const c of d.id) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0;
        const sample = seededRand(seed), distance = 3.2 + 4.6 * sample();
        const l = gal ? gal.l * RAD : TAU * sample(), b = gal ? gal.b * RAD : 0;
        const plane = distance * Math.cos(b);
        const pos = [SUN[0] + plane * Math.sin(l), SUN[1] + plane * Math.cos(l),
          SUN[2] + distance * Math.sin(b)];
        const dist2 = s => (s.pos[0] - pos[0]) ** 2 + (s.pos[1] - pos[1]) ** 2 + (s.pos[2] - pos[2]) ** 2;
        const links = explorers.slice().sort((a, b) => dist2(a) - dist2(b)).slice(0, 16);
        links.forEach((s, i) => {
          if (dist2(s) >= s.distance) return;
          s.distance = dist2(s);
          s.linkedId = d.id;
          s.relation = i % 4 === 0 ? "challenge" : "verify";
        });
        const resolvedAppear = needsStagger
          ? staggerMap.get(d.id)
          : (Number.isFinite(d.appearDay) ? d.appearDay : 6.0);
        return {
          d, gal, pos, links, phase: sample(), kind: classifyDiscoveryMarker(d),
          appearDay: resolvedAppear, hover: 0
        };
      }).sort((a, b) => a.d.id.localeCompare(b.d.id));
      if (cam) layoutNodes();
      if (state.selectedExplorer) selectExplorer(state.selectedExplorer);
    }

    const controls = stage.querySelectorAll(".sky-hero-copy, .sky-island, .sky-legend");
    let exclusions = [];
    function measureControls() {
      const box = canvas.getBoundingClientRect();
      exclusions = Array.from(controls, el => {
        const r = el.getBoundingClientRect();
        return { x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height };
      }).filter(r => r.w && r.h);
    }

    // Only screen coordinates are displaced. Neither the sightline nor the
    // world-space neighbors change when the view rotates or the window resizes.
    function constrain(p, margin) {
      p.x = clamp(p.x, margin, w - margin);
      p.y = clamp(p.y, margin, h - margin);
      for (const r of exclusions) {
        if (p.x < r.x - margin || p.x > r.x + r.w + margin ||
            p.y < r.y - margin || p.y > r.y + r.h + margin) continue;
        p.y = r.y < h / 2 ? r.y + r.h + margin : r.y - margin;
      }
    }

    // Ease into the usable viewport as a sightline rotates past its edge.
    // This keeps a cluster from collapsing onto a straight line at the dock.
    function placeMarker(p) {
      project(cam, p.pos, p);
      const margin = 16;
      let top = margin, bottom = h - margin;
      for (const r of exclusions) {
        const distance = Math.max(r.x - p.x, p.x - r.x - r.w);
        const overlap = 1 - smoothstep((distance - margin) / 70);
        if (r.y < h / 2) top = Math.max(top, margin + (r.y + r.h) * overlap);
        else bottom = Math.min(bottom, h - margin - (h - r.y) * overlap);
      }
      const range = clamp(0.32 * (bottom - top), 1, 85);
      if (p.y < top + range) p.y = top + range * Math.exp((p.y - top) / range - 1);
      if (p.y > bottom - range) p.y = bottom - range * Math.exp((bottom - p.y) / range - 1);
      constrain(p, margin);
    }

    function layoutNodes() {
      const nodes = discoveryStates;
      for (const p of nodes) placeMarker(p);
      for (let pass = 0; pass < 32; pass++) {
        let moved = false;
        for (let i = 0; i < nodes.length; i++) {
          const a = nodes[i];
          for (let j = i + 1; j < nodes.length; j++) {
            const b = nodes[j], dx = b.x - a.x, dy = b.y - a.y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            if (dist >= 25) continue;
            const shift = (25.5 - dist) * 0.55;
            const sx = shift * (dist ? dx / dist : Math.cos(j));
            const sy = shift * (dist ? dy / dist : Math.sin(j));
            a.x -= sx;
            a.y -= sy;
            b.x += sx;
            b.y += sy;
            constrain(a, 16);
            constrain(b, 16);
            moved = true;
          }
        }
        if (!moved) break;
      }

      const spacing = clamp(w / 120, 5, 9);
      for (let i = 0; i < explorers.length; i++) {
        const s = explorers[i];
        project(cam, s.pos, s);
        constrain(s, 7);
        const x = s.x, y = s.y;
        // Avoid obscuring another hit target, preferring the projected position.
        search: for (let k = 0; k < 100; k++) {
          if (k) {
            const radius = spacing * Math.sqrt(k);
            s.x = x + radius * Math.cos(k * 2.4);
            s.y = y + radius * Math.sin(k * 2.4);
            constrain(s, 7);
          }
          for (const p of nodes) {
            if ((s.x - p.x) ** 2 + (s.y - p.y) ** 2 < 13 ** 2) continue search;
          }
          for (let j = 0; j < i; j++) {
            const p = explorers[j];
            if ((s.x - p.x) ** 2 + (s.y - p.y) ** 2 < spacing ** 2) continue search;
          }
          break;
        }
      }
    }

    function resize() {
      const box = canvas.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      if (box.width !== w || box.height !== h || scale !== dpr) {
        w = box.width;
        h = box.height;
        dpr = scale;
        canvas.width = background.width = Math.round(w * dpr);
        canvas.height = background.height = Math.round(h * dpr);
        clearHover();
      }
      measureControls();
      cam = camera(w, h, -1.89 + rotation + yaw, 28 * RAD + pitch);
      layoutNodes();
    }

    function drawSpark(s, x, y, size, color, light, dt) {
      s.birthAge = Math.min(1, s.birthAge + dt);
      const glint = 1 - smoothstep(s.birthAge);
      if (glint > 0) {
        ctx.globalAlpha = 0.28 * glint;
        const width = size * (2.6 + 2 * s.birthAge);
        ctx.drawImage(bright[3][3], x - width / 2, y - size / 2, width, size);
      }
      const diameter = size * (1 + 0.55 * glint);
      const intensity = Math.min(1, light + 0.3 * glint);
      if (glint > 0) drawPSF(ctx, bright[color], x, y, diameter, intensity * glint, dpr);
      drawPSF(ctx, psf[color], x, y, diameter, intensity * (1 - glint), dpr);
    }

    function drawStars(time, dt) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (const s of explorers) {
        if (s.day > state.day + 0.02) break;
        const focus = s === state.hovered || s === state.selectedExplorer;
        const glow = 0.935 + 0.045 * Math.sin(time * 1.35 + s.phase) + 0.02 * Math.sin(time * 2.07 - s.phase);
        drawSpark(s, s.x, s.y, s.size * (focus ? 1.5 : 1) * clamp(w / 900, 0.68, 1),
          s.color, focus ? 1 : glow * s.peakLum, dt);
      }
      for (const s of userClaims) {
        project(cam, s.pos, s);
        drawSpark(s, s.x, s.y, 29, 3, 1, dt);
      }
      ctx.restore();
    }

    function drawLinks(p) {
      ctx.save();
      ctx.lineWidth = 0.7;
      for (const s of p.links) {
        if (s.day > state.day + 0.02) continue;
        ctx.globalAlpha = 0.45 * p.hover;
        ctx.strokeStyle = s.relation === "challenge" ? "#f5c995" : "#bfdcff";
        const cx = (p.x + s.x) / 2 - (s.y - p.y) * 0.08;
        const cy = (p.y + s.y) / 2 + (s.x - p.x) * 0.08;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.quadraticCurveTo(cx, cy, s.x, s.y);
        ctx.stroke();
        drawPSF(ctx, psf[s.color], s.x, s.y, s.size, p.hover, dpr);
      }
      ctx.restore();
    }

    function drawMarker(p, time) {
      const age = state.day - p.appearDay;
      if (age < 0) return;
      const birth = smoothstep(clamp(age / 0.85, 0, 1));
      ctx.save();
      ctx.translate(p.x, p.y);
      if (age > 0 && age < 1.35) {
        const u = age / 1.35;
        ctx.save();
        ctx.strokeStyle = p.kind === "exoplanet" ? "#bfe6ff" : (p.kind === "variability" ? "#9be7e8" : "#d8c4ff");
        ctx.globalAlpha = Math.pow(1 - u, 1.6) * 0.55;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(0, 0, 8 + u * 26, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }
      const zoom = (0.38 + 0.62 * birth) * (1 + p.hover * 0.15);
      ctx.scale(zoom, zoom);
      const opacity = birth * (p === state.hovered ? 1 : 1 - 0.75 * state.focusDim);
      ctx.globalAlpha = opacity;
      ctx.drawImage(markers[p.kind], -24, -24, 48, 48);
      if (p.kind === "exoplanet") {
        drawPSF(ctx, psf[0], 0, 0, 32, opacity, dpr);
        ctx.save();
        ctx.rotate(-0.55);
        const a = time * 0.49 + p.phase * TAU;
        const x = Math.cos(a) * 10.5, y = Math.sin(a) * 5;
        ctx.globalAlpha = opacity * (0.82 + 0.18 * Math.sin(a));
        ctx.fillStyle = "#e9f7ff";
        ctx.beginPath();
        ctx.arc(x, y, 1.48, 0, TAU);
        ctx.fill();
        drawPSF(ctx, psf[0], x, y, 13, opacity, dpr);
        ctx.restore();
      } else if (p.kind === "variability") {
        const phase = Math.sin(time * 1.24 + p.phase * 25);
        drawPSF(ctx, pearl, 0, 0, 24 + 1.5 * phase, opacity, dpr);
        for (let i = 0; i < 2; i++) {
          ctx.globalAlpha = opacity * (0.78 - i * 0.44 + 0.07 * phase);
          ctx.strokeStyle = i ? "#a9b5ff" : "#9be7e8";
          ctx.lineWidth = i ? 0.7 : 0.9;
          ctx.beginPath();
          ctx.arc(0, 0, 4.25 + i * 2.25 + phase * (0.3 + 0.2 * i), 0, TAU);
          ctx.stroke();
        }
      }
      if (p.hover > 0.01) {
        ctx.strokeStyle = "#edf5ff";
        ctx.globalAlpha = 0.9 * p.hover;
        ctx.lineWidth = 0.85;
        const r = 17 - p.hover * 4;
        for (let i = 0; i < 4; i++) {
          ctx.rotate(Math.PI / 2);
          ctx.beginPath();
          ctx.arc(0, 0, r, 0.55, 1.02);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    function getLitCount() {
      let n = 0;
      for (let i = 0; i < explorers.length; i++) {
        if (explorers[i].day <= state.day + 0.02) n++;
      }
      return 128 + n + userClaims.length;
    }

    function emitStatus() {
      if (!opts.onStatus) return;
      const dayInt = Math.max(1, Math.min(20, Math.round(state.day)));
      const litCount = getLitCount();
      const key = `${dayInt}|${litCount}|${state.playing ? 1 : 0}`;
      if (key !== state.lastStatusKey) {
        state.lastStatusKey = key;
        opts.onStatus({
          day: state.day,
          dayInt,
          litCount,
          playing: state.playing
        });
      }
    }

    function advance(day, ignite) {
      if (day < state.day) clearHover();
      if (state.hovered && state.hovered.d && state.hovered.appearDay > day) clearHover();
      if (state.selectedExplorer && state.selectedExplorer.day > day + 0.02) selectExplorer(null);
      for (const s of explorers) {
        if (s.day > day + 0.02) break;
        if (s.day > state.day + 0.02) s.birthAge = ignite ? 0 : 1;
      }
      state.day = day;
      emitStatus();
    }

    let lastTime = 0, visible = true, frame = 0;
    function drawFrame(now) {
      frame = 0;
      if (!visible || document.hidden || !cam) return;
      const dt = lastTime ? clamp((now - lastTime) / 1000, 0, 0.08) : 0;
      lastTime = now;
      const time = now / 1000;
      if (state.autoWake) {
        state.wakeElapsed += dt;
        const t = Math.min(1, state.wakeElapsed / 11);
        if (t === 1) state.autoWake = state.playing = false;
        advance(1 + 13 * smoothstep(t ** 1.06), true);
      } else if (state.playing) {
        const next = Math.min(20, state.day + dt * 1.15);
        if (next === 20) state.playing = false;
        advance(next, true);
      }

      const tracking = state.hovered || state.selectedExplorer;
      if (!tracking) {
        if (!reduced.matches) rotation = (rotation + dt * 0.012) % TAU;
        const damp = 1 - Math.exp(-dt * 3.2);
        yaw += (mouseX * 6.5 * RAD - yaw) * damp;
        pitch += (mouseY * 4.5 * RAD - pitch) * damp;
        cam = camera(w, h, -1.89 + rotation + yaw, 28 * RAD + pitch);
        layoutNodes();
      }
      state.visualDay += (state.day - state.visualDay) * (1 - Math.exp(-dt * 12));
      if (Math.abs(state.day - state.visualDay) < 0.001) state.visualDay = state.day;
      map.update(state.visualDay, explorers, userClaims);
      try {
        render(cam, (state.visualDay - 1) / 19, time, dpr);
      } catch (error) {
        if (canvas.dataset.renderer === "canvas2d") throw error;
        fallback();
      }
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      drawStars(time, dt);
      const active = state.hovered && state.hovered.d ? state.hovered : null;
      state.focusDim += ((active ? 1 : 0) - state.focusDim) * (1 - Math.exp(-11 * dt));
      if (state.focusDim > 0.001) {
        ctx.fillStyle = "rgba(0,3,10," + (0.73 * state.focusDim) + ")";
        ctx.fillRect(0, 0, w, h);
      }
      const visibleDiscoveries = discoveryStates.filter(p => p.appearDay <= state.day);
      const visibleActive = active && active.appearDay <= state.day ? active : null;
      if (state.showGrid) drawGrid(ctx, cam, visibleActive, state.lang === "en", exclusions, visibleDiscoveries);
      for (const p of visibleDiscoveries) {
        p.hover += ((p === visibleActive ? 1 : 0) - p.hover) * (1 - Math.exp(-13 * dt));
        if (p.hover > 0.01) drawLinks(p);
        if (p !== visibleActive) drawMarker(p, time);
      }
      if (visibleActive) drawMarker(visibleActive, time);
      ctx.restore();
      frame = requestAnimationFrame(drawFrame);
    }

    function resume() {
      if (!frame && visible && !document.hidden && cam) {
        lastTime = 0;
        frame = requestAnimationFrame(drawFrame);
      }
    }

    function redraw() {
      resize();
      resume();
    }

    function clearHover() {
      state.hovered = null;
      tooltipEl.style.display = "none";
      canvas.style.cursor = "default";
    }

    function pointer(event) {
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left, y = event.clientY - rect.top;
      mouseX = clamp(2 * x / w - 1, -1, 1);
      mouseY = clamp(2 * y / h - 1, -1, 1);
      let hit = null, best = 12;
      for (const p of discoveryStates) {
        if (p.appearDay > state.day) continue;
        const distance = Math.hypot(x - p.x, y - p.y);
        if (distance < best) {
          hit = p;
          best = distance;
        }
      }
      if (!hit) {
        best = 8;
        for (const s of explorers) {
          if (s.day > state.day + 0.02) break;
          const distance = Math.hypot(s.x - x, s.y - y);
          if (distance < best) {
            hit = s;
            best = distance;
          }
        }
      }
      return { hit, point: hit ? null : diskIntersection(cam, x, y) };
    }

    function showTooltip(p) {
      const en = state.lang === "en", d = p.d;
      let header, title, position = "";
      if (d) {
        const label = en ? d.categoryLabelEn || d.categoryLabel : d.categoryLabel || d.categoryLabelEn;
        header = d.id + " · " + (label || p.kind);
        title = en ? d.titleEn || d.title : d.title;
        const ra = String(d.ra ?? "—").replace(/^ra\s*/i, "");
        const dec = String(d.dec ?? "—").replace(/^dec\s*/i, "");
        position = "RA " + esc(ra) + "<br>Dec " + esc(dec);
        if (p.gal) position += "<br>(l, b) = (" + p.gal.l.toFixed(3) + "°, " + p.gal.b.toFixed(3) + "°)";
      } else {
        header = p.id + " · " + (en ? p.affiliationEn : p.affiliationZh);
        title = p.name + " · " + p.points + (en ? " pts" : " 积分");
      }
      const action = d ? (en ? "Click to read full report ›" : "点击阅读完整发现报告 ›")
        : (en ? "Click to view explorer profile ›" : "点击查看探索者档案 ›");
      tooltipEl.innerHTML = '<div class="sky-tooltip-id">' + esc(header) + '</div>' +
        '<div class="sky-tooltip-title">' + esc(title) + '</div>' +
        (position ? '<div class="sky-tooltip-meta">' + position + '</div>' : "") +
        '<div class="sky-tooltip-meta">' + action + '</div>';
      const style = tooltipEl.style;
      style.display = "block";
      style.left = "0px";
      style.top = "0px";
      const tw = tooltipEl.offsetWidth, th = tooltipEl.offsetHeight;
      const x = p.x, y = p.y;
      let left = x + 22, top = y - th / 2;
      if (d && y > th + 32 && p.links.filter(s => s.y > y).length >= 10) {
        top = y - th - 18;
      }
      if (left + tw + 8 > w) left = x - tw - 22;
      if (left < 8) top = y > th + 30 ? y - th - 22 : y + 22;
      style.left = clamp(left, 8, w - tw - 8) + "px";
      style.top = clamp(top, 8, h - th - 8) + "px";
    }

    function selectExplorer(s) {
      state.selectedExplorer = s;
      if (opts.onSelectExplorer) opts.onSelectExplorer(s, s ? { x: s.x, y: s.y, w, h } : null);
    }

    canvas.addEventListener("mousemove", event => {
      if (!cam) return;
      const { hit, point } = pointer(event);
      canvas.style.cursor = hit ? "pointer" : point ? "crosshair" : "default";
      if (hit === state.hovered) return;
      state.hovered = hit;
      if (hit) showTooltip(hit);
      else tooltipEl.style.display = "none";
    });
    canvas.addEventListener("mouseleave", () => {
      mouseX = mouseY = 0;
      clearHover();
    });
    canvas.addEventListener("click", event => {
      if (!cam) return;
      const { hit, point } = pointer(event);
      clearHover();
      if (hit && hit.d) {
        selectExplorer(null);
        opts.onOpenDiscovery(hit.d.id);
      } else if (hit || state.selectedExplorer) {
        selectExplorer(hit);
      } else if (point) {
        const spark = { pos: point, birthAge: 0 };
        userClaims.push(spark);
        map.claim(spark);
        opts.onClaim();
        emitStatus();
      }
    });

    refreshDiscoveries();
    redraw();
    window.addEventListener("resize", redraw);
    document.addEventListener("visibilitychange", resume);
    const legend = canvas.parentElement.querySelector(".sky-legend");
    const island = canvas.parentElement.querySelector(".sky-island");
    const observer = new ResizeObserver(() => {
      // The translated legend can be wider than the space left of the timeline.
      if (legend && island) {
        const gap = island.getBoundingClientRect().left - legend.getBoundingClientRect().right;
        legend.classList.toggle("is-raised", gap < 12);
      }
      resize();
      resume();
    });
    observer.observe(canvas);
    if (legend) observer.observe(legend);
    for (const control of controls) observer.observe(control);
    new IntersectionObserver(entries => {
      visible = entries[0].isIntersecting;
      if (visible) resume();
      else clearHover();
    }).observe(canvas);

    return {
      redraw,
      refreshDiscoveries,
      setDay(day) {
        state.autoWake = state.playing = false;
        advance(clamp(day, 1, 20), Math.abs(day - state.day) < 0.5);
      },
      togglePlay() {
        state.autoWake = false;
        state.playing = !state.playing;
        if (state.playing && state.day >= 19.8) advance(1, false);
        emitStatus();
        return state.playing;
      },
      toggleGrid() {
        state.showGrid = !state.showGrid;
        return state.showGrid;
      },
      setLang(lang) {
        state.lang = lang === "en" ? "en" : "zh";
        resize();
        if (state.hovered) showTooltip(state.hovered);
      },
      getSelectedExplorer() { return state.selectedExplorer; },
      clearSelectedExplorer() { state.selectedExplorer = null; },
      getLitCount
    };
  }

  window.SW_SKYMAP = { createSkyMap };
})();

