import { useEffect, useId, useRef, type CSSProperties } from "react";
import { cn } from "@/lib/cn";

/**
 * NoaAnimatedLogo — la marca de NOA dibujada en vivo sobre un `<canvas>` (4.4).
 *
 * Porta el motor del prototipo: la tinta de nueve puntos que recorre el logotipo según lo que
 * esté haciendo NOA, las ondas a los lados del inicio, la luz que sigue el trazo de las letras y
 * el logotipo luminoso del ingreso y del estudio.
 *
 *   hero    inicio: ondas amplias + letras + luz. Con `glow`, el logotipo luminoso (ingreso).
 *   inline  47×19 sobre la respuesta que se está escribiendo.
 *   studio  compacto, para barras y tableros.
 *
 * Las respuestas ya terminadas NO animan: usan `NoaInkMark` (SVG fijo). Con
 * `prefers-reduced-motion` se pinta un único cuadro, y se detiene con la pestaña oculta o el logo
 * fuera de la vista.
 */
export type NoaLogoState =
  | "idle"
  | "typing"
  | "thinking"
  | "tool"
  | "writing"
  | "speaking"
  | "listening"
  | "done"
  | "error"
  | "stopped";

export type NoaLogoVariant = "hero" | "inline" | "studio";

type RGB = [number, number, number];

const STATE_LABEL: Record<NoaLogoState, string> = {
  idle: "En espera",
  typing: "Escribiendo",
  thinking: "Pensando",
  tool: "Trabajando",
  writing: "Escribiendo",
  speaking: "Hablando",
  listening: "Escuchando",
  done: "Listo",
  error: "Error",
  stopped: "Detenido",
};

/** Trazados de `public/brand/noa-wordmark.svg` (viewBox 0 0 2048 833.83). */
const NOA_PATHS = [
  "M727.35,493.35c-23.1-20.43-34.37-35.4-53.1-53.74-15.25-16.39-33.83-31.19-47.46-49.08,46.87-330.79,509.51-415.78,666.71-118.9.36.65.37,1.45.01,2.11-1.43-.15-61.59,122.31-64.04,118.41-5.67-24.33-14.69-47.81-26.44-68.37-143.58-246.19-516.96-111.68-475.68,169.58Z",
  "M1754.26,762.07c-106.15-217.16-266.87-530.53-334.14-663.55-94.2,167.77-175.17,349.87-274.48,518.39-76.75,97.37-231.1,105.94-316.82,17.87-56.53-56.17-111.72-112.14-167.89-168.47-113.23-113.01-214.8-210.34-342.64-333.08-12.49-12.45-18.61-17.66-38.19-35.58-1.81-.16,0,694.14-.61,694.75-.27,3.59,99.9-.15,101.05,1.2,4.63-.35-2.41-447.93,2.43-447.29,130.14,124.91,256.72,257.05,385.88,380.27,129.27,109.62,338.23,99.03,448.02-32.95,41.43-50.89,64.2-108.86,95.88-164.9,39.21-71.24,90.31-176.49,107.27-200.01-.54.92,98.27,188.1,95.55,188.5-.69.5-162.38-.96-162.58.49.7,1.2-57.08,103.27-53.31,103.75,0,0,269.77,0,269.77,0,.56-.12,85.93,171.18,86.24,171.38.57,2.32,111.76.02,113.06.81-1.46-10.14-10.65-22.1-14.49-31.58Z",
];

/* ------------------------------------------------------------------ tinta */

const RAMPS: Record<Exclude<NoaLogoState, "writing">, [RGB, RGB]> = {
  idle: [[31, 86, 224], [75, 217, 255]],
  thinking: [[32, 75, 224], [87, 224, 255]],
  tool: [[255, 166, 5], [255, 241, 70]],
  done: [[25, 198, 95], [126, 246, 101]],
  error: [[244, 43, 62], [255, 104, 91]],
  stopped: [[117, 128, 147], [187, 196, 209]],
  listening: [[43, 157, 255], [96, 238, 245]],
  speaking: [[37, 137, 245], [103, 237, 253]],
  typing: [[37, 110, 240], [81, 212, 255]],
};

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const mix = (a: RGB, b: RGB, k: number): RGB => [
  Math.round(a[0] + (b[0] - a[0]) * k),
  Math.round(a[1] + (b[1] - a[1]) * k),
  Math.round(a[2] + (b[2] - a[2]) * k),
];
const css = (c: RGB) => `rgb(${c[0]},${c[1]},${c[2]})`;

/** Color de la tinta en la posición `x` (0–1) del logotipo. */
function inkRgb(state: NoaLogoState, position: number, t: number, progress = 0.5): RGB {
  const x = clamp(position);
  const wave = 0.5 + 0.5 * Math.cos(2 * Math.PI * (x * 0.73 - t * (state === "tool" ? 1.12 : 0.84)));
  if (state === "writing") {
    // Lo ya escrito se consolida en verde; lo que falta sigue en dorado.
    const leading = clamp((clamp(progress) * 1.5 - x) * 2);
    const gold = mix(...RAMPS.tool, 0.28 + 0.72 * wave);
    return mix(gold, mix(...RAMPS.done, 0.15 + 0.85 * wave), leading);
  }
  const moving =
    state === "thinking" || state === "tool" || state === "typing" || state === "speaking" || state === "listening";
  const k = moving ? wave : state === "idle" ? clamp(x + 0.12 * (wave - 0.5)) : x;
  return mix(...RAMPS[state], k);
}

const HOME_STOPS: [number, RGB][] = (
  [
    [0, 0x8147fa],
    [0.18, 0x8147fa],
    [0.47, 0x3069fc],
    [0.62, 0x2f80fc],
    [0.74, 0x2f92fc],
    [0.86, 0x2faafc],
    [0.95, 0x2fbdfc],
    [1, 0x0fc1fc],
  ] as [number, number][]
).map(([u, v]) => [u, [(v >> 16) & 255, (v >> 8) & 255, v & 255]]);

/** Tinta del inicio: una onda desplaza el violeta entre la N y la A sin tocar la forma. */
function homeInk(position: number, seconds: number): RGB {
  const x = clamp(position);
  const wave = 0.5 - 0.5 * Math.cos(2 * Math.PI * (0.73 * x - seconds / 4.8 - 0.18));
  const u = x + (wave - x) * 0.62 * Math.sin(Math.PI * x);
  let k = 1;
  while (k < HOME_STOPS.length - 1 && u > HOME_STOPS[k][0]) k++;
  const [start, a] = HOME_STOPS[k - 1];
  const [end, b] = HOME_STOPS[k];
  return mix(a, b, clamp((u - start) / (end - start)));
}

/* ------------------------------------------------------------------ inicio */

/** Ondas a ambos lados. La franja central (dos veces el alto) es de las letras. */
function drawHomeWaves(ctx: CanvasRenderingContext2D, w: number, h: number, letterH: number, seconds: number) {
  const cx = w / 2;
  const cy = h / 2;
  const from = letterH + Math.max(5, 0.065 * letterH);
  const span = Math.min(cx - from, 2.7 * letterH);
  if (span <= 1) return;
  const phase = (seconds * Math.PI) / 4.8;
  const steps = Math.max(20, Math.ceil(span / 2));
  const amp = Math.min(1, span / (1.48 * letterH));
  const height = letterH * (0.42 + 0.32 * amp);
  ctx.save();
  ctx.lineWidth = 0.95;
  for (const side of [-1, 1]) {
    const rgb = side < 0 ? "129,71,250" : "15,193,252";
    const start = cx + side * from;
    const grad = ctx.createLinearGradient(start, 0, start + side * span, 0);
    for (const [p, a] of [[0, 0], [0.09, 0.88], [0.25, 1], [0.52, 0.6], [0.78, 0.2], [1, 0]]) {
      grad.addColorStop(p, `rgba(${rgb},${a})`);
    }
    ctx.strokeStyle = grad;
    for (let j = 0; j < 26; j++) {
      const v = j / 25;
      ctx.globalAlpha = j === 12 ? 0.14 : 0.047;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const x = side * (1 + (1.38 + 1.06 * amp) * u);
        const wave =
          0.16 * Math.sin(2.8 * x + phase + v * 1.55) + 0.09 * Math.cos(5 * x - phase + v * 0.75) + 0.065 * (v - 0.5);
        const px = start + side * u * span;
        const py = cy + wave * height;
        if (i) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Recorrido de la luz: la N, el bucle completo de la O y la A (coordenadas del SVG). */
const LIGHT_ROUTE = [
  [330, 757], [330, 265], [330, 208, 362, 246], [796, 678],
  [906, 786, 1092, 769, 1181, 655],
  [1273, 545, 1291, 334, 1192, 231],
  [1007, 44, 669, 162, 678, 434],
  [680, 530, 731, 613, 796, 678],
  [906, 786, 1092, 769, 1181, 655],
  [1248, 569, 1343, 357, 1400, 249],
  [1420, 203, 1443, 254], [1580, 525],
  [1597, 555, 1560, 555], [1382, 555],
  [1347, 555, 1347, 583, 1382, 583], [1580, 583],
  [1609, 583, 1621, 612], [1694, 757],
];
const LIGHT_CYCLE = 9.6;

type Light = { x: number; y: number; alpha: number };
let lightAtCache: ((seconds: number) => Light) | null = null;

/** Posición de la luz en el segundo dado; la longitud de arco mantiene pareja la velocidad. */
function lightAt(seconds: number): Light {
  if (!lightAtCache) {
    let [x, y] = LIGHT_ROUTE[0];
    let length = 0;
    const samples = [{ x, y, length }];
    for (const c of LIGHT_ROUTE.slice(1)) {
      const a = x;
      const b = y;
      const n = c.length === 2 ? 1 : 96;
      for (let j = 1; j <= n; j++) {
        const t = j / n;
        const u = 1 - t;
        const coord = (from: number, i: number) =>
          c.length === 2
            ? c[i]
            : c.length === 4
              ? u * u * from + 2 * u * t * c[i] + t * t * c[i + 2]
              : u * u * u * from + 3 * u * u * t * c[i] + 3 * u * t * t * c[i + 2] + t * t * t * c[i + 4];
        const px = coord(a, 0);
        const py = coord(b, 1);
        length += Math.hypot(px - x, py - y);
        x = px;
        y = py;
        samples.push({ x, y, length });
      }
    }
    lightAtCache = (s) => {
      const phase = ((((s + 0.76) % LIGHT_CYCLE) + LIGHT_CYCLE) % LIGHT_CYCLE) / LIGHT_CYCLE;
      const distance = phase * length;
      let lo = 0;
      let hi = samples.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (samples[mid].length < distance) lo = mid;
        else hi = mid;
      }
      const a = samples[lo];
      const b = samples[hi];
      const k = (distance - a.length) / (b.length - a.length || 1);
      const fade = Math.min(1, Math.min(phase, 1 - phase) / 0.024);
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, alpha: fade * fade * (3 - 2 * fade) };
    };
  }
  return lightAtCache(seconds);
}

/** Halo radial ya pintado: se estampa muchas veces por cuadro. */
function haloSprite(stops: [number, string][]): HTMLCanvasElement {
  const el = document.createElement("canvas");
  el.width = el.height = 64;
  const ctx = el.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    for (const [p, c] of stops) g.addColorStop(p, c);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  return el;
}

const TRAIL_TILES = 60;
const TRAIL_SECONDS = 0.68;

type Frame = {
  ctx: CanvasRenderingContext2D;
  /** Tamaño en píxeles CSS. */
  w: number;
  h: number;
  state: NoaLogoState;
  progress: number;
  /** Segundos transcurridos desde el cuadro anterior (0 = repintar sin avanzar). */
  dt: number;
  /** Segundos desde que empezó el estado actual. */
  age: number;
  motion: boolean;
};
type Painter = (frame: Frame) => void;

function letteringPath(): Path2D {
  const path = new Path2D();
  for (const d of NOA_PATHS) path.addPath(new Path2D(d));
  return path;
}

function fillLetters(ctx: CanvasRenderingContext2D, letters: Path2D, count: number, color: (x: number) => RGB) {
  const g = ctx.createLinearGradient(279, 0, 1769, 0);
  for (let i = 0; i < count; i++) g.addColorStop(i / (count - 1), css(color(i / (count - 1))));
  ctx.fillStyle = g;
  ctx.fill(letters);
}

function homePainter(): Painter {
  const letters = letteringPath();
  const shine = haloSprite([
    [0, "#ffffff"],
    [0.25, "#ffffff"],
    [0.31, "rgba(239,250,255,.94)"],
    [0.42, "rgba(215,239,255,.55)"],
    [0.68, "rgba(214,235,255,.18)"],
    [1, "rgba(214,235,255,0)"],
  ]);
  const trail = haloSprite([
    [0, "#ffffff"],
    [0.1, "rgba(240,249,255,.98)"],
    [0.23, "rgba(226,245,255,.67)"],
    [0.46, "rgba(201,234,255,.20)"],
    [0.74, "rgba(177,215,255,.065)"],
    [1, "rgba(163,211,255,0)"],
  ]);
  let time = 0;
  return ({ ctx, w, h, state, dt, age, motion }) => {
    time = (time + dt * (state === "listening" ? 1.5 : state === "typing" ? 1.3 : 1)) % LIGHT_CYCLE;
    ctx.clearRect(0, 0, w, h);
    // La caja de las letras mide dos veces su alto; en pantallas angostas manda el ancho.
    const letterH = Math.min(h, w / 2);
    if (w >= 560) drawHomeWaves(ctx, w, h, letterH, time);
    ctx.save();
    const k = letterH / 745;
    ctx.translate(w / 2, h / 2);
    ctx.scale(k, k);
    ctx.translate(-1024, -440);
    const calm = state === "idle" || state === "typing" || state === "listening";
    if (calm) fillLetters(ctx, letters, 49, (x) => homeInk(x, time % 4.8));
    else fillLetters(ctx, letters, 9, (x) => inkRgb(state, x, age));
    if (motion) {
      ctx.save();
      ctx.clip(letters);
      for (let i = 0; i < TRAIL_TILES; i++) {
        const back = (i + 1) / TRAIL_TILES;
        const left = 1 - back;
        const p = lightAt(time - back * TRAIL_SECONDS);
        const size = 68 * (0.59 + 0.41 * left);
        ctx.globalAlpha = 0.46 * p.alpha * left ** 1.62;
        ctx.drawImage(trail, p.x - size / 2, p.y - size / 2, size, size);
      }
      const p = lightAt(time);
      ctx.globalAlpha = p.alpha;
      ctx.drawImage(shine, p.x - 52, p.y - 52, 104, 104);
      ctx.restore();
      // El núcleo cruza entero los dos cortes de la O.
      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(p.x, p.y, 13, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.restore();
  };
}

/* ------------------------------------------------------------------ respuesta viva */

function inlinePainter(): Painter {
  const letters = letteringPath();
  return ({ ctx, w, h, state, progress, age }) => {
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    const k = Math.min(w / 2048, h / 833.83);
    ctx.scale(k, k);
    fillLetters(ctx, letters, 9, (x) => inkRgb(state, x, age, progress));
    ctx.restore();
  };
}

/* ------------------------------------------------------------------ logotipo luminoso */

/** Motor de luz por píxel del ingreso y del estudio: brillo, seda, ondas y polvo. */
function makeNoaLight(W: number, H: number) {
  const { cos, sin, exp } = Math;
  const TAU = 2 * Math.PI;
  const N = W * H;
  const scale = H / 2.35;
  const cx = W * 0.5;
  const cy = H * 0.5;
  const base = new Float32Array(N);
  const field = new Float32Array(N);
  const ink: [number, number, number, number][] = [];
  const edge: [number, number, number, number][] = [];
  const dust: [number, number, number, number, number][] = [];
  const pixels = new Uint8ClampedArray(4 * N);
  let seed = 1490;
  const rnd = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;

  const shine = (A: Float32Array, ux: number, uy: number, ur: number, intensity: number) => {
    const x = cx + ux * scale;
    const y = cy + uy * scale;
    const r = Math.max(1, ur * scale);
    const x0 = Math.max(0, Math.floor(x - r));
    const x1 = Math.min(W - 1, Math.ceil(x + r));
    const y0 = Math.max(0, Math.floor(y - r));
    const y1 = Math.min(H - 1, Math.ceil(y + r));
    const inv = 1 / (r * r);
    for (let j = y0; j <= y1; j++) {
      const d = 1 - (j - y) * (j - y) * inv;
      for (let i = x0; i <= x1; i++) {
        const a = d - (i - x) * (i - x) * inv;
        if (a > 0) A[j * W + i] += intensity * a * a * a;
      }
    }
  };
  const dot = (A: Float32Array, x: number, y: number, k: number) => {
    const xf = cx + x * scale;
    const yf = cy + y * scale;
    const i = Math.floor(xf);
    const j = Math.floor(yf);
    if (i < 0 || j < 0 || i >= W - 1 || j >= H - 1) return;
    const n = j * W + i;
    const u = xf - i;
    const v = yf - j;
    A[n] += k * (1 - u) * (1 - v);
    A[n + 1] += k * u * (1 - v);
    A[n + W] += k * (1 - u) * v;
    A[n + W + 1] += k * u * v;
  };

  // Contorno de las letras, muestreado a paso parejo.
  const outlines = NOA_PATHS.map((d) => {
    const v = (d.match(/[-+]?(?:\d*\.)?\d+/g) ?? []).map(Number);
    let x = v[0];
    let y = v[1];
    const curve: [number, number][] = [];
    const point = (px: number, py: number) => curve.push([(px - 1024) / 745, (py - 440) / 745]);
    point(x, y);
    for (let i = 2; i + 5 < v.length; i += 6) {
      const [a, b, c, e, f, g] = v.slice(i, i + 6);
      const num = Math.max(18, Math.ceil(Math.hypot(f, g) * 0.5));
      for (let j = 1; j <= num; j++) {
        const t = j / num;
        const u = 1 - t;
        point(
          x + 3 * t * u * u * a + 3 * t * t * u * c + t * t * t * f,
          y + 3 * t * u * u * b + 3 * t * t * u * e + t * t * t * g,
        );
      }
      x += f;
      y += g;
    }
    const p = [...curve, curve[0]];
    let distance = 0;
    for (let j = 1; j < p.length; j++) {
      const [x1, y1] = p[j - 1];
      const [x2, y2] = p[j];
      const len = Math.hypot(x2 - x1, y2 - y1);
      const n = Math.max(1, Math.ceil(len * 285));
      for (let i = 0; i < n; i++) {
        edge.push([
          x1 + ((x2 - x1) * i) / n,
          y1 + ((y2 - y1) * i) / n,
          distance + (len * i) / n,
          Math.min(0.95, (len * 230) / n),
        ]);
      }
      distance += len;
    }
    return p;
  });
  for (const path of outlines) {
    for (let j = 0; j < H; j++) {
      const y = (j - cy) / scale;
      const cuts: number[] = [];
      for (let a = 1; a < path.length; a++) {
        const [x1, y1] = path[a - 1];
        const [x2, y2] = path[a];
        if (y1 > y !== y2 > y) cuts.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
      }
      cuts.sort((a, b) => a - b);
      for (let k = 0; k + 1 < cuts.length; k += 2) {
        for (let i = Math.max(0, Math.ceil(cx + cuts[k] * scale)); i < Math.min(W, cx + cuts[k + 1] * scale); i++) {
          ink.push([j * W + i, (i - cx) / scale, y, rnd()]);
          base[j * W + i] = 0.24 + 0.042 * rnd();
        }
      }
    }
  }
  for (let j = 0; j < edge.length; j += 10) {
    const [x, y] = edge[j];
    shine(base, x, y, 0.38, 0.011);
    shine(base, x, y, 0.105, 0.046);
  }
  for (let j = 0; j < 1550; j++) dust.push([rnd() * 2 - 1, rnd() * 2 - 1, rnd(), rnd(), rnd()]);
  const positions = Array.from({ length: W }, (_, i) => ((i - cx) / scale) * 0.5 + 0.5);

  let t = 0;
  let last = 0;
  let prevPhase: NoaLogoState | null = null;
  let blend = 0;
  let prevFrame: Uint8ClampedArray | null = null;

  return (time: number, phase: NoaLogoState) => {
    const think = phase === "thinking";
    const search = phase === "tool";
    const speak = phase === "speaking" || phase === "listening";
    const typing = phase === "typing" || phase === "writing";
    const step = time - last;
    t += step * (think ? 2.9 : search ? 3.65 : typing ? 3.4 : speak ? 4.15 : 1.05);
    if (step === 0) {
      blend = 0;
      prevFrame = null;
    } else if (prevPhase && prevPhase !== phase) {
      blend = 1;
      prevFrame = pixels.slice();
    }
    blend = Math.max(0, blend - step * 3.6);
    prevPhase = phase;
    last = time;

    const pulse = 0.5 + 0.5 * cos(t * 1.85);
    const amp = speak ? 0.45 + 0.3 * sin(time * 8) + 0.25 * cos(time * 17) : think ? 0.45 * pulse : 0.08;
    field.set(base);
    const beam = search ? 1.03 * sin(3 * time) : typing ? ((time * 0.85) % 1) * 2.6 - 1.3 : 1.2 * sin(time * 0.83);
    for (const [n, x, y, g] of ink) {
      const u = x - beam;
      const band = exp(-u * u * (search ? 110 : 48));
      const silk = 0.5 + 0.5 * sin(y * 65 + x * 29 + 10 * sin(x * 4 + y * 9 + t * 0.76) + t);
      field[n] +=
        0.1 + 0.21 * silk * silk + 0.092 * g + 0.12 * pulse + band * (search ? 1.1 : 0.49) + amp * 0.14 +
        (phase === "done" ? 0.24 : 0);
    }
    for (const [x, y, len, k] of edge) {
      const a = Math.pow(0.5 + 0.5 * cos(len * 3.8 - t * 2), 9);
      dot(field, x, y, (k * (0.43 + a * 0.79) * scale) / 100);
      for (let j = 1; j <= 3; j++) {
        const delta = j * 0.008 + sin(6 * len + t + j * 0.28) * (0.012 + 0.012 * amp);
        dot(field, x + delta * sin(len * 5 + t), y + delta * cos(len * 4 - t * 0.6), (0.08 * k * (1 + a) * scale) / 100);
      }
    }
    for (let j = 0; j < 26; j++) {
      const v = j / 25;
      for (let i = 0; i < W; i++) {
        const x = (i - cx) / scale;
        const dist = Math.abs(x);
        const f = clamp((dist - 0.8) * 2.6);
        const wave =
          0.16 * sin(2.8 * x + 0.68 * t + v * 1.55) + 0.09 * cos(5 * x - 0.45 * t + v * 0.75) + 0.065 * (v - 0.5);
        const y = wave * (0.6 + amp * 1.7) + (speak ? 0.13 * sin(x * 13 + t * 2) * amp : 0);
        dot(field, x, y, (0.007 + 0.017 * f) * exp(-0.7 * (dist - 1.1) ** 2));
      }
    }
    for (const [a, b, c, d, e] of dust) {
      let x = a * 2.55;
      let y = b * (0.2 + 0.62 * c) + 0.12 * sin(3 * x + 0.6 * t + d);
      if (think) {
        const angle = e * TAU + time * (0.63 + c * 0.32);
        x = cos(angle) * (0.75 + d * 0.48);
        y = sin(angle) * (0.26 + c * 0.41) + x * 0.08;
      }
      const k = e ** 4 * (0.3 + 0.7 * (0.5 + 0.5 * cos(d * 12 + time * 2.7))) * exp(-0.4 * x * x);
      if (d > 0.83) {
        const pos = edge[Math.floor(edge.length * ((c + t * 0.016) % 1))];
        x = pos[0] + a * 0.036;
        y = pos[1] + b * 0.03;
      }
      if (k > 0.03) shine(field, x, y, 0.005 + 0.009 * e, k * 1.25);
    }
    for (let i = 0; i < 3; i++) {
      const [x, y] = edge[Math.floor(edge.length * ((t * 0.052 + 0.012 + i * 0.325) % 1))];
      shine(field, x, y, 0.2, 0.26);
      shine(field, x, y, 0.065, 0.6);
      shine(field, x, y, 0.022, 1.4);
    }
    if (search) shine(field, beam, 0, 0.57, 0.23);
    if (phase === "done") shine(field, 0, 0, 1.12, 0.22);

    const tint = positions.map((x) => inkRgb(phase, x, time));
    for (let y = 0, idx = 0; y < H; y++) {
      for (let x = 0; x < W; x++, idx++) {
        const [r, g, b] = tint[x];
        const k = field[idx] * 0.78;
        const p = idx * 4;
        const a = Math.min(1, k);
        const h = 0.16 * clamp(k - 1);
        const cr = a * (((1 - h) * r) / 255 + h);
        const cg = a * (((1 - h) * g) / 255 + h);
        const cb = a * (((1 - h) * b) / 255 + h);
        const alpha = Math.min(1, Math.max(cr, cg, cb));
        if (alpha < 0.002) {
          pixels[p + 3] = 0;
          continue;
        }
        pixels[p] = (255 * cr) / alpha;
        pixels[p + 1] = (255 * cg) / alpha;
        pixels[p + 2] = (255 * cb) / alpha;
        pixels[p + 3] = 255 * alpha;
      }
    }
    if (blend && prevFrame) for (let k = 0; k < pixels.length; k++) pixels[k] += blend * (prevFrame[k] - pixels[k]);
    return pixels;
  };
}

function lightPainter(): Painter {
  let engine: ReturnType<typeof makeNoaLight> | null = null;
  let size = "";
  let time = 0;
  return ({ ctx, state, dt, motion }) => {
    const { width, height } = ctx.canvas;
    const key = `${width}x${height}`;
    if (!engine || key !== size) {
      engine = makeNoaLight(width, height);
      size = key;
    }
    time += dt;
    // Sin movimiento, un cuadro con la luz ya repartida (el instante 0 es el más apagado).
    const pixels = engine(motion ? time : 0.28, state);
    ctx.putImageData(new ImageData(pixels, width, height), 0, 0);
  };
}

/* ------------------------------------------------------------------ componente */

interface NoaAnimatedLogoProps {
  variant: NoaLogoVariant;
  state?: NoaLogoState;
  /** Avance de lo escrito (0–1); sólo pinta en `writing`. */
  progress?: number;
  /** Sólo `hero`: logotipo luminoso (pantalla de ingreso). */
  glow?: boolean;
  /** Oculto a lectores de pantalla (cuando el estado ya se dice en texto al lado). */
  decorative?: boolean;
  id?: string;
  className?: string;
  style?: CSSProperties;
}

const VARIANT_CLASS: Record<NoaLogoVariant, string> = {
  hero: "h-full w-full",
  inline: "h-[19.14px] w-[47px]",
  studio: "h-[86px] w-[130px]",
};

export function NoaAnimatedLogo({
  variant,
  state = "idle",
  progress = 0.5,
  glow = false,
  decorative = false,
  id,
  className,
  style,
}: NoaAnimatedLogoProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef({ state, progress });
  const repaint = useRef<() => void>(() => {});
  const luminous = variant === "studio" || (variant === "hero" && glow);

  useEffect(() => {
    const changed = live.current.state !== state;
    live.current = { state, progress };
    if (changed) repaint.current();
  }, [state, progress]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const painter = luminous ? lightPainter() : variant === "hero" ? homePainter() : inlinePainter();
    // El inicio va a ritmo de pantalla; los demás a ~25-30 cuadros, como el prototipo.
    const interval = luminous ? 40 : variant === "hero" ? 15 : 34;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let last = 0;
    let visible = true;
    let current: NoaLogoState = live.current.state;
    let since = performance.now();

    const paint = (now: number, dt: number) => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h) return;
      // El motor por píxel se acota a 1024 px de ancho, como el prototipo: más no llega a tiempo a cada cuadro.
      const ratio = Math.min(2, window.devicePixelRatio || 1, luminous ? 1024 / w : 2);
      const width = Math.round(w * ratio);
      const height = Math.round(h * ratio);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      if (live.current.state !== current) {
        current = live.current.state;
        since = now;
      }
      const motion = !reduced.matches;
      ctx.setTransform(width / w, 0, 0, height / h, 0, 0);
      painter({
        ctx,
        w,
        h,
        state: current,
        progress: motion ? live.current.progress : 0.5,
        dt: motion ? dt : 0,
        age: motion ? (now - since) / 1000 : 0.28,
        motion,
      });
    };
    const loop = (now: number) => {
      frame = 0;
      if (reduced.matches || document.hidden || !visible) return;
      if (now - last >= interval) {
        paint(now, Math.min(65, now - last) / 1000);
        last = now;
      }
      frame = requestAnimationFrame(loop);
    };
    const refresh = () => {
      const now = performance.now();
      paint(now, 0);
      if (!frame && !reduced.matches && !document.hidden && visible) {
        last = now;
        frame = requestAnimationFrame(loop);
      }
    };

    refresh();
    // Con el bucle andando el cambio de estado entra solo en el próximo cuadro.
    repaint.current = () => {
      if (!frame) refresh();
    };
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(refresh);
    resized?.observe(canvas);
    const seen =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((entries) => {
            visible = entries[entries.length - 1].isIntersecting; // la última: pueden llegar juntas
            if (visible) refresh();
          });
    seen?.observe(canvas);
    document.addEventListener("visibilitychange", refresh);
    reduced.addEventListener("change", refresh);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      repaint.current = () => {};
      resized?.disconnect();
      seen?.disconnect();
      document.removeEventListener("visibilitychange", refresh);
      reduced.removeEventListener("change", refresh);
    };
  }, [variant, luminous]);

  return (
    <canvas
      ref={canvasRef}
      id={id}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : variant === "hero" ? "NOA" : `NOA · ${STATE_LABEL[state]}`}
      aria-hidden={decorative || undefined}
      data-noa-logo={variant}
      data-phase={state}
      className={cn("block select-none", VARIANT_CLASS[variant], className)}
      style={style}
    />
  );
}

/**
 * NoaInkMark — el logotipo fijo de una respuesta ya terminada: verde si llegó completa, rojo si se
 * cortó, gris si la detuviste. SVG simple: un historial largo no debe tener un lienzo por mensaje.
 */
export function NoaInkMark({
  state = "done",
  decorative = false,
  className,
}: {
  state?: "idle" | "done" | "error" | "stopped";
  decorative?: boolean;
  className?: string;
}) {
  const id = `noa-ink-${useId().replace(/[^\w-]/g, "")}`;
  const [from, to] = RAMPS[state];
  return (
    <svg
      viewBox="0 0 2048 833.83"
      width="47"
      height="19.14"
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : `NOA · ${STATE_LABEL[state]}`}
      aria-hidden={decorative || undefined}
      data-phase={state}
      className={cn("block select-none", className)}
    >
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="279" x2="1769" y1="440" y2="440">
          <stop offset="0" stopColor={css(from)} />
          <stop offset="1" stopColor={css(to)} />
        </linearGradient>
      </defs>
      <g fill={`url(#${id})`}>
        {NOA_PATHS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}
