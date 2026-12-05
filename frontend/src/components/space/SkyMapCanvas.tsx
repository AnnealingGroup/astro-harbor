import React, { useEffect, useRef, useState } from "react";
import { ToiSummary } from "../../api/client";

interface SkyMapCanvasProps {
  targets: ToiSummary[];
  selectedId?: string;
  dark: boolean;
  height?: number;
  onSelectTarget: (toiId: string) => void;
}

const STATUS_HEX: Record<string, string> = {
  CROSS_CONFIRMED: "#34D399",
  VERIFIED_PHYSICAL: "#34D399",
  OBS_SCHEDULED: "#38BDF8",
  CHALLENGE_WINDOW: "#F59E0B",
  REFUTED: "#FB7185",
  UNCLAIMED: "#94A3B8",
};

const STATUS_ZH: Record<string, string> = {
  CROSS_CONFIRMED: "跨队复核确认",
  VERIFIED_PHYSICAL: "实拍已裁决",
  OBS_SCHEDULED: "已排入兴隆",
  CHALLENGE_WINDOW: "72h 挑战期",
  REFUTED: "已证伪翻盘",
  UNCLAIMED: "待认领",
};

export const SkyMapCanvas: React.FC<SkyMapCanvasProps> = ({
  targets,
  selectedId,
  dark,
  height = 225,
  onSelectTarget,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hovered, setHovered] = useState<ToiSummary | null>(null);
  const posMapRef = useRef<{ target: ToiSummary; x: number; y: number }[]>([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    let width = canvas.parentElement?.clientWidth || 640;
    const resize = () => {
      width = canvas.parentElement?.clientWidth || 640;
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

    const padX = 28;
    const padY = 24;

    const project = (ra: number, dec: number): [number, number] => {
      const clampedDec = Math.max(-85, Math.min(85, dec));
      const latFactor = Math.cos((clampedDec * Math.PI) / 180);
      const u = ((ra % 360) + 360) % 360 / 360 - 0.5; // -0.5..0.5
      const v = -clampedDec / 180; // -0.5..0.5
      const drawW = width - padX * 2;
      const drawH = height - padY * 2;
      const px = width * 0.5 + u * drawW * (0.45 + 0.55 * latFactor);
      const py = height * 0.5 + v * drawH * 0.94;
      return [px, py];
    };

    let rafId = 0;
    const render = (now: number) => {
      const t = now * 0.001;
      ctx.clearRect(0, 0, width, height);

      // Draw Aitoff/ellipse all-sky boundary and graticule
      ctx.save();
      ctx.strokeStyle = dark ? "rgba(148, 163, 184, 0.14)" : "rgba(51, 65, 85, 0.14)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(width * 0.5, height * 0.5, (width - padX * 2) * 0.49, (height - padY * 2) * 0.46, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Declination parallels
      ctx.strokeStyle = dark ? "rgba(148, 163, 184, 0.08)" : "rgba(51, 65, 85, 0.08)";
      for (const dec of [-45, 0, 45]) {
        ctx.beginPath();
        for (let ra = 0; ra <= 360; ra += 12) {
          const [x, y] = project(ra, dec);
          if (ra === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      // RA meridians
      for (const ra of [60, 120, 180, 240, 300]) {
        ctx.beginPath();
        for (let dec = -80; dec <= 80; dec += 8) {
          const [x, y] = project(ra, dec);
          if (dec === -80) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // Faint sinusoidal Galactic plane guide
      ctx.strokeStyle = dark ? "rgba(56, 189, 248, 0.16)" : "rgba(2, 132, 199, 0.16)";
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      for (let ra = 0; ra <= 360; ra += 6) {
        const galDec = 62 * Math.sin(((ra - 192.85) * Math.PI) / 180);
        const [x, y] = project(ra, galDec);
        if (ra === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();

      const placed: { target: ToiSummary; x: number; y: number }[] = [];
      for (const item of targets) {
        const [x, y] = project(item.ra_deg, item.dec_deg);
        placed.push({ target: item, x, y });
        const color = STATUS_HEX[item.status] || "#94A3B8";
        const isActive = item.toi_id === selectedId || item.toi_id === hovered?.toi_id || item.is_demo_benchmark;

        // Soft glow
        ctx.beginPath();
        ctx.arc(x, y, isActive ? 10 : 6.5, 0, Math.PI * 2);
        ctx.fillStyle = `${color}30`;
        ctx.fill();

        // Core star dot
        ctx.beginPath();
        ctx.arc(x, y, isActive ? 4.2 : 3.0, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();

        // Reticle on selected/hovered/benchmark
        if (item.toi_id === hovered?.toi_id || item.toi_id === selectedId) {
          const pulse = reducedMotion ? 11 : 10 + 3 * Math.sin(t * 4);
          ctx.save();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.arc(x, y, pulse, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        if (item.is_demo_benchmark || item.toi_id === hovered?.toi_id) {
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.fillStyle = dark ? "#F8FAFC" : "#0F172A";
          ctx.fillText(item.toi_id, x + 9, y + 3);
        }
      }
      posMapRef.current = placed;

      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillStyle = dark ? "rgba(148, 163, 184, 0.72)" : "rgba(71, 85, 105, 0.75)";
      ctx.fillText("ALL-SKY TESS / GAIA DR4 / LAMOST FIELD", 12, 16);
      ctx.fillText("RA 0° – 360°", width - 86, height - 8);

      if (!reducedMotion) {
        rafId = requestAnimationFrame(render);
      }
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [targets, selectedId, hovered, dark, height]);

  const findNearest = (clientX: number, clientY: number): ToiSummary | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best: ToiSummary | null = null;
    let bestDist = 18;
    for (const p of posMapRef.current) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestDist) {
        bestDist = d;
        best = p.target;
      }
    }
    return best;
  };

  return (
    <div className="relative">
      <canvas
        ref={canvasRef}
        onMouseMove={(e) => setHovered(findNearest(e.clientX, e.clientY))}
        onMouseLeave={() => setHovered(null)}
        onClick={(e) => {
          const hit = findNearest(e.clientX, e.clientY);
          if (hit) onSelectTarget(hit.toi_id);
        }}
        className="block w-full cursor-pointer"
        style={{ height: `${height}px` }}
      />
      {hovered && (
        <div
          className="surface-float pointer-events-none absolute bottom-2 left-3 flex items-center gap-3 px-3 py-1.5 text-[11px] tabular-nums"
        >
          <span className="font-mono-code font-semibold" style={{ color: "var(--accent-strong)" }}>
            {hovered.toi_id}
          </span>
          <span style={{ color: "var(--ink-secondary)" }}>
            RA {hovered.ra_deg.toFixed(1)}° · Dec {hovered.dec_deg.toFixed(1)}°
          </span>
          <span style={{ color: "var(--ink-secondary)" }}>
            P={hovered.tess_period_days.toFixed(2)}d · LAMOST {hovered.lamost_n_nights}夜
          </span>
          <span style={{ color: STATUS_HEX[hovered.status] || "var(--ink-primary)" }}>
            {STATUS_ZH[hovered.status] || hovered.status}（点击进入工作台）
          </span>
        </div>
      )}
    </div>
  );
};
