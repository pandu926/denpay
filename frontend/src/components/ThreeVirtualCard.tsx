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

  // Matte brushed obsidian titanium gradient
  const grad = ctx.createLinearGradient(0, 0, 1024, 640);
  if (frozen) {
    grad.addColorStop(0, '#0d1c2e');
    grad.addColorStop(0.5, '#09121e');
    grad.addColorStop(1, '#050a12');
  } else {
    grad.addColorStop(0, '#222831');
    grad.addColorStop(0.45, '#12161d');
    grad.addColorStop(1, '#070a0e');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 640);

  // Fine horizontal brushed titanium grain
  ctx.fillStyle = 'rgba(255,255,255,0.018)';
  for (let y = 0; y < 640; y += 4) {
    ctx.fillRect(0, y, 1024, 1);
  }

  // Subtle corner radial glow
  const glow = ctx.createRadialGradient(840, 110, 20, 840, 110, 380);
  glow.addColorStop(0, frozen ? 'rgba(56,189,248,0.28)' : 'rgba(34,211,154,0.24)');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1024, 640);

  // Subtle hairline border
  ctx.strokeStyle = frozen ? 'rgba(56,189,248,0.45)' : 'rgba(34,211,154,0.35)';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, 1004, 620);

  // Brand mark top-left
  ctx.fillStyle = frozen ? '#38bdf8' : accent;
  ctx.beginPath();
  ctx.roundRect(64, 58, 54, 54, 12);
  ctx.fill();

  ctx.fillStyle = '#04110b';
  ctx.font = '900 32px Inter, sans-serif';
  ctx.fillText('D', 80, 97);

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 34px Inter, sans-serif';
  ctx.fillText('DenPay', 136, 97);

  // Status badge top-right
  ctx.fillStyle = frozen ? 'rgba(56,189,248,0.18)' : 'rgba(34,211,154,0.16)';
  ctx.strokeStyle = frozen ? 'rgba(56,189,248,0.65)' : 'rgba(34,211,154,0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(700, 58, 260, 48, 24);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = frozen ? '#bae6fd' : '#6ee7b7';
  ctx.font = '700 20px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText(statusLabel.toUpperCase(), 830, 89);
  ctx.textAlign = 'left';

  // Metallic EMV Chip
  const chipGrad = ctx.createLinearGradient(64, 210, 174, 290);
  chipGrad.addColorStop(0, '#e2e8f0');
  chipGrad.addColorStop(0.5, '#94a3b8');
  chipGrad.addColorStop(1, '#cbd5e1');
  ctx.fillStyle = chipGrad;
  ctx.beginPath();
  ctx.roundRect(64, 215, 108, 82, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(15,23,42,0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(64, 256);
  ctx.lineTo(172, 256);
  ctx.moveTo(118, 215);
  ctx.lineTo(118, 297);
  ctx.stroke();

  // Live Balance (right side)
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 18px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText('VIRTUAL CARD BALANCE', 956, 232);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 58px "JetBrains Mono", monospace';
  ctx.fillText(
    `$${balanceUsd.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`,
    956,
    298
  );
  ctx.textAlign = 'left';

  // Card Number
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 34px "JetBrains Mono", monospace';
  ctx.fillText(`••••   ••••   ••••   ${last4 || '4829'}`, 64, 455);

  // Bottom bar
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 20px Inter, sans-serif';
  ctx.fillText('NEVER-SELL VIRTUAL CARD · SOLANA', 64, 565);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '700 22px Inter, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('Apple Pay  ·  G Pay', 956, 565);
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
    cardMat?: THREE.MeshPhysicalMaterial;
    cardGroup?: THREE.Group;
    shieldRing?: THREE.Mesh;
    rimLight?: THREE.PointLight;
    particlesMat?: THREE.PointsMaterial;
    texture?: THREE.CanvasTexture;
  }>({});

  // Initialize Three.js WebGL scene once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = el.clientWidth || 520;
    const height = el.clientHeight || 360;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 100);
    camera.position.set(0, 0.15, 6.2);

    // Lighting
    const ambient = new THREE.AmbientLight(0xffffff, 0.9);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(4, 5, 6);
    scene.add(keyLight);

    const rimLight = new THREE.PointLight(0x22d39a, 14, 14);
    rimLight.position.set(-3.2, 2.2, 2.5);
    scene.add(rimLight);

    const fillLight = new THREE.PointLight(0x38bdf8, 5, 14);
    fillLight.position.set(3.5, -2.5, 2.2);
    scene.add(fillLight);

    // Card Group
    const cardGroup = new THREE.Group();
    scene.add(cardGroup);

    const initTex = createCardTexture(balanceUsd, last4 || '4829', frozen, statusLabel, accent);
    const cardGeo = new THREE.BoxGeometry(3.84, 2.4, 0.08);
    const sideMat = new THREE.MeshPhysicalMaterial({
      color: 0x161d26,
      metalness: 0.9,
      roughness: 0.25,
    });
    const frontMat = new THREE.MeshPhysicalMaterial({
      map: initTex,
      metalness: 0.52,
      roughness: 0.28,
      clearcoat: 0.85,
      clearcoatRoughness: 0.16,
    });
    const backMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b0f15,
      metalness: 0.8,
      roughness: 0.32,
    });

    const cardMesh = new THREE.Mesh(cardGeo, [
      sideMat,
      sideMat,
      sideMat,
      sideMat,
      frontMat,
      backMat,
    ]);
    cardGroup.add(cardMesh);

    // Subtle Orbital Energy Halo (transforms into Arctic-Ice Crash Shield ring when frozen!)
    const ringGeo = new THREE.TorusGeometry(2.45, 0.018, 16, 100);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x22d39a,
      transparent: true,
      opacity: 0.38,
    });
    const shieldRing = new THREE.Mesh(ringGeo, ringMat);
    shieldRing.rotation.x = Math.PI * 0.38;
    shieldRing.rotation.y = -0.25;
    scene.add(shieldRing);

    // Floating Liquidity Particles
    const pCount = 180;
    const pPos = new Float32Array(pCount * 3);
    for (let i = 0; i < pCount; i++) {
      const r = 2.6 + Math.random() * 3.2;
      const theta = Math.random() * Math.PI * 2;
      const y = (Math.random() - 0.5) * 3.6;
      pPos[i * 3] = Math.cos(theta) * r;
      pPos[i * 3 + 1] = y;
      pPos[i * 3 + 2] = Math.sin(theta) * r - 1.5;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
    const particlesMat = new THREE.PointsMaterial({
      color: 0x22d39a,
      size: 0.045,
      transparent: true,
      opacity: 0.65,
    });
    const particles = new THREE.Points(pGeo, particlesMat);
    scene.add(particles);

    sceneRefs.current = {
      cardMat: frontMat,
      cardGroup,
      shieldRing,
      rimLight,
      particlesMat,
      texture: initTex,
    };

    // GSAP entrance pop
    cardGroup.scale.set(0.84, 0.84, 0.84);
    gsap.to(cardGroup.scale, { x: 1, y: 1, z: 1, duration: 1.0, ease: 'power3.out' });

    // Cursor parallax tracking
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
      const w = el.clientWidth || 520;
      const h = el.clientHeight || 360;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(el);

    let rafId = 0;
    const clock = new THREE.Clock();
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const t = clock.getElapsedTime();

      const targetRotY = mouse.x * 0.32 + Math.sin(t * 0.7) * 0.1;
      const targetRotX = -mouse.y * 0.22 + Math.cos(t * 0.55) * 0.05;
      cardGroup.rotation.y += (targetRotY - cardGroup.rotation.y) * 0.06;
      cardGroup.rotation.x += (targetRotX - cardGroup.rotation.x) * 0.06;
      cardGroup.position.y = Math.sin(t * 1.15) * 0.09;

      shieldRing.rotation.z = t * 0.28;
      particles.rotation.y = t * 0.07;

      rimLight.position.x = Math.cos(t * 0.8) * 3.4;
      rimLight.position.y = Math.sin(t * 0.6) * 2.2;

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      el.removeEventListener('mousemove', onMove);
      el.removeEventListener('mouseleave', onLeave);
      sceneRefs.current.texture?.dispose();
      cardGeo.dispose();
      sideMat.dispose();
      frontMat.dispose();
      backMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      pGeo.dispose();
      particlesMat.dispose();
      renderer.dispose();
    };
  }, []);

  // Dynamically update 3D texture & Arctic-Ice Crash Shield lighting whenever live state changes!
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs.cardMat) return;
    const newTex = createCardTexture(balanceUsd, last4 || '4829', frozen, statusLabel, accent);
    refs.texture?.dispose();
    refs.texture = newTex;
    refs.cardMat.map = newTex;
    refs.cardMat.needsUpdate = true;

    const targetHex = frozen ? 0x38bdf8 : 0x22d39a;
    if (refs.rimLight) refs.rimLight.color.setHex(targetHex);
    if (refs.particlesMat) refs.particlesMat.color.setHex(targetHex);
    if (refs.shieldRing) {
      const mat = refs.shieldRing.material as THREE.MeshBasicMaterial;
      mat.color.setHex(targetHex);
      gsap.to(mat, { opacity: frozen ? 0.85 : 0.36, duration: 0.6 });
      gsap.to(refs.shieldRing.scale, {
        x: frozen ? 1.08 : 1,
        y: frozen ? 1.08 : 1,
        duration: 0.6,
        ease: 'back.out(1.7)',
      });
    }
  }, [balanceUsd, last4, frozen, statusLabel, accent]);

  // Kinetic GSAP 3D spin pulse whenever a live action executes!
  useEffect(() => {
    if (pulseCounter === 0 || !sceneRefs.current.cardGroup) return;
    gsap.fromTo(
      sceneRefs.current.cardGroup.scale,
      { x: 1.07, y: 1.07, z: 1.07 },
      { x: 1, y: 1, z: 1, duration: 0.75, ease: 'elastic.out(1, 0.5)' }
    );
  }, [pulseCounter]);

  if (webglFailed) {
    return (
      <div className="titanium-card flex h-[320px] w-full flex-col justify-between rounded-3xl border border-emerald-500/30 p-7">
        <div className="flex items-center justify-between">
          <span className="text-lg font-extrabold text-white">DenPay Virtual</span>
          <span className="rounded-full bg-emerald-500/20 px-3 py-1 font-mono text-xs text-emerald-300">
            {statusLabel}
          </span>
        </div>
        <div className="font-mono text-4xl font-bold text-white">${balanceUsd.toFixed(2)}</div>
        <div className="font-mono text-sm text-slate-300">•••• •••• •••• {last4 || '4829'}</div>
      </div>
    );
  }

  return (
    <div className="relative h-[330px] w-full sm:h-[370px]">
      <div
        ref={containerRef}
        className="h-full w-full cursor-grab active:cursor-grabbing"
        aria-label="Interactive 3D DenPay Virtual Card"
      />
      <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border border-white/10 bg-black/50 px-3 py-1 font-mono text-[10px] text-slate-400 backdrop-blur-md">
        Interactive 3D Titanium Card · Move cursor to inspect · Powered by Three.js
      </div>
    </div>
  );
};
