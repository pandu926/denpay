import {
  CanvasTexture,
  Mesh,
  PerspectiveCamera,
  Scene,
  ShaderMaterial,
  WebGLRenderer,
} from 'three';
import { Shape, ExtrudeGeometry } from 'three';

export function createCard(
  canvas: HTMLCanvasElement,
  front: HTMLCanvasElement,
  back: HTMLCanvasElement,
) {
  const renderer = new WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'low-power',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const camera = new PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.z = 10;
  const scene = new Scene();
  const textures = [front, back].map((source) => {
    const t = new CanvasTexture(source);
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return t;
  });
  // Use a rounded outline with a smaller, separately curved edge bevel.
  const contour = new Shape();
  const w = 2.485,
    h = 1.5475,
    r = 0.185;
  contour.moveTo(-w + r, -h);
  contour.lineTo(w - r, -h);
  contour.absarc(w - r, -h + r, r, -Math.PI / 2, 0, false);
  contour.lineTo(w, h - r);
  contour.absarc(w - r, h - r, r, 0, Math.PI / 2, false);
  contour.lineTo(-w + r, h);
  contour.absarc(-w + r, h - r, r, Math.PI / 2, Math.PI, false);
  contour.lineTo(-w, -h + r);
  contour.absarc(-w + r, -h + r, r, Math.PI, 1.5 * Math.PI, false);
  const geometry = new ExtrudeGeometry(contour, {
    depth: 0.035,
    bevelThickness: 0.015,
    bevelSize: 0.015,
    bevelSegments: 5,
    curveSegments: 12,
  });
  geometry.center();
  const material = new ShaderMaterial({
    uniforms: { face: { value: textures[0] }, reverse: { value: textures[1] } },
    vertexShader: `varying vec3 p;varying vec3 n;varying vec3 eye;
    void main(){p=position;n=normalMatrix*normal;vec4 v=modelViewMatrix*vec4(position,1.);eye=-v.xyz;gl_Position=projectionMatrix*v;}`,
    fragmentShader: `uniform sampler2D face;uniform sampler2D reverse;varying vec3 p;varying vec3 n;varying vec3 eye;
    void main(){
      vec2 uv=p.xy/vec2(5.,3.125)+.5;
      vec3 albedo=p.z>0.?texture2D(face,uv).rgb:texture2D(reverse,vec2(1.-uv.x,uv.y)).rgb;
      vec3 N=normalize(n),V=normalize(eye),R=reflect(-V,N);
      float rim=1.-abs(dot(N,V));
      float band=dot(R,normalize(vec3(.94,.44,0.)));
      float gleam=pow(max(0.,1.-abs(band+.48)),10.)*.24+pow(max(0.,1.-abs(band-.35)),22.)*.13;
      float edge=1.-smoothstep(.021,.032,abs(p.z));
      vec3 col=albedo*(.94+.08*N.y+.09*N.z)+gleam*(.3+albedo*.7);
      col=mix(col,albedo*.52+vec3(.16,.18,.15),edge);
      col+=rim*rim*.22+pow(max(0.,dot(R,normalize(vec3(-.2,.88,.4)))),12.)*.65;
      gl_FragColor=vec4(col,1.);
    }`,
  });
  const mesh = new Mesh(geometry, material);
  scene.add(mesh);
  return {
    resize(w: number, h: number) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
    draw(x: number, y: number, z: number) {
      mesh.rotation.set(x, y, z, 'ZXY');
      renderer.render(scene, camera);
    },
    change(a: HTMLCanvasElement, b: HTMLCanvasElement) {
      textures.forEach((t, i) => {
        t.image = i ? b : a;
        t.needsUpdate = true;
      });
    },
    dispose() {
      textures.forEach((t) => t.dispose());
      geometry.dispose();
      material.dispose();
      renderer.dispose();
    },
  };
}
