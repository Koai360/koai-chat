import { useEffect, useRef, type ReactNode } from "react";

const WIDTH = 550;
const HEIGHT = 242;

/** Puntos en onda mientras se crea la imagen. Con «reducir movimiento», un solo cuadro. */
function Dots() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = ref.current?.getContext("2d");
    if (!g) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const paint = (t: number) => {
      g.clearRect(0, 0, WIDTH, HEIGHT);
      for (let x = 7; x < WIDTH; x += 14)
        for (let y = 7; y < HEIGHT; y += 14) {
          const f = 0.5 + 0.5 * Math.sin(x * 0.017 + y * 0.024 - t * 0.003 + Math.cos(y * 0.018 + t * 0.002));
          g.beginPath();
          g.arc(x, y, 1 + f * 1.7, 0, Math.PI * 2);
          g.fillStyle = `rgba(133,156,255,${0.12 + f * 0.77})`;
          g.fill();
        }
    };
    const loop = (t: number) => {
      paint(t);
      frame = reduced.matches ? 0 : requestAnimationFrame(loop);
    };
    const start = () => {
      if (!frame) frame = requestAnimationFrame(loop);
    };
    start();
    reduced.addEventListener("change", start);
    return () => {
      cancelAnimationFrame(frame);
      reduced.removeEventListener("change", start);
    };
  }, []);
  return <canvas ref={ref} id="nxDots" width={WIDTH} height={HEIGHT} aria-hidden />;
}

/** Tarjeta viva del lienzo mientras la imagen se genera. */
export function StudioBusy({ title = "Creando tu imagen…", detail, children }: { title?: string; detail: string; children?: ReactNode }) {
  return (
    <div id="nxBusy" role="status">
      <Dots />
      <b>{title}</b>
      <small>{detail}</small>
      {children}
    </div>
  );
}
