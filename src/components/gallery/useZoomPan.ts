import { useCallback, useEffect, useRef, useState } from "react";

const MIN_ZOOM = 1;
const MAX_ZOOM = 8;

interface Point {
  x: number;
  y: number;
}
interface Transform extends Point {
  key: string;
  z: number;
}

/**
 * Zoom y desplazamiento del visor. `z = 1` es la imagen encajada. Los puntos son
 * relativos al centro del marco. Cambiar `key` vuelve a encajar.
 */
export function useZoomPan(key: string, onStep: (direction: 1 | -1) => void) {
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const [state, setState] = useState<Transform>({ key, z: 1, x: 0, y: 0 });
  const transform = state.key === key ? state : { key, z: 1, x: 0, y: 0 };
  const current = useRef(transform);
  useEffect(() => {
    current.current = transform;
  });

  const apply = useCallback(
    (z: number, x: number, y: number) => {
      const image = imageRef.current;
      const nextZ = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
      const limit = (value: number, size: number, box: number) => {
        const max = Math.max(0, (size * nextZ - box) / 2);
        return Math.min(max, Math.max(-max, value));
      };
      const next = {
        key,
        z: nextZ,
        x: image && frame ? limit(x, image.offsetWidth, frame.clientWidth) : 0,
        y: image && frame ? limit(y, image.offsetHeight, frame.clientHeight) : 0,
      };
      current.current = next;
      setState(next);
    },
    [frame, key],
  );

  /** Escala manteniendo quieto el punto `at`. */
  const zoomTo = useCallback(
    (z: number, at: Point = { x: 0, y: 0 }) => {
      const from = current.current;
      const nextZ = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
      const k = nextZ / from.z;
      apply(nextZ, at.x - (at.x - from.x) * k, at.y - (at.y - from.y) * k);
    },
    [apply],
  );

  const zoomBy = useCallback((factor: number) => zoomTo(current.current.z * factor), [zoomTo]);
  const fit = useCallback(() => apply(1, 0, 0), [apply]);

  useEffect(() => {
    if (!frame) return;
    const pointers = new Map<number, Point>();
    let drag: { start: Point; origin: Transform; time: number; single: boolean } | null = null;
    let pinch: { distance: number; mid: Point; origin: Transform } | null = null;
    let lastTap: (Point & { time: number }) | null = null;

    const at = (e: { clientX: number; clientY: number }): Point => {
      const box = frame.getBoundingClientRect();
      return { x: e.clientX - box.left - box.width / 2, y: e.clientY - box.top - box.height / 2 };
    };
    const pair = () => {
      const [a, b] = [...pointers.values()];
      return {
        distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
    };

    const down = (e: PointerEvent) => {
      if (e.button > 0 || pointers.size >= 2) return;
      pointers.set(e.pointerId, at(e));
      frame.setPointerCapture(e.pointerId);
      if (pointers.size === 2) {
        pinch = { ...pair(), origin: current.current };
        drag = null;
        lastTap = null;
      } else {
        drag = { start: at(e), origin: current.current, time: Date.now(), single: true };
      }
    };
    const move = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      const point = at(e);
      pointers.set(e.pointerId, point);
      if (pinch && pointers.size === 2) {
        const { distance, mid } = pair();
        const { origin } = pinch;
        const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (origin.z * distance) / pinch.distance));
        const k = z / origin.z;
        apply(z, mid.x - (pinch.mid.x - origin.x) * k, mid.y - (pinch.mid.y - origin.y) * k);
      } else if (drag && drag.origin.z > 1) {
        apply(
          drag.origin.z,
          drag.origin.x + point.x - drag.start.x,
          drag.origin.y + point.y - drag.start.y,
        );
      }
    };
    const up = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      const gesture = drag;
      drag = pinch = null;
      if (pointers.size) {
        // Quedó un dedo del pinch: sigue como arrastre, sin contar como toque
        const [rest] = [...pointers.values()];
        drag = { start: rest, origin: current.current, time: Date.now(), single: false };
        return;
      }
      if (e.type !== "pointerup" || !gesture?.single) return;
      const point = at(e);
      const dx = point.x - gesture.start.x;
      const dy = point.y - gesture.start.y;
      const elapsed = Date.now() - gesture.time;
      if (gesture.origin.z === 1 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.6) {
        lastTap = null;
        if (elapsed < 800) onStep(dx < 0 ? 1 : -1);
        return;
      }
      if (Math.hypot(dx, dy) > 9 || elapsed > 350) {
        lastTap = null;
        return;
      }
      const now = Date.now();
      if (
        lastTap &&
        now - lastTap.time < 330 &&
        Math.hypot(point.x - lastTap.x, point.y - lastTap.y) < 32
      ) {
        lastTap = null;
        zoomTo(current.current.z > 1 ? 1 : 2.5, point);
      } else {
        lastTap = { ...point, time: now };
      }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 300 : 1;
      const delta = Math.min(350, Math.max(-350, e.deltaY * unit));
      // ctrlKey = pinch del trackpad: deltas chicos
      zoomTo(current.current.z * Math.exp(-delta * (e.ctrlKey ? 0.012 : 0.0028)), at(e));
    };
    // Safari: sin esto el pinch también agranda la página
    const block = (e: Event) => e.preventDefault();

    frame.addEventListener("pointerdown", down);
    frame.addEventListener("pointermove", move);
    frame.addEventListener("pointerup", up);
    frame.addEventListener("pointercancel", up);
    frame.addEventListener("wheel", wheel, { passive: false });
    frame.addEventListener("gesturestart", block);
    const observer = new ResizeObserver(() => {
      const { z, x, y } = current.current;
      apply(z, x, y);
    });
    observer.observe(frame);
    return () => {
      frame.removeEventListener("pointerdown", down);
      frame.removeEventListener("pointermove", move);
      frame.removeEventListener("pointerup", up);
      frame.removeEventListener("pointercancel", up);
      frame.removeEventListener("wheel", wheel);
      frame.removeEventListener("gesturestart", block);
      observer.disconnect();
    };
  }, [frame, apply, zoomTo, onStep]);

  return { frameRef: setFrame, imageRef, transform, zoomBy, fit };
}
