import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import gsap from 'gsap';

interface ThreeVirtualCardProps {
  balanceUsd: number;
  last4?: string | null;
  frozen: boolean;
  statusLabel: string;
  pulseCounter: number;
  accent?: string;
}

function createRoundedCardShape(width: number, height: number, radius: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = -width / 2;
  const y = -height / 2;
  s.moveTo(x + radius, y);
  s.lineTo(x + width - radius, y);
  s.quadraticCurveTo(x + width, y, x + width, y + radius);
  s.lineTo(x + width, y + height - radius);
  s.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  s.lineTo(x + radius, y + height);
  s.quadraticCurveTo(x, y + height, x, y + height - radius);
  s.lineTo(x, y + radius);
  s.quadraticCurveTo(x, y, x + radius, y);
  return s;
}

function normalizeShapeUVs(geo: THREE.BufferGeometry, width: number, height: number) {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    uv.setXY(i, (px + width / 2) / width, (py + height / 2) / height);
  }
  uv.needsUpdate = true;
}

function createCardTexture(
  balanceUsd: number,
  last4: string,
  frozen: boolean,
  statusLabel: string,
  accent: string
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 640;
  const ctx = canvas.getContext('2d')!;

  // Pure brushed matte obsidian titanium (Apple Card / Mercury dark grade)
  const grad = ctx.createLinearGradient(0, 0, 1024, 640);
  if (frozen) {
    grad.addColorStop(0, '#0f1c2b');
    grad.addColorStop(0.5, '#09111b');
    grad.addColorStop(1, '#05090f');
  } else {
    grad.addColorStop(0, '#26282e');
    grad.addColorStop(0.45, '#131519');
    grad.addColorStop(1, '#07080a');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 640);

  // Micro-brushed titanium horizontal sheen
  ctx.fillStyle = 'rgba(255,255,255,0.015)';
  for (let y = 0; y < 640; y += 3) {
    ctx.fillRect(0, y, 1024, 1);
  }

  // Subtle top-right ambient specular reflection
  const spec = ctx.createRadialGradient(840, 90, 20, 840, 90, 420);
  spec.addColorStop(0, frozen ? 'rgba(56,189,248,0.22)' : 'rgba(255,255,255,0.09)');
  spec.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = spec;
  ctx.fillRect(0, 0, 1024, 640);

  // Minimalist brand mark top-left
  ctx.fillStyle = frozen ? '#38bdf8' : accent;
  ctx.beginPath();
  ctx.roundRect(68, 62, 46, 46, 11);
  ctx.fill();

  ctx.fillStyle = '#050507';
  ctx.font = '800 28px Inter, sans-serif';
  ctx.fillText('D', 82, 95);

  ctx.fillStyle = '#f5f5f7';
  ctx.font = '600 30px Inter, sans-serif';
  ctx.fillText('DenPay', 130, 96);

  // Minimal status indicator top-right
  ctx.fillStyle = frozen ? 'rgba(56,189,248,0.16)' : 'rgba(255,255,255,0.06)';
  ctx.strokeStyle = frozen ? 'rgba(56,189,248,0.5)' : 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(720, 62, 236, 44, 22);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = frozen ? '#bae6fd' : '#e2e8f0';
  ctx.font = '600 17px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText(statusLabel.toUpperCase(), 838, 90);
  ctx.textAlign = 'left';

  // Precision metallic EMV chip
  const chipGrad = ctx.createLinearGradient(68, 224, 170, 300);
  chipGrad.addColorStop(0, '#d8dde6');
  chipGrad.addColorStop(0.5, '#8f96a3');
  chipGrad.addColorStop(1, '#c7cdd8');
  ctx.fillStyle = chipGrad;
  ctx.beginPath();
  ctx.roundRect(68, 224, 102, 76, 13);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(68, 262);
  ctx.lineTo(170, 262);
  ctx.moveTo(119, 224);
  ctx.lineTo(119, 300);
  ctx.stroke();

  // Live Balance
  ctx.fillStyle = '#8e929b';
  ctx.font = '500 16px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText('VIRTUAL CARD', 956, 238);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 58px "JetBrains Mono", monospace';
  ctx.fillText(
    `$${balanceUsd.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`,
    956,
    302
  );
  ctx.textAlign = 'left';

  // Card digits
  ctx.fillStyle = '#d4d8e0';
  ctx.font = '500 32px "JetBrains Mono", monospace';
  ctx.fillText(`••••   ••••   ••••   ${last4 || '4829'}`, 68, 466);

  // Clean bottom bar
  ctx.fillStyle = '#737882';
  ctx.font = '500 18px Inter, sans-serif';
  ctx.fillText('Solana Never-Sell Card', 68, 566);

  ctx.fillStyle = '#c4c9d2';
  ctx.font = '600 20px Inter, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('Apple Pay  ·  G Pay', 956, 566);
  ctx.textAlign = 'left';

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

export const ThreeVirtualCard: React.FC<ThreeVirtualCardProps> = ({
  balanceUsd,
  last4,
  frozen,
  statusLabel,
  pulseCounter,
  accent = '#22d39a',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);

  const sceneRefs = useRef<{
    frontMat?: THREE.MeshPhysicalMaterial;
    edgeMat?: THREE.MeshPhysicalMaterial;
    cardGroup?: THREE.Group;
    rimLight?: THREE.PointLight;
    texture?: THREE.CanvasTexture;
  }>({});

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = Math.max(260, el.clientWidth);
    const height = Math.max(180, el.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.22;
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 100);
    camera.position.set(0, 0.05, 6.2);

    // Refined studio three-point lighting
    const ambient = new THREE.AmbientLight(0xffffff, 0.85);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.1);
    keyLight.position.set(3.5, 4.5, 6.5);
    scene.add(keyLight);

    const rimLight = new THREE.PointLight(0x22d39a, 10, 14);
    rimLight.position.set(-3.4, 2.0, 2.6);
    scene.add(rimLight);

    const counterLight = new THREE.PointLight(0xffffff, 4, 14);
    counterLight.position.set(3.2, -2.2, 2.5);
    scene.add(counterLight);

    const cardGroup = new THREE.Group();
    scene.add(cardGroup);

    // True ISO-7810 rounded physical card body with chamfered metallic bevel
    const cardW = 3.84;
    const cardH = 2.4;
    const shape = createRoundedCardShape(cardW, cardH, 0.22);

    const bodyGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.045,
      bevelEnabled: true,
      bevelThickness: 0.016,
      bevelSize: 0.016,
      bevelSegments: 5,
      curveSegments: 24,
    });
    bodyGeo.center();

    const edgeMat = new THREE.MeshPhysicalMaterial({
      color: 0x262b33,
      metalness: 0.92,
      roughness: 0.22,
      clearcoat: 0.8,
    });
    const bodyMesh = new THREE.Mesh(bodyGeo, edgeMat);
    cardGroup.add(bodyMesh);

    // Front rounded face plate with crisp UV-mapped brushed titanium CanvasTexture
    const faceGeo = new THREE.ShapeGeometry(shape, 24);
    normalizeShapeUVs(faceGeo, cardW, cardH);

    const initTex = createCardTexture(balanceUsd, last4 || '4829', frozen, statusLabel, accent);
    const frontMat = new THREE.MeshPhysicalMaterial({
      map: initTex,
      metalness: 0.42,
      roughness: 0.3,
      clearcoat: 0.85,
      clearcoatRoughness: 0.16,
    });
    const faceMesh = new THREE.Mesh(faceGeo, frontMat);
    faceMesh.position.z = 0.039;
    cardGroup.add(faceMesh);

    sceneRefs.current = {
      frontMat,
      edgeMat,
      cardGroup,
      rimLight,
      texture: initTex,
    };

    cardGroup.scale.set(0.9, 0.9, 0.9);
    gsap.to(cardGroup.scale, { x: 1, y: 1, z: 1, duration: 0.9, ease: 'power3.out' });

    const mouse = { x: 0, y: 0 };
    const onMove = (e: MouseEvent) => {
      const rect = el.getBoundingClientRect();
      mouse.x = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      mouse.y = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    };
    const onLeave = () => {
      mouse.x = 0;
      mouse.y = 0;
    };
    el.addEventListener('mousemove', onMove);
    el.addEventListener('mouseleave', onLeave);

    const onResize = () => {
      if (!el) return;
      const w = Math.max(260, el.clientWidth);
      const h = Math.max(180, el.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(el);

    let rafId = 0;
    const clock = new THREE.Clock();
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const t = clock.getElapsedTime();
      const targetY = mouse.x * 0.28 + Math.sin(t * 0.65) * 0.08;
      const targetX = -mouse.y * 0.18 + Math.cos(t * 0.5) * 0.04;
      cardGroup.rotation.y += (targetY - cardGroup.rotation.y) * 0.06;
      cardGroup.rotation.x += (targetX - cardGroup.rotation.x) * 0.06;
      cardGroup.position.y = Math.sin(t * 1.1) * 0.06;
      rimLight.position.x = Math.cos(t * 0.6) * 3.4;
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      el.removeEventListener('mousemove', onMove);
      el.removeEventListener('mouseleave', onLeave);
      sceneRefs.current.texture?.dispose();
      bodyGeo.dispose();
      faceGeo.dispose();
      edgeMat.dispose();
      frontMat.dispose();
      renderer.dispose();
    };
  }, []);

  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs.frontMat) return;
    const newTex = createCardTexture(balanceUsd, last4 || '4829', frozen, statusLabel, accent);
    refs.texture?.dispose();
    refs.texture = newTex;
    refs.frontMat.map = newTex;
    refs.frontMat.needsUpdate = true;

    const targetHex = frozen ? 0x38bdf8 : 0x22d39a;
    if (refs.rimLight) refs.rimLight.color.setHex(targetHex);
    if (refs.edgeMat) refs.edgeMat.color.setHex(frozen ? 0x1e3a5f : 0x262b33);
  }, [balanceUsd, last4, frozen, statusLabel, accent]);

  useEffect(() => {
    if (pulseCounter === 0 || !sceneRefs.current.cardGroup) return;
    gsap.fromTo(
      sceneRefs.current.cardGroup.scale,
      { x: 1.05, y: 1.05, z: 1.05 },
      { x: 1, y: 1, z: 1, duration: 0.7, ease: 'elastic.out(1, 0.55)' }
    );
  }, [pulseCounter]);

  if (webglFailed) {
    return (
      <div className="titanium-card flex aspect-[16/10] w-full max-w-[460px] flex-col justify-between rounded-2xl border border-white/10 p-6">
        <div className="flex items-center justify-between">
          <span className="text-base font-bold text-white">DenPay</span>
          <span className="rounded-full border border-white/15 px-2.5 py-0.5 font-mono text-[10px] text-slate-300">
            {statusLabel}
          </span>
        </div>
        <div className="font-mono text-3xl font-bold text-white">${balanceUsd.toFixed(2)}</div>
        <div className="font-mono text-xs text-slate-400">•••• •••• •••• {last4 || '4829'}</div>
      </div>
    );
  }

  return (
    <div className="relative mx-auto aspect-[16/10] w-full max-w-[520px] min-w-0 overflow-hidden">
      <div
        ref={containerRef}
        className="h-full w-full cursor-grab active:cursor-grabbing"
        aria-label="DenPay Titanium Virtual Card"
      />
    </div>
  );
};
