import React, { useEffect, useRef } from "react";

interface OrbitalTransitCanvasProps {
  toiId: string;
  periodDays: number;
  depthPpm: number;
  rvSemiAmpKms: number;
  nssType?: string;
  neighborCount?: number;
  dark: boolean;
  height?: number;
}

export const OrbitalTransitCanvas: React.FC<OrbitalTransitCanvasProps> = ({
  toiId,
  periodDays,
  depthPpm,
  rvSemiAmpKms,
  nssType = "NONE",
  neighborCount = 0,
  dark,
  height = 240,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    let width = canvas.parentElement?.clientWidth || 440;
    const resize = () => {
      width = canvas.parentElement?.clientWidth || 440;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    const isBinary = nssType !== "NONE" || rvSemiAmpKms >= 4.0;
    const hasBlend = !isBinary && neighborCount > 0;

    let rafId = 0;
    const render = (now: number) => {
      const t = reducedMotion ? 1.2 : now * 0.001;
      const angularSpeed = 0.55 / Math.max(0.65, Math.min(2.6, Math.sqrt(periodDays / 3.2)));
      const phase = ((t * angularSpeed) % (Math.PI * 2)) / (Math.PI * 2); // 0..1
      const theta = phase * Math.PI * 2;

      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.41;
      const rx = Math.min(width * 0.36, 155);
      const ry = Math.min(height * 0.16, 38);
      const starR = isBinary ? 24 : 26;

      // Subtle background telemetry grid circle
      ctx.save();
      ctx.strokeStyle = dark ? "rgba(148, 163, 184, 0.08)" : "rgba(51, 65, 85, 0.08)";
      ctx.setLineDash([3, 5]);
      ctx.beginPath();
      ctx.arc(cx, cy, Math.min(height * 0.36, 92), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Companion coordinates (0 = front transit at +ry, pi = behind star)
      const compX = cx + Math.sin(theta) * rx;
      const compY = cy + Math.cos(theta) * ry;
      const inFront = Math.cos(theta) >= 0;

      // Contaminating nearby field star (if neighbor blend risk)
      if (hasBlend) {
        const nx = cx + rx * 0.72;
        const ny = cy - height * 0.20;
        const nGlow = ctx.createRadialGradient(nx, ny, 1, nx, ny, 22);
        nGlow.addColorStop(0, "rgba(251, 146, 60, 0.95)");
        nGlow.addColorStop(0.35, "rgba(251, 146, 60, 0.32)");
        nGlow.addColorStop(1, "rgba(251, 146, 60, 0)");
        ctx.fillStyle = nGlow;
        ctx.beginPath();
        ctx.arc(nx, ny, 22, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.arc(nx, ny, 4.2, 0, Math.PI * 2);
        ctx.fillStyle = "#FED7AA";
        ctx.fill();

        ctx.font = '10px "JetBrains Mono", monospace';
        ctx.fillStyle = dark ? "rgba(253, 186, 116, 0.92)" : "rgba(194, 65, 12, 0.9)";
        ctx.fillText("BLEND NEIGHBOR", nx - 38, ny - 14);
      }

      // Draw orbital path back half first
      ctx.save();
      ctx.strokeStyle = dark ? "rgba(56, 189, 248, 0.25)" : "rgba(14, 116, 144, 0.24)";
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, Math.PI, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      const drawCompanion = () => {
        const compR = isBinary ? 10.5 : 5.8;
        if (isBinary) {
          const glow = ctx.createRadialGradient(compX, compY, 1, compX, compY, compR * 2.6);
          glow.addColorStop(0, "rgba(254, 215, 170, 0.95)");
          glow.addColorStop(0.4, "rgba(249, 115, 22, 0.45)");
          glow.addColorStop(1, "rgba(249, 115, 22, 0)");
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(compX, compY, compR * 2.6, 0, Math.PI * 2);
          ctx.fill();

          ctx.beginPath();
          ctx.arc(compX, compY, compR, 0, Math.PI * 2);
          ctx.fillStyle = "#FDBA74";
          ctx.fill();
        } else {
          // Exoplanet silhouette + sky-blue atmospheric limb highlight
          const halo = ctx.createRadialGradient(compX, compY, compR * 0.6, compX, compY, compR * 2.1);
          halo.addColorStop(0, "rgba(56, 189, 248, 0.42)");
          halo.addColorStop(1, "rgba(56, 189, 248, 0)");
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(compX, compY, compR * 2.1, 0, Math.PI * 2);
          ctx.fill();

          ctx.beginPath();
          ctx.arc(compX, compY, compR, 0, Math.PI * 2);
          ctx.fillStyle = dark ? "#0f172a" : "#1e293b";
          ctx.fill();
          ctx.lineWidth = 1.2;
          ctx.strokeStyle = "#38BDF8";
          ctx.stroke();
        }
      };

      if (!inFront) drawCompanion();

      // Host star with limb darkening & stellar corona
      const corona = ctx.createRadialGradient(cx, cy, starR * 0.4, cx, cy, starR * 2.9);
      corona.addColorStop(0, isBinary ? "rgba(254, 249, 195, 0.96)" : "rgba(255, 251, 235, 0.98)");
      corona.addColorStop(0.32, isBinary ? "rgba(245, 158, 11, 0.42)" : "rgba(251, 191, 36, 0.36)");
      corona.addColorStop(0.7, "rgba(56, 189, 248, 0.08)");
      corona.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = corona;
      ctx.beginPath();
      ctx.arc(cx, cy, starR * 2.9, 0, Math.PI * 2);
      ctx.fill();

      const disc = ctx.createRadialGradient(cx - 5, cy - 5, 2, cx, cy, starR);
      disc.addColorStop(0, "#FFFBEB");
      disc.addColorStop(0.72, "#FDE68A");
      disc.addColorStop(1, "#D97706");
      ctx.beginPath();
      ctx.arc(cx, cy, starR, 0, Math.PI * 2);
      ctx.fillStyle = disc;
      ctx.fill();

      // Front half of orbital ellipse
      ctx.save();
      ctx.strokeStyle = dark ? "rgba(56, 189, 248, 0.58)" : "rgba(14, 116, 144, 0.55)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI);
      ctx.stroke();
      ctx.restore();

      if (inFront) drawCompanion();

      // Synchronized live transit brightness trace across bottom
      const stripLeft = 18;
      const stripRight = width - 18;
      const stripW = stripRight - stripLeft;
      const baseLineY = height - 42;
      const dipDepthPx = isBinary ? 20 : Math.max(8, Math.min(18, depthPpm / 750));

      ctx.save();
      ctx.strokeStyle = dark ? "rgba(148, 163, 184, 0.16)" : "rgba(51, 65, 85, 0.14)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(stripLeft, baseLineY);
      ctx.lineTo(stripRight, baseLineY);
      ctx.stroke();

      ctx.strokeStyle = dark ? "#38BDF8" : "#0284C7";
      ctx.lineWidth = 1.75;
      ctx.beginPath();
      const samples = 120;
      for (let i = 0; i <= samples; i++) {
        const p = i / samples; // 0..1 centered at 0.5 transit
        const sx = stripLeft + p * stripW;
        const dPrimary = Math.exp(-Math.pow((p - 0.5) / 0.042, 2)) * dipDepthPx;
        const dSecondary = isBinary ? Math.exp(-Math.pow((p - 0.0) / 0.04, 2)) * (dipDepthPx * 0.45) + Math.exp(-Math.pow((p - 1.0) / 0.04, 2)) * (dipDepthPx * 0.45) : 0;
        const sy = baseLineY + dPrimary + dSecondary;
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();

      // Moving phase cursor mapped so transit peak at theta=0 aligns to p=0.5
      const shiftedPhase = ((phase + 0.5) % 1);
      const cursorX = stripLeft + shiftedPhase * stripW;
      const cDip =
        Math.exp(-Math.pow((shiftedPhase - 0.5) / 0.042, 2)) * dipDepthPx +
        (isBinary ? Math.exp(-Math.pow((shiftedPhase - 0.0) / 0.04, 2)) * (dipDepthPx * 0.45) + Math.exp(-Math.pow((shiftedPhase - 1.0) / 0.04, 2)) * (dipDepthPx * 0.45) : 0);
      const cursorY = baseLineY + cDip;

      ctx.beginPath();
      ctx.arc(cursorX, cursorY, 4, 0, Math.PI * 2);
      ctx.fillStyle = isBinary ? "#FB923C" : "#34D399";
      ctx.fill();
      ctx.restore();

      // HUD telemetry captions
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillStyle = dark ? "rgba(226, 232, 240, 0.86)" : "rgba(30, 41, 59, 0.86)";
      ctx.fillText(`${toiId}  PHASE ${phase.toFixed(2)}  K=${rvSemiAmpKms.toFixed(2)} km/s`, 16, 20);

      ctx.fillStyle = dark ? "rgba(148, 163, 184, 0.78)" : "rgba(71, 85, 105, 0.8)";
      ctx.fillText(
        isBinary
          ? "ORBITAL REGIME: ECLIPSING BINARY (SB1)"
          : hasBlend
            ? "ORBITAL REGIME: BLENDED FIELD RISK"
            : "ORBITAL REGIME: PLANETARY TRANSIT CANDIDATE",
        16,
        height - 10
      );

      if (!reducedMotion) {
        rafId = requestAnimationFrame(render);
      }
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [toiId, periodDays, depthPpm, rvSemiAmpKms, nssType, neighborCount, dark, height]);

  return <canvas ref={canvasRef} className="block w-full" style={{ height: `${height}px` }} />;
};
