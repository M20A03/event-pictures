"use client";

import { useEffect, useRef } from "react";

export function SnowCanvas({ density = 45 }: { density?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    ) {
      return;
    }
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;

    let w = 0;
    let h = 0;
    let animId = 0;
    let flakes: { x: number; y: number; r: number; s: number; d: number }[] = [];

    const resize = () => {
      w = c.width = window.innerWidth;
      h = c.height = window.innerHeight;
      const n = Math.round(density * Math.min(1.6, (w * h) / (1280 * 720)));
      flakes = Array.from({ length: n }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        r: Math.random() * 2.2 + 0.6,
        s: Math.random() * 0.6 + 0.25,
        d: Math.random() * 1.5,
      }));
    };

    const tick = (t: number) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "rgba(255,255,255,0.72)";
      ctx.beginPath();
      for (const f of flakes) {
        f.y += f.s;
        f.x += Math.sin(t / 1800 + f.d) * 0.3;
        if (f.y > h + 4) {
          f.y = -4;
          f.x = Math.random() * w;
        }
        ctx.moveTo(f.x, f.y);
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      }
      ctx.fill();
      animId = requestAnimationFrame(tick);
    };

    window.addEventListener("resize", resize);
    resize();
    animId = requestAnimationFrame(tick);
    return () => {
      window.removeEventListener("resize", resize);
      cancelAnimationFrame(animId);
    };
  }, [density]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0"
    />
  );
}
