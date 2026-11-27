import * as THREE from "three";
import { RoomEnvironment } from "./vendor/three/RoomEnvironment.js";

const W = 1080, H = 1920;
const PW = 71.5, PH = 146.7, DEPTH = 6.4, BEVEL = 1.0, RADIUS = 11.5, BORDER = 2.3;
const SW = PW - BORDER * 2, SH = PH - BORDER * 2, SR = RADIUS - BORDER;
const FOV = 30, DIST = 405;
const VIEW_H = 2 * DIST * Math.tan((FOV / 2) * Math.PI / 180);

const canvas = document.getElementById("gl");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const camera = new THREE.PerspectiveCamera(FOV, W / H, 10, 3000);
camera.position.set(0, 0, DIST);

const key = new THREE.DirectionalLight(0xffffff, 1.4);
key.position.set(-120, 220, 300);
scene.add(key);
const rim = new THREE.DirectionalLight(0x4f8cff, 3.2);
rim.position.set(260, 80, -200);
scene.add(rim);
const rim2 = new THREE.DirectionalLight(0x7fb0ff, 2.2);
rim2.position.set(-260, -120, -160);
scene.add(rim2);

function roundedRect(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

function planarUV(geo, w, h) {
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + w / 2) / w, (pos.getY(i) + h / 2) / h);
  uv.needsUpdate = true;
  return geo;
}

const phone = new THREE.Group();
scene.add(phone);

const bodyGeo = new THREE.ExtrudeGeometry(roundedRect(PW - BEVEL * 2, PH - BEVEL * 2, RADIUS - BEVEL), { depth: DEPTH, bevelEnabled: true, bevelThickness: BEVEL, bevelSize: BEVEL, bevelSegments: 8, curveSegments: 48 });
bodyGeo.translate(0, 0, -DEPTH / 2);
const titanium = new THREE.MeshPhysicalMaterial({ color: 0x3a4660, metalness: 0.92, roughness: 0.26, clearcoat: 0.6, clearcoatRoughness: 0.15 });
phone.add(new THREE.Mesh(bodyGeo, titanium));

const front = DEPTH / 2 + BEVEL;
const glass = new THREE.Mesh(new THREE.ShapeGeometry(roundedRect(PW - 0.6, PH - 0.6, RADIUS - 0.3), 48), new THREE.MeshPhysicalMaterial({ color: 0x020203, metalness: 0, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02 }));
glass.position.z = front + 0.02;
phone.add(glass);

const screenCanvas = document.createElement("canvas");
screenCanvas.width = 900;
screenCanvas.height = Math.round(900 * (SH / SW));
const sctx = screenCanvas.getContext("2d");
const screenTex = new THREE.CanvasTexture(screenCanvas);
screenTex.colorSpace = THREE.SRGBColorSpace;
screenTex.anisotropy = 8;
const screen = new THREE.Mesh(planarUV(new THREE.ShapeGeometry(roundedRect(SW, SH, SR), 48), SW, SH), new THREE.MeshBasicMaterial({ map: screenTex, toneMapped: false }));
screen.position.z = front + 0.05;
phone.add(screen);

const sheen = new THREE.Mesh(new THREE.ShapeGeometry(roundedRect(SW, SH, SR), 48), new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 1, roughness: 0.03, transparent: true, opacity: 0.1, depthWrite: false }));
sheen.position.z = front + 0.08;
phone.add(sheen);

const island = new THREE.Mesh(new THREE.ShapeGeometry(roundedRect(19, 5.6, 2.8), 24), new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.2, clearcoat: 1 }));
island.position.set(0, SH / 2 - 5.2, front + 0.1);
phone.add(island);

const buttonMat = new THREE.MeshPhysicalMaterial({ color: 0x4a5878, metalness: 0.95, roughness: 0.22 });
const button = (h, y, side) => {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.9, h, 6, 16), buttonMat);
  m.position.set(side * (PW / 2 + 0.25), y, 0);
  phone.add(m);
};
button(9, 38, -1);
button(16, 22, -1);
button(16, 4, -1);
button(22, 26, 1);

const lensMat = new THREE.MeshPhysicalMaterial({ color: 0x0a0d14, metalness: 0.3, roughness: 0.08, clearcoat: 1 });
const ringMat = new THREE.MeshPhysicalMaterial({ color: 0x5a6886, metalness: 1, roughness: 0.2 });
const bump = new THREE.Mesh(new THREE.ExtrudeGeometry(roundedRect(34, 34, 8), { depth: 1.4, bevelEnabled: true, bevelThickness: 0.6, bevelSize: 0.6, bevelSegments: 4 }), titanium);
bump.position.set(-PW / 2 + 22, PH / 2 - 22, -front - 1.8);
phone.add(bump);
[[-7, 7], [-7, -7], [7, 0]].forEach(([x, y]) => {
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 6.2, 2.2, 48), ringMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(bump.position.x + x, bump.position.y + y, -front - 2.6);
  phone.add(ring);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(4.6, 48), lensMat);
  lens.rotation.y = Math.PI;
  lens.position.set(ring.position.x, ring.position.y, -front - 3.75);
  phone.add(lens);
});

const images = {};
const loaded = [...document.querySelectorAll("#shots img")].map((img) => {
  images[img.id] = img;
  return img.complete ? Promise.resolve() : new Promise((r) => { img.onload = r; img.onerror = r; });
});

function drawScreen(layers) {
  sctx.globalAlpha = 1;
  sctx.filter = "none";
  sctx.fillStyle = "#ffffff";
  sctx.fillRect(0, 0, screenCanvas.width, screenCanvas.height);
  for (const l of layers) {
    const img = images[l.id];
    if (!img || l.opacity <= 0.001 || !img.naturalWidth) continue;
    const scale = screenCanvas.width / img.naturalWidth;
    const w = screenCanvas.width * l.scale, h = img.naturalHeight * scale * l.scale;
    sctx.globalAlpha = l.opacity;
    sctx.filter = l.blur > 0.05 ? `blur(${l.blur * 2.2}px)` : "none";
    sctx.drawImage(img, (screenCanvas.width - w) / 2, (screenCanvas.height * (1 - l.scale)) / 2, w, h);
  }
  screenTex.needsUpdate = true;
}

window.renderPhone = ({ opacity, rx, ry, rz, scale, ty, layers }) => {
  canvas.style.opacity = opacity;
  if (opacity <= 0.001) return;
  phone.rotation.set((rx * Math.PI) / 180, (ry * Math.PI) / 180, (rz * Math.PI) / 180);
  phone.scale.setScalar(scale);
  phone.position.y = -10 - (ty * VIEW_H) / H;
  drawScreen(layers);
  renderer.render(scene, camera);
};

Promise.all(loaded).then(() => {
  window.PHONE_READY = true;
  window.seek?.(window.__lastT ?? 0);
});
