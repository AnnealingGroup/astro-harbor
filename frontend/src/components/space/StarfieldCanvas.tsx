import React, { useEffect, useRef } from "react";

interface StarSeed {
  x: number;
  y: number;
  r: number;
  depth: number;
  phase: number;
  speed: number;
  tint: string;
}

const SPECTRAL_TINTS_DARK = [
  "rgba(186, 230, 253, ", // O/B blue-white
  "rgba(241, 245, 249, ", // A/F crisp white
  "rgba(254, 243, 199, ", // G solar warm
  "rgba(253, 186, 116, ", // K/M amber
];

const SPECTRAL_TINTS_LIGHT = [
  "rgba(14, 116, 144, ",
  "rgba(51, 65, 85, ",
  "rgba(180, 83, 9, ",
];

export const StarfieldCanvas: React.FC<{ dark: boolean }> = ({ dark }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const palette = dark ? SPECTRAL_TINTS_DARK : SPECTRAL_TINTS_LIGHT;
    const count = 165;
    const stars: StarSeed[] = Array.from({ length: count }, (_, idx) => {
      // Deterministic pseudo-random layout
      const h1 = Math.sin((idx + 1) * 12.9898) * 43758.5453;
      const h2 = Math.sin((idx + 1) * 78.233) * 43758.5453;
      const h3 = Math.sin((idx + 1) * 39.346) * 43758.5453;
      const fx = h1 - Math.floor(h1);
      const fy = h2 - Math.floor(h2);
      const fz = h3 - Math.floor(h3);
      return {
        x: fx,
        y: fy,
        r: fz > 0.92 ? 1.8 : fz > 0.65 ? 1.2 : 0.75,
        depth: 0.3 + fz * 0.7,
        phase: fx * Math.PI * 2,
        speed: 0.6 + fy * 1.4,
        tint: palette[idx % palette.length],
      };
    });

    let mx = 0;
    let my = 0;
    let targetMx = 0;
    let targetMy = 0;
    const onMove = (e: MouseEvent) => {
      targetMx = (e.clientX / Math.max(width, 1) - 0.5) * 18;
      targetMy = (e.clientY / Math.max(height, 1) - 0.5) * 12;
    };
    window.addEventListener("mousemove", onMove, { passive: true });
    window.addEventListener("resize", resize);

    let rafId = 0;
    const render = (now: number) => {
      const t = now * 0.001;
      mx += (targetMx - mx) * 0.04;
      my += (targetMy - my) * 0.04;

      ctx.clearRect(0, 0, width, height);

      // Faint celestial declination arcs in background
      ctx.save();
      ctx.strokeStyle = dark ? "rgba(148, 163, 184, 0.055)" : "rgba(51, 65, 85, 0.055)";
      ctx.lineWidth = 1;
      for (let i = 1; i <= 3; i++) {
        ctx.beginPath();
        ctx.ellipse(width * 0.78 - mx * 0.3, height * 0.14 - my * 0.3, width * 0.28 * i, height * 0.24 * i, -0.25, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

      for (const s of stars) {
        const px = ((s.x * width - mx * s.depth) % width + width) % width;
        const py = ((s.y * height - my * s.depth) % height + height) % height;
        const twinkle = reducedMotion ? 0.75 : 0.45 + 0.55 * Math.sin(t * s.speed + s.phase);
        const alpha = dark ? 0.25 + twinkle * 0.62 : 0.12 + twinkle * 0.22;

        ctx.beginPath();
        ctx.arc(px, py, s.r, 0, Math.PI * 2);
        ctx.fillStyle = `${s.tint}${alpha.toFixed(3)})`;
        ctx.fill();

        if (s.r >= 1.6 && dark) {
          ctx.beginPath();
          ctx.arc(px, py, s.r * 3.1, 0, Math.PI * 2);
          ctx.fillStyle = `${s.tint}${(alpha * 0.18).toFixed(3)})`;
          ctx.fill();
        }
      }

      if (!reducedMotion) {
        rafId = requestAnimationFrame(render);
      }
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("resize", resize);
    };
  }, [dark]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0"
    />
  );
};
