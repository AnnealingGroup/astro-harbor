/* ==========================================================================
   Publication-Grade Astronomical Plates & Error-Bar Scientific Plots
   - Grainy monochrome CCD / FITS cutout plates (dark obsidian + daylight inverted)
   - Zero synthetic glowing orbs, zero neon gradients, zero cartoon clipart
   - Matplotlib / ApJ-style error-bar RV & Transit light-curve plots
   ========================================================================== */

(function () {
  function makeRng(seed) {
    let s = (seed || 12345) >>> 0;
    return function () {
      s = (1664525 * s + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function gauss(rng) {
    const u = Math.max(1e-6, rng());
    const v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /* ------------------------------------------------------------------------
     1. Authentic Grainy Monochrome FITS Telescope Cutout Plate
        - Supports dark CCD sky (Candidate 3) & inverted archival paper (Candidate 4)
        - Realistic CCD sky background noise + Moffat PSF stars + reticle + 10" bar
     ------------------------------------------------------------------------ */
  function drawFitsPlate(canvas, cfg) {
    const inverted = Boolean(cfg.inverted);
    const showAxes = Boolean(cfg.showAxes);
    const epochIdx = cfg.epochIdx || 0;
    const seed = cfg.seed || 4148;
    const rng = makeRng(seed);

    const cssW = canvas.clientWidth || Number(canvas.getAttribute("width")) || 146;
    const cssH = canvas.clientHeight || Number(canvas.getAttribute("height")) || 146;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);

    const _fmtCoordTick = (lbl) => String(lbl).replace(/(-?\d+\.\d{5,})(?=\s*°|$)/g, (m) => Number(m).toFixed(4));
    const decTicks = ((cfg.axes && cfg.axes.decTicks) || ["68°30′", "25′", "20′", "15′", "10′"]).map(_fmtCoordTick);
    const raTicks = ((cfg.axes && cfg.axes.raTicks) || ["04h20m06s", "39′", "40′", "35′"]).map(_fmtCoordTick);

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Margins when drawing publication-grade RA/Dec axis ticks (Candidate 4 detail)
    let padL = 0;
    if (showAxes) {
      ctx.font = "9.5px 'IBM Plex Mono', monospace";
      const maxDecW = decTicks.reduce((m, lbl) => Math.max(m, ctx.measureText(String(lbl)).width), 0);
      padL = Math.max(60, Math.ceil(maxDecW) + 12);
    }
    const padR = showAxes ? 10 : 0;
    const padT = showAxes ? 10 : 0;
    const padB = showAxes ? 32 : 0;
    const pw = Math.max(40, Math.round(cssW - padL - padR));
    const ph = Math.max(40, Math.round(cssH - padT - padB));

    ctx.fillStyle = inverted ? "#ffffff" : "#0b0b0a";
    ctx.fillRect(0, 0, cssW, cssH);

    // Render authentic CCD / photographic emulsion grain via ImageData on an offscreen buffer
    const off = document.createElement("canvas");
    off.width = pw;
    off.height = ph;
    const octx = off.getContext("2d");
    const img = octx.createImageData(pw, ph);
    const data = img.data;

    // Pre-generate realistic field stars (positions, magnitudes, Moffat PSF radii)
    const stars = [];
    // Target star near center with subtle epoch proper-motion/wobble offset
    const wobbleX = epochIdx === 0 ? 0 : (epochIdx === 1 ? 1.8 : -1.5);
    const wobbleY = epochIdx === 0 ? 0 : (epochIdx === 1 ? -1.4 : 1.7);
    stars.push({
      x: pw * 0.50 + wobbleX,
      y: ph * 0.50 + wobbleY,
      peak: 235,
      sigma: showAxes ? 3.2 : 2.5,
      diffraction: true
    });

    // Secondary companion / bright field stars
    const brightCount = 4 + Math.floor(rng() * 3);
    for (let i = 0; i < brightCount; i++) {
      let sx = 0.1 + rng() * 0.8;
      let sy = 0.1 + rng() * 0.8;
      if (Math.hypot(sx - 0.5, sy - 0.5) < 0.16) sx = (sx + 0.31) % 0.88 + 0.06;
      stars.push({
        x: sx * pw,
        y: sy * ph,
        peak: 155 + rng() * 85,
        sigma: 1.7 + rng() * 1.1,
        diffraction: i === 0
      });
    }

    // Faint background starfield (34 realistic point sources)
    for (let i = 0; i < 36; i++) {
      stars.push({
        x: rng() * pw,
        y: rng() * ph,
        peak: 42 + rng() * 110,
        sigma: 0.75 + rng() * 0.75,
        diffraction: false
      });
    }

    // Fill CCD noise background
    const baseLevel = inverted ? 248 : 16;
    const noiseSigma = inverted ? 6.5 : 8.0;
    const buf = new Float32Array(pw * ph);

    for (let i = 0; i < pw * ph; i++) {
      buf[i] = baseLevel + gauss(rng) * noiseSigma;
    }

    // Stamp Moffat-like PSF profiles + subtle diffraction spikes
    for (const st of stars) {
      const rMax = Math.ceil(st.sigma * 5.2);
      const x0 = Math.max(0, Math.floor(st.x - rMax));
      const x1 = Math.min(pw - 1, Math.ceil(st.x + rMax));
      const y0 = Math.max(0, Math.floor(st.y - rMax));
      const y1 = Math.min(ph - 1, Math.ceil(st.y + rMax));
      const inv2s2 = 1 / (2 * st.sigma * st.sigma);

      for (let y = y0; y <= y1; y++) {
        const dy = y - st.y;
        const rowOff = y * pw;
        for (let x = x0; x <= x1; x++) {
          const dx = x - st.x;
          const r2 = dx * dx + dy * dy;
          // Moffat + Gaussian composite PSF
          const flux = st.peak * (0.72 * Math.exp(-r2 * inv2s2) + 0.28 / Math.pow(1 + r2 / (st.sigma * st.sigma * 1.9), 2.4));
          buf[rowOff + x] = inverted ? (buf[rowOff + x] - flux) : (buf[rowOff + x] + flux);
        }
      }
    }

    for (let i = 0; i < pw * ph; i++) {
      const v = Math.max(0, Math.min(255, Math.round(buf[i])));
      const idx = i * 4;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = inverted ? Math.max(0, v - 2) : Math.max(0, v - 2);
      data[idx + 3] = 255;
    }
    octx.putImageData(img, 0, 0);

    // Draw plate onto target canvas
    ctx.drawImage(off, padL, padT, pw, ph);

    // Subtle crisp crosshair ticks centered on target (leaving core completely clear)
    const tx = padL + pw * 0.50 + wobbleX;
    const ty = padT + ph * 0.50 + wobbleY;
    ctx.strokeStyle = inverted ? "rgba(21, 21, 19, 0.72)" : "rgba(235, 234, 228, 0.68)";
    ctx.lineWidth = 1;
    const gap = showAxes ? 10 : 7;
    const arm = showAxes ? 20 : 14;
    ctx.beginPath();
    ctx.moveTo(tx - arm, ty); ctx.lineTo(tx - gap, ty);
    ctx.moveTo(tx + gap, ty); ctx.lineTo(tx + arm, ty);
    ctx.moveTo(tx, ty - arm); ctx.lineTo(tx, ty - gap);
    ctx.moveTo(tx, ty + gap); ctx.lineTo(tx, ty + arm);
    ctx.stroke();

    if (!showAxes) {
      // Compact Candidate 3 10" scale bar in bottom-left
      const barW = Math.round(pw * 0.19);
      const bx = padL + 10;
      const by = padT + ph - 10;
      ctx.strokeStyle = inverted ? "rgba(21, 21, 19, 0.75)" : "rgba(235, 234, 228, 0.78)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + barW, by);
      ctx.stroke();

      ctx.fillStyle = inverted ? "rgba(21, 21, 19, 0.75)" : "rgba(235, 234, 228, 0.78)";
      ctx.font = "10px 'IBM Plex Mono', monospace";
      ctx.fillText("10″", bx, by - 4);
    } else {
      // Candidate 4 Publication-grade border + RA / Dec inward ticks
      const ink = inverted ? "#151513" : "#d8d7d0";
      const muted = inverted ? "#55544f" : "#8c8a82";
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, padT + 0.5, pw - 1, ph - 1);

      ctx.fillStyle = muted;
      ctx.font = "9.5px 'IBM Plex Mono', monospace";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      decTicks.forEach((lbl, idx) => {
        const frac = (idx + 0.5) / decTicks.length;
        const yy = padT + frac * ph;
        ctx.beginPath();
        ctx.moveTo(padL, yy); ctx.lineTo(padL + 4, yy);
        ctx.moveTo(padL + pw - 4, yy); ctx.lineTo(padL + pw, yy);
        ctx.stroke();
        ctx.fillText(lbl, padL - 5, yy);
      });

      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      raTicks.forEach((lbl, idx) => {
        const frac = (idx + 0.5) / raTicks.length;
        const xx = padL + frac * pw;
        ctx.beginPath();
        ctx.moveTo(xx, padT); ctx.lineTo(xx, padT + 4);
        ctx.moveTo(xx, padT + ph - 4); ctx.lineTo(xx, padT + ph);
        ctx.stroke();
        ctx.fillText(lbl, xx, padT + ph + 5);
      });

      ctx.fillStyle = ink;
      ctx.font = "10.5px 'IBM Plex Mono', monospace";
      ctx.fillText("RA", padL + pw * 0.5, padT + ph + 19);
    }
  }

  /* ------------------------------------------------------------------------
     2. Publication-Grade Monochrome Error-Bar Scientific Plot
        - Compact mode (Candidate 3 dark catalog row)
        - Full publication mode (Candidate 4 daylight / obsidian detail figure)
     ------------------------------------------------------------------------ */
  function drawScientificPlot(canvas, cfg) {
    const compact = Boolean(cfg.compact);
    const light = Boolean(cfg.light);
    const mode = cfg.plotMode || "main"; // "main" | "residual" | "tess"
    const kind = cfg.kind || "rv";       // "rv" | "transit"
    const seed = cfg.seed || 4148;
    const rng = makeRng(seed + 77);

    const cssW = canvas.clientWidth || Number(canvas.getAttribute("width")) || (compact ? 248 : 380);
    const cssH = canvas.clientHeight || Number(canvas.getAttribute("height")) || (compact ? 146 : 270);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bg = light ? "#ffffff" : (compact ? "#0a0a0c" : "#0d0d0c");
    const ink = light ? "#151513" : "#e8e7e0";
    const muted = light ? "#6e6d68" : "#8c8a82";
    const frameCol = light ? "#22221f" : (compact ? "rgba(255, 255, 255, 0.06)" : "#2f2f2b");
    const gridCol = light ? "rgba(21, 21, 19, 0.08)" : "rgba(235, 234, 228, 0.07)";

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cssW, cssH);

    // Physical model function mapped to normalized y in [-1, 1]
    const p = cfg.params || {};
    const yTicks = mode === "residual"
      ? ["+3", "+1.5", "0", "-1.5", "-3"]
      : (mode === "tess"
        ? ["+1.0", "+0.5", "0.0", "-0.5", "-1.0"]
        : (Array.isArray(p.yTicks) && p.yTicks.length >= 2
          ? p.yTicks.map((v) => {
              const n = Number(v);
              if (Number.isFinite(n)) return n > 0 ? `+${n}` : String(n);
              return String(v);
            })
          : (kind === "transit"
            ? ["+100", "0", "-150", "-300", "-450"]
            : ["+60", "+30", "0", "-30", "-60"])));

    let padL = 10;
    if (!compact) {
      ctx.font = "10px 'IBM Plex Mono', monospace";
      const maxYTickW = yTicks.reduce((m, lbl) => Math.max(m, ctx.measureText(String(lbl)).width), 0);
      padL = Math.max(52, Math.ceil(maxYTickW) + 24);
    }
    const padR = compact ? 10 : 12;
    const padT = compact ? 10 : 12;
    const padB = compact ? 10 : 34;
    const pw = Math.max(40, cssW - padL - padR);
    const ph = Math.max(40, cssH - padT - padB);

    // Subtle internal coordinate grid
    ctx.strokeStyle = gridCol;
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const yy = padT + (i / 4) * ph;
      ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(padL + pw, yy); ctx.stroke();
    }
    for (let j = 1; j < 5; j++) {
      const xx = padL + (j / 5) * pw;
      ctx.beginPath(); ctx.moveTo(xx, padT); ctx.lineTo(xx, padT + ph); ctx.stroke();
    }

    // Honest non-periodic multi-band flare bar chart (zero fake sine/orbit curve)
    if (kind === "flare") {
      const bands = Array.isArray(p.bands) && p.bands.length ? p.bands : [{ label: "G", mag: 0.5 }];
      const yMax = Number(p.yMax) > 0 ? Number(p.yMax) : Math.max(0.2, ...bands.map((b) => Number(b.mag) || 0)) * 1.25;
      const barColors = light
        ? { BP: "#2b5b9e", G: "#2c2c28", RP: "#a34739" }
        : { BP: "#78a9ff", G: "#e8e7e0", RP: "#eb7b6c" };
      const slotW = pw / bands.length;
      const barW = Math.max(12, Math.min(48, slotW * 0.48));
      const baseY = padT + ph - (compact ? 4 : 18);
      const plotH = Math.max(20, baseY - padT - (compact ? 8 : 24));
      bands.forEach((b, idx) => {
        const val = Math.max(0, Number(b.mag) || 0);
        const h = (val / yMax) * plotH;
        const cx = padL + slotW * (idx + 0.5);
        const bx = cx - barW * 0.5;
        ctx.fillStyle = barColors[b.label] || ink;
        ctx.fillRect(bx, baseY - h, barW, h);
        if (!compact) {
          ctx.fillStyle = ink;
          ctx.font = "10px 'IBM Plex Mono', monospace";
          ctx.textAlign = "center";
          ctx.textBaseline = "bottom";
          ctx.fillText(val.toFixed(3), cx, baseY - h - 4);
          ctx.fillStyle = muted;
          ctx.textBaseline = "top";
          ctx.fillText(String(b.label), cx, baseY + 5);
        }
      });
      ctx.strokeStyle = frameCol;
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, padT + 0.5, pw - 1, ph - 1);
      if (!compact) {
        ctx.fillStyle = muted;
        ctx.font = "9px 'IBM Plex Mono', monospace";
        ctx.textAlign = "right";
        ctx.textBaseline = "top";
        ctx.fillText("Catalog summary", padL + pw - 6, padT + 7);
        ctx.font = "10px 'IBM Plex Mono', monospace";
        yTicks.forEach((lbl, idx) => {
          const frac = idx / (yTicks.length - 1);
          const yy = (padT + 24) + frac * (baseY - (padT + 24));
          ctx.beginPath();
          ctx.moveTo(padL, yy); ctx.lineTo(padL + 4, yy);
          ctx.stroke();
          ctx.textAlign = "right";
          ctx.textBaseline = "middle";
          ctx.fillText(String(lbl).replace(/^\+/, ""), padL - 6, yy);
        });
        ctx.fillStyle = ink;
        ctx.font = "10.5px 'IBM Plex Mono', monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText("Passband", padL + pw * 0.5, padT + ph + 19);
        ctx.save();
        ctx.translate(12, padT + ph * 0.5);
        ctx.rotate(-Math.PI / 2);
        ctx.textAlign = "center";
        ctx.fillText(String(p.yLabel || "Brightening |Δm| (mag)"), 0, 0);
        ctx.restore();
      }
      return;
    }

    if (kind === "catalog_summary") {
      ctx.strokeStyle = frameCol;
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, padT + 0.5, pw - 1, ph - 1);
      ctx.fillStyle = muted;
      ctx.font = compact ? "9px 'IBM Plex Mono', monospace" : "11px 'IBM Plex Mono', monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Catalog summary only · no phase curve", padL + pw * 0.5, padT + ph * 0.5);
      return;
    }

    function modelVal(phase) {
      if (mode === "residual" || mode === "tess") {
        return 0;
      }
      if (kind === "transit") {
        const dur = p.duration || 0.16;
        const dist = Math.abs(phase - 0.5);
        if (dist < dur * 0.36) return -0.72;
        if (dist < dur * 0.62) {
          const t = (dist - dur * 0.36) / (dur * 0.26);
          return -0.72 * (0.5 + 0.5 * Math.cos(t * Math.PI));
        }
        return 0.42;
      }
      if (kind === "variability") {
        return 0.72 * Math.cos(phase * Math.PI * 2);
      }
      if (kind === "astrometry") {
        const ecc = p.ecc || 0.05;
        const theta = phase * Math.PI * 2;
        return 0.72 * (Math.cos(theta) - ecc * Math.cos(theta * 2) * 0.25);
      }
      // Keplerian radial-velocity shape with eccentricity skew
      const ecc = p.ecc || 0.25;
      const theta = phase * Math.PI * 2;
      return 0.72 * Math.sin(theta + ecc * Math.sin(theta));
    }

    // Coordinate conversion: yNorm in [-1.1, 1.1] -> canvas Y
    function toX(phase) { return padL + phase * pw; }
    function toY(yNorm) { return padT + ph * 0.5 - yNorm * (ph * 0.42); }

    // Draw smooth theoretical model curve
    ctx.save();
    ctx.strokeStyle = compact ? "rgba(232, 231, 224, 0.72)" : ink;
    ctx.lineWidth = compact ? 1.1 : 1.25;
    if (compact || mode !== "main") {
      ctx.setLineDash([4, 4]);
    }
    ctx.beginPath();
    const steps = 120;
    for (let i = 0; i <= steps; i++) {
      const phs = i / steps;
      const x = toX(phs);
      const y = toY(modelVal(phs));
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();

    // Generate calibrated observational points + 1σ vertical error bars
    const nPts = kind === "transit" ? (compact ? 42 : 52) : (compact ? 22 : 26);
    const errScale = mode === "residual" || mode === "tess" ? 0.10 : (kind === "transit" ? 0.11 : 0.12);

    ctx.strokeStyle = light ? "rgba(21, 21, 19, 0.58)" : "rgba(232, 231, 224, 0.54)";
    ctx.fillStyle = ink;
    ctx.lineWidth = 0.9;

    for (let i = 0; i < nPts; i++) {
      const phase = Math.max(0.02, Math.min(0.98, (i + 0.35 + rng() * 0.45) / nPts));
      const base = modelVal(phase);
      const sigma = errScale * (0.75 + rng() * 0.65);
      const obs = Math.max(-1.02, Math.min(1.02, base + gauss(rng) * sigma * 0.72));

      const x = toX(phase);
      const y = toY(obs);
      const errPx = sigma * ph * 0.42;

      // Vertical error bar
      ctx.beginPath();
      ctx.moveTo(x, Math.max(padT + 2, y - errPx));
      ctx.lineTo(x, Math.min(padT + ph - 2, y + errPx));
      ctx.stroke();

      // Crisp small data circle
      ctx.beginPath();
      ctx.arc(x, y, compact ? 1.7 : 2.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // Outer frame box
    ctx.strokeStyle = frameCol;
    ctx.lineWidth = 1;
    ctx.strokeRect(padL + 0.5, padT + 0.5, pw - 1, ph - 1);

    // Full publication-grade ticks & labels for Candidate 4 detail report
    if (!compact) {
      ctx.strokeStyle = frameCol;
      ctx.fillStyle = muted;
      ctx.font = "10px 'IBM Plex Mono', monospace";

      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      yTicks.forEach((lbl, idx) => {
        const frac = idx / (yTicks.length - 1);
        const yy = padT + 14 + frac * (ph - 28);
        ctx.beginPath();
        ctx.moveTo(padL, yy); ctx.lineTo(padL + 4, yy);
        ctx.moveTo(padL + pw - 4, yy); ctx.lineTo(padL + pw, yy);
        ctx.stroke();
        ctx.fillText(lbl, padL - 6, yy);
      });

      if (p.isSimulatedPlot) {
        ctx.save();
        ctx.fillStyle = muted;
        ctx.font = "9px 'IBM Plex Mono', monospace";
        ctx.textAlign = "right";
        ctx.textBaseline = "top";
        ctx.fillText("Model schematic", padL + pw - 6, padT + 7);
        ctx.restore();
      }

      // X ticks (Phase 0.0 to 1.0)
      const xTicks = ["0.0", "0.2", "0.4", "0.6", "0.8", "1.0"];
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      xTicks.forEach((lbl, idx) => {
        const frac = idx / (xTicks.length - 1);
        const xx = padL + frac * pw;
        ctx.beginPath();
        ctx.moveTo(xx, padT); ctx.lineTo(xx, padT + 4);
        ctx.moveTo(xx, padT + ph - 4); ctx.lineTo(xx, padT + ph);
        ctx.stroke();
        ctx.fillText(lbl, xx, padT + ph + 5);
      });

      // Axis titles
      ctx.fillStyle = ink;
      ctx.font = "10.5px 'IBM Plex Mono', monospace";
      ctx.fillText("Phase", padL + pw * 0.5, padT + ph + 19);

      const yTitle = (mode === "main" && p.yLabel)
        ? String(p.yLabel)
        : (mode === "residual"
          ? "Residual (σ)"
          : (mode === "tess"
            ? "TESS (mmag)"
            : (kind === "transit"
              ? "ΔFlux (ppm)"
              : (kind === "variability"
                ? "ΔG (mag)"
                : (kind === "astrometry" ? "Astrometric Δθ (norm)" : "RV (km/s)")))));
      ctx.save();
      ctx.translate(12, padT + ph * 0.5);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = "center";
      ctx.fillText(yTitle, 0, 0);
      ctx.restore();
    }
  }

  /* ------------------------------------------------------------------------
     3. Apple-Observatory OLED Mission Hero Canvas (Starter Tasks Page)
        - High-DPI deep-space stage with optical transit eclipse / binary wobble
          motif and publication-grade error-bar curve (zero noisy static box).
     ------------------------------------------------------------------------ */
  function drawMissionHero(canvas, cfg) {
    const kind = (cfg && cfg.kind) || "transit";
    const seed = (cfg && cfg.seed) || 1042;
    const p = (cfg && cfg.params) || {};
    const rng = makeRng(seed + 313);

    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(260, Math.round(rect.width || canvas.clientWidth || Number(canvas.getAttribute("width")) || 600));
    const cssH = Math.max(180, Math.round(rect.height || canvas.clientHeight || Number(canvas.getAttribute("height")) || 228));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isTransit = kind === "transit";
    // Deep OLED observatory base
    const baseGrad = ctx.createLinearGradient(0, 0, cssW, cssH);
    if (isTransit) {
      baseGrad.addColorStop(0, "#0b111c");
      baseGrad.addColorStop(0.55, "#07090f");
      baseGrad.addColorStop(1, "#0b0910");
    } else {
      baseGrad.addColorStop(0, "#100d1e");
      baseGrad.addColorStop(0.55, "#070810");
      baseGrad.addColorStop(1, "#080b14");
    }
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, cssW, cssH);

    // Subtle atmospheric light bloom anchored to the optical motif
    const cx = cssW * 0.22;
    const cy = cssH * 0.46;
    const bloom = ctx.createRadialGradient(cx, cy, 4, cx, cy, cssH * 0.88);
    if (isTransit) {
      bloom.addColorStop(0, "rgba(255, 206, 145, 0.22)");
      bloom.addColorStop(0.32, "rgba(116, 168, 255, 0.11)");
      bloom.addColorStop(1, "rgba(0, 0, 0, 0)");
    } else {
      bloom.addColorStop(0, "rgba(167, 139, 250, 0.20)");
      bloom.addColorStop(0.34, "rgba(88, 126, 255, 0.10)");
      bloom.addColorStop(1, "rgba(0, 0, 0, 0)");
    }
    ctx.fillStyle = bloom;
    ctx.fillRect(0, 0, cssW, cssH);

    // Secondary curve wash on the right
    const rightWash = ctx.createRadialGradient(cssW * 0.68, cssH * 0.54, 10, cssW * 0.68, cssH * 0.54, cssW * 0.42);
    rightWash.addColorStop(0, isTransit ? "rgba(120, 172, 255, 0.08)" : "rgba(168, 138, 255, 0.08)");
    rightWash.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = rightWash;
    ctx.fillRect(0, 0, cssW, cssH);

    // Crisp micro-starfield (restrained, editorial)
    const nStars = 56;
    for (let i = 0; i < nStars; i++) {
      const sx = rng() * cssW;
      const sy = rng() * cssH;
      const r = rng() < 0.12 ? 1.25 : 0.72;
      const alpha = 0.12 + rng() * 0.48;
      const tint = rng();
      ctx.fillStyle = tint < 0.25
        ? `rgba(195, 220, 255, ${alpha.toFixed(3)})`
        : tint > 0.82
          ? `rgba(255, 228, 192, ${alpha.toFixed(3)})`
          : `rgba(240, 244, 252, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Left optical motif
    if (isTransit) {
      // Inclined orbital hairline arc behind/across host star
      ctx.save();
      ctx.strokeStyle = "rgba(186, 212, 255, 0.22)";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.min(76, cssW * 0.135), 14, -0.14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Host star limb glow & crisp disk
      const starR = Math.min(34, cssH * 0.16);
      const limb = ctx.createRadialGradient(cx - 5, cy - 5, starR * 0.15, cx, cy, starR * 1.45);
      limb.addColorStop(0, "rgba(255, 247, 232, 0.96)");
      limb.addColorStop(0.55, "rgba(255, 212, 150, 0.85)");
      limb.addColorStop(0.76, "rgba(240, 152, 86, 0.32)");
      limb.addColorStop(1, "rgba(240, 152, 86, 0)");
      ctx.fillStyle = limb;
      ctx.beginPath();
      ctx.arc(cx, cy, starR * 1.45, 0, Math.PI * 2);
      ctx.fill();

      const disk = ctx.createRadialGradient(cx - starR * 0.22, cy - starR * 0.2, 2, cx, cy, starR);
      disk.addColorStop(0, "#fff8ec");
      disk.addColorStop(0.65, "#f8cfa0");
      disk.addColorStop(1, "#c9854c");
      ctx.fillStyle = disk;
      ctx.beginPath();
      ctx.arc(cx, cy, starR, 0, Math.PI * 2);
      ctx.fill();

      // Transiting exoplanet silhouette + thin sunlit rim
      const px = cx + starR * 0.34;
      const py = cy + starR * 0.12;
      const pr = Math.max(7, starR * 0.24);
      ctx.fillStyle = "#08090f";
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(182, 218, 255, 0.55)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(px, py, pr, -Math.PI * 0.9, -Math.PI * 0.15);
      ctx.stroke();

      // Front orbital arc segment
      ctx.strokeStyle = "rgba(218, 232, 255, 0.34)";
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.min(76, cssW * 0.135), 14, -0.14, 0.08, Math.PI - 0.12);
      ctx.stroke();
      ctx.restore();
    } else {
      // Binary orbit ellipse around dark compact companion
      ctx.save();
      const rx = Math.min(72, cssW * 0.128);
      const ry = Math.min(34, cssH * 0.155);
      ctx.strokeStyle = "rgba(167, 152, 255, 0.24)";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, -0.26, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Inner dark compact companion lensing ring
      const bx = cx - rx * 0.24;
      const by = cy + ry * 0.14;
      const bhR = Math.max(10, Math.min(16, cssH * 0.072));
      const lensRing = ctx.createRadialGradient(bx, by, bhR * 0.82, bx, by, bhR * 2.1);
      lensRing.addColorStop(0, "rgba(196, 181, 253, 0.0)");
      lensRing.addColorStop(0.28, "rgba(196, 181, 253, 0.55)");
      lensRing.addColorStop(0.58, "rgba(104, 140, 255, 0.16)");
      lensRing.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = lensRing;
      ctx.beginPath();
      ctx.arc(bx, by, bhR * 2.1, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#030408";
      ctx.beginPath();
      ctx.arc(bx, by, bhR, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(212, 200, 255, 0.62)";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(bx, by, bhR + 1.5, 0, Math.PI * 2);
      ctx.stroke();

      // Secondary inner companion orbit path + luminous primary star
      const angle = -0.68;
      const sx = cx + Math.cos(angle) * rx * Math.cos(-0.26) - Math.sin(angle) * ry * Math.sin(-0.26);
      const sy = cy + Math.cos(angle) * rx * Math.sin(-0.26) + Math.sin(angle) * ry * Math.cos(-0.26);
      ctx.strokeStyle = "rgba(220, 212, 255, 0.18)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(sx, sy);
      ctx.stroke();

      const pGlow = ctx.createRadialGradient(sx, sy, 1, sx, sy, 18);
      pGlow.addColorStop(0, "rgba(235, 242, 255, 0.96)");
      pGlow.addColorStop(0.32, "rgba(164, 198, 255, 0.58)");
      pGlow.addColorStop(1, "rgba(120, 152, 255, 0)");
      ctx.fillStyle = pGlow;
      ctx.beginPath();
      ctx.arc(sx, sy, 18, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#f7f9ff";
      ctx.beginPath();
      ctx.arc(sx, sy, 4.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Subtle vertical divider fade between optical motif & science curve
    const plotX = cssW * 0.41;
    const plotW = cssW * 0.53;
    const plotY = cssH * 0.27;
    const plotH = cssH * 0.52;

    // Quiet baseline gridlines (zero outer box!)
    ctx.strokeStyle = "rgba(255, 255, 255, 0.065)";
    ctx.lineWidth = 1;
    [0, 0.5, 1].forEach((frac) => {
      const yy = Math.round(plotY + frac * plotH) + 0.5;
      ctx.beginPath();
      ctx.moveTo(plotX, yy);
      ctx.lineTo(plotX + plotW, yy);
      ctx.stroke();
    });

    const accentStroke = isTransit ? "rgba(148, 202, 255, 0.92)" : "rgba(196, 174, 255, 0.92)";
    const accentFill = isTransit ? "rgba(130, 188, 255, 0.14)" : "rgba(182, 154, 255, 0.13)";
    const baselineY = isTransit ? plotY + plotH * 0.22 : plotY + plotH * 0.50;

    // Model curve function
    const modelVal = (u) => {
      if (isTransit) {
        const d = Math.abs(u - 0.5);
        const w = 0.088;
        const ing = 0.022;
        if (d >= w + ing) return 0;
        if (d <= w) return 1;
        return 0.5 * (1 + Math.cos(Math.PI * (d - w) / ing));
      }
      const ecc = p.ecc || 0.28;
      const th = 2 * Math.PI * u;
      return Math.sin(th + ecc * Math.sin(th));
    };

    // Subtle shaded area under curve
    const samples = 120;
    ctx.beginPath();
    for (let i = 0; i <= samples; i++) {
      const u = i / samples;
      const xx = plotX + u * plotW;
      const yy = isTransit
        ? baselineY + modelVal(u) * plotH * 0.66
        : baselineY - modelVal(u) * plotH * 0.42;
      if (i === 0) ctx.moveTo(xx, yy);
      else ctx.lineTo(xx, yy);
    }
    ctx.lineTo(plotX + plotW, baselineY);
    ctx.lineTo(plotX, baselineY);
    ctx.closePath();
    ctx.fillStyle = accentFill;
    ctx.fill();

    // Smooth luminous model line
    ctx.strokeStyle = accentStroke;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i <= samples; i++) {
      const u = i / samples;
      const xx = plotX + u * plotW;
      const yy = isTransit
        ? baselineY + modelVal(u) * plotH * 0.66
        : baselineY - modelVal(u) * plotH * 0.42;
      if (i === 0) ctx.moveTo(xx, yy);
      else ctx.lineTo(xx, yy);
    }
    ctx.stroke();

    // Crisp error-bar observations sampled along the curve
    const nPts = 26;
    for (let i = 0; i < nPts; i++) {
      const u = (i + 0.5) / nPts + (rng() - 0.5) * 0.014;
      const xx = plotX + Math.max(0.01, Math.min(0.99, u)) * plotW;
      const jitter = gauss(rng) * (isTransit ? 0.055 : 0.065);
      const yy = isTransit
        ? baselineY + (modelVal(u) + jitter) * plotH * 0.66
        : baselineY - (modelVal(u) + jitter) * plotH * 0.42;
      const err = (isTransit ? 7.5 : 8.5) + rng() * 3.5;

      ctx.strokeStyle = "rgba(235, 240, 250, 0.34)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xx, yy - err);
      ctx.lineTo(xx, yy + err);
      ctx.stroke();

      ctx.fillStyle = "rgba(248, 250, 255, 0.92)";
      ctx.beginPath();
      ctx.arc(xx, yy, 2.0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Minimal axis ticks / telemetry text at bottom of curve
    ctx.fillStyle = "rgba(214, 222, 238, 0.52)";
    ctx.font = "10px 'IBM Plex Mono', monospace";
    ctx.textBaseline = "bottom";
    ctx.textAlign = "left";
    ctx.fillText(isTransit ? "PHASE 0.0" : "PHASE 0.0", plotX, cssH - 12);
    ctx.textAlign = "right";
    ctx.fillText(isTransit ? "ΔF = 420 ppm · P = 6.42 d" : "K₁ = 44 km/s · P = 184.2 d · e = 0.28", plotX + plotW, cssH - 12);

    // Subtle bottom hairline vignette blending stage seamlessly into card body (#0e1016)
    const vGrad = ctx.createLinearGradient(0, cssH - 36, 0, cssH);
    vGrad.addColorStop(0, "rgba(14, 16, 22, 0)");
    vGrad.addColorStop(1, "rgba(14, 16, 22, 1)");
    ctx.fillStyle = vGrad;
    ctx.fillRect(0, cssH - 36, cssW, 36);
  }

  window.SW_CHARTS = { drawFitsPlate, drawScientificPlot, drawMissionHero };
})();
