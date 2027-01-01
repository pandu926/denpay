import { useEffect, useRef, useState } from 'react';
import { Rotate3D, RotateCcw } from 'lucide-react';
import { artwork, finishes } from './cardArt';

export default function CardStage() {
  const viewport = useRef<HTMLDivElement>(null);
  const controls = useRef({
    flip() {},
    rotate(_amount: number) {},
    reset() {},
    color(_index: number) {},
  });
  const [finish, select] = useState(0);
  useEffect(() => {
    const root = viewport.current!;
    const fallback = root.querySelector('div')!;
    const canvas = root.querySelector('canvas')!;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let stopped = false,
      visible = true,
      frame = 0,
      last = 0;
    let renderer: ReturnType<typeof import('./renderer').createCard> | undefined;
    let front = artwork(0, false),
      back = artwork(0, true);
    fallback.replaceChildren(front, back);
    let x = 0.24,
      y = -0.34,
      targetX = x,
      targetY = y,
      spin = 0;
    let drag: { id: number; x: number; y: number; start: number } | null = null;
    function paint(time: number) {
      frame = 0;
      if (!visible || stopped) return;
      const idle = Math.abs(targetX - x) + Math.abs(targetY - y) < 0.001;
      if (idle && !motion.matches && !drag && time - last < 32) {
        wake();
        return;
      }
      const k = motion.matches ? 1 : 1 - Math.exp(-Math.min(65, time - last) * 0.012);
      last = time;
      x += (targetX - x) * k;
      y += (targetY - y) * k;
      const wave = motion.matches || drag ? 0 : Math.sin(time * 0.00085) * 0.028;
      const a = x + wave,
        b = y + wave * 0.85,
        c = 0.27 + wave * 0.25;
      if (renderer) renderer.draw(a, b, c);
      else
        fallback.style.transform =
          'rotateZ(' + -c + 'rad) rotateX(' + a + 'rad) rotateY(' + b + 'rad)';
      if (!motion.matches && !drag) wake();
      else if (Math.abs(x - targetX) + Math.abs(y - targetY) > 0.001) wake();
    }
    function wake() {
      if (visible && !frame && !stopped) frame = requestAnimationFrame(paint);
    }
    function reset() {
      targetY = spin - 0.34;
      targetX = 0.24;
      wake();
    }
    function rotate(amount: number) {
      spin += amount;
      reset();
    }
    controls.current = {
      flip: () => rotate(Math.PI),
      rotate,
      reset() {
        spin = 0;
        reset();
      },
      color(index) {
        front = artwork(index, false);
        back = artwork(index, true);
        fallback.replaceChildren(front, back);
        renderer?.change(front, back);
        wake();
      },
    };
    function down(e: PointerEvent) {
      if (drag || e.button !== 0) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, start: spin };
      root.setPointerCapture(e.pointerId);
      wake();
    }
    function move(e: PointerEvent) {
      const rect = root.getBoundingClientRect();
      if (drag && e.pointerId === drag.id) {
        targetY = drag.start - 0.34 + ((e.clientX - drag.x) * Math.PI * 2) / rect.width;
        targetX = Math.max(-0.95, Math.min(1, 0.24 + ((e.clientY - drag.y) * 3) / rect.height));
      } else if (!drag && e.pointerType === 'mouse' && !motion.matches) {
        targetY = spin - 0.34 + ((e.clientX - rect.left) / rect.width - 0.5) * 0.8;
        targetX = 0.24 + ((e.clientY - rect.top) / rect.height - 0.5) * 0.65;
      }
      wake();
    }
    function end(e: PointerEvent) {
      if (!drag || drag.id !== e.pointerId) return;
      const click =
        e.type === 'pointerup' && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6;
      spin = click ? drag.start + Math.PI : Math.round((targetY + 0.34) / Math.PI) * Math.PI;
      drag = null;
      reset();
    }
    function leave() {
      if (!drag) reset();
    }
    function loseContext() {
      renderer?.dispose();
      renderer = undefined;
      canvas.hidden = true;
      fallback.hidden = false;
      wake();
    }
    canvas.addEventListener('webglcontextlost', loseContext);
    function resize() {
      renderer?.resize(root.clientWidth, root.clientHeight);
      wake();
    }
    const observer = new ResizeObserver(resize);
    observer.observe(root);
    const seen = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      wake();
    });
    seen.observe(root);
    root.addEventListener('pointerdown', down);
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerup', end);
    root.addEventListener('pointercancel', end);
    root.addEventListener('pointerleave', leave);
    motion.addEventListener('change', wake);
    wake();
    if (
      canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'low-power' })
    ) {
      import('./renderer')
        .then(({ createCard }) => {
          if (stopped) return;
          renderer = createCard(canvas, front, back);
          resize();
          renderer.draw(x, y, 0.27);
          fallback.hidden = true;
        })
        .catch(() => {
          fallback.hidden = false;
        });
    }
    return () => {
      canvas.removeEventListener('webglcontextlost', loseContext);
      stopped = true;
      cancelAnimationFrame(frame);
      seen.disconnect();
      observer.disconnect();
      root.removeEventListener('pointerdown', down);
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerup', end);
      root.removeEventListener('pointercancel', end);
      root.removeEventListener('pointerleave', leave);
      motion.removeEventListener('change', wake);
      renderer?.dispose();
    };
  }, []);
  return (
    <div className="cardStage">
      <div
        className="cardScene"
        ref={viewport}
        role="button"
        aria-label="Rotate DenPay card. Drag, use arrow keys or press Enter to flip."
        tabIndex={0}
        onKeyDown={(e) => {
          if (['Enter', ' ', 'ArrowLeft', 'ArrowRight', 'Home'].includes(e.key)) {
            e.preventDefault();
            if (e.key === 'Home') controls.current.reset();
            else if (e.key.startsWith('Arrow'))
              controls.current.rotate(e.key === 'ArrowRight' ? Math.PI / 6 : -Math.PI / 6);
            else controls.current.flip();
          }
        }}
      >
        <canvas aria-hidden="true" />
        <div className="cardFallback" aria-hidden="true" />
      </div>
      <div className="cardControls">
        <div role="group" aria-label="Card finish">
          {finishes.map((f, i) => (
            <button
              type="button"
              key={f.name}
              aria-pressed={i === finish}
              title={f.name}
              aria-label={f.name + ' finish'}
              onClick={() => {
                select(i);
                controls.current.color(i);
              }}
            >
              <span style={{ background: f.color }} />
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => controls.current.flip()}
          title="Click to flip"
          aria-label="Flip card"
        >
          <Rotate3D size={18} /> Drag to rotate
        </button>
        <button type="button" onClick={() => controls.current.reset()} aria-label="Reset rotation">
          <RotateCcw size={15} />
        </button>
      </div>
    </div>
  );
}
