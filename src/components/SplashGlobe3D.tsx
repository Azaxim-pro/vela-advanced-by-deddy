import React, { useEffect, useRef } from 'react';
import { MAP_GRID_W, MAP_GRID_H, MAP_LAND_B64, FINANCIAL_CENTERS, SPLASH_ARCS } from './splashWorldDots';

const LAND_DECODED = (() => {
  try {
    const bin = atob(MAP_LAND_B64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  } catch { return new Uint8Array(); }
})();

function isLand(gx: number, gy: number): boolean {
  const idx = gy * Math.ceil(MAP_GRID_W / 8) + Math.floor(gx / 8);
  const byte = LAND_DECODED[idx];
  return byte !== undefined && (byte & (1 << gx % 8)) !== 0;
}

interface GeoPoint { lon: number; lat: number; }

/** Titik daratan - lampu kota (dihitung sekali, lazy, langkah 3 grid). */
let LAND_POINTS: GeoPoint[] | null = null;
function landPoints(): GeoPoint[] {
  if (LAND_POINTS) return LAND_POINTS;
  const pts: GeoPoint[] = [];
  for (let gy = 0; gy < MAP_GRID_H; gy += 3) {
    for (let gx = 0; gx < MAP_GRID_W; gx += 3) {
      if (!isLand(gx, gy)) continue;
      pts.push({
        lon: -180 + (gx * 360) / (MAP_GRID_W - 1),
        lat: 80 - (gy * 140) / (MAP_GRID_H - 1),
      });
    }
  }
  LAND_POINTS = pts;
  return pts;
}

const DEG = Math.PI / 180;
const TILT_DEFAULT = -0.38; // kemiringan aksial awal (kutub utara sedikit menghadap)
const TILT_MIN = -1.15;
const TILT_MAX = 0.55;

interface Vec3 { x: number; y: number; z: number; }

/** lat/lon -> ruang 3D setelah rotasi bumi (spin) + kemiringan aksial. */
function toSphere(lon: number, lat: number, spin: number, tilt: number): Vec3 {
  const l = (lon + spin) * DEG;
  const p = lat * DEG;
  const x = Math.cos(p) * Math.sin(l);
  const y = Math.sin(p);
  const z = Math.cos(p) * Math.cos(l);
  const ty = y * Math.cos(tilt) - z * Math.sin(tilt);
  const tz = y * Math.sin(tilt) + z * Math.cos(tilt);
  return { x, y: ty, z: tz };
}

interface SatSpec { radius: number; incl: number; speed: number; phase: number; }
const SATELLITES: ReadonlyArray<SatSpec> = [
  { radius: 1.42, incl: 0.62, speed: 0.14, phase: 0.0 },
  { radius: 1.64, incl: 1.92, speed: -0.09, phase: 2.2 },
];

function satPoint(spec: SatSpec, angle: number, spin: number, tilt: number): Vec3 {
  // orbit lingkaran miring pada bidang inklinasi, ikut berputar bersama bumi
  const a = angle * DEG + spin * DEG;
  const ox = Math.cos(a);
  const oy = Math.sin(a) * Math.cos(spec.incl);
  const oz = Math.sin(a) * Math.sin(spec.incl);
  const ty = oy * Math.cos(tilt) - oz * Math.sin(tilt);
  const tz = oy * Math.sin(tilt) + oz * Math.cos(tilt);
  return { x: ox, y: ty, z: tz };
}

export const SplashGlobe3D: React.FC<{ compact: boolean }> = ({ compact }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const staticRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef(0);
  const geoRef = useRef({ cx: 0, cy: 0, r: 0 });
  // Interaksi drag: offset spin pengguna (derajat), kecepatan inersia,
  // kemiringan aksial, dan status pointer.
  const userSpinRef = useRef(0);
  const spinVelRef = useRef(0);
  const tiltRef = useRef(TILT_DEFAULT);
  const dragRef = useRef({ active: false, id: -1, lastX: 0, lastY: 0 });
  // Referensi waktu untuk rotasi otomatis (berhenti saat drag, lanjut setelahnya).
  const autoTimeRef = useRef(0);
  const lastFrameRef = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const landPts = landPoints();

    const buildStatic = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);

      // ukuran globe: proporsional viewport, tombol masuk tetap lega di bawah
      const r = Math.max(110, Math.min(Math.min(w, h) * (compact ? 0.30 : 0.34), 330));
      const cx = w / 2;
      const cy = compact ? h * 0.4 : h * 0.44;
      geoRef.current = { cx, cy, r };

      const stat = staticRef.current ?? document.createElement('canvas');
      stat.width = canvas.width;
      stat.height = canvas.height;
      staticRef.current = stat;
      const s = stat.getContext('2d');
      if (!s) return;
      s.setTransform(dpr, 0, 0, dpr, 0, 0);
      s.clearRect(0, 0, w, h);

      // langit antariksa: Matte Warm Obsidian gradient
      const sky = s.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#09090B');
      sky.addColorStop(0.5, '#13110E');
      sky.addColorStop(1, '#08080A');
      s.fillStyle = sky;
      s.fillRect(0, 0, w, h);

      // subtle warm champagne nebula wash behind the globe
      const neb = s.createRadialGradient(cx, cy, r * 0.4, cx, cy, Math.max(w, h) * 0.62);
      neb.addColorStop(0, 'rgba(217,155,56,0.065)');
      neb.addColorStop(0.55, 'rgba(168,120,48,0.025)');
      neb.addColorStop(1, 'rgba(9,9,11,0)');
      s.fillStyle = neb;
      s.fillRect(0, 0, w, h);

      // bintang deterministik (warm ivory stars, hemat GPU)
      let seed = 1337;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      const starCount = Math.round((w * h) / 6500);
      for (let i = 0; i < starCount; i++) {
        const sx = rnd() * w;
        const sy = rnd() * h;
        const rr = rnd() * 1.1 + 0.2;
        s.fillStyle = `rgba(242,240,235,${0.09 + rnd() * 0.36})`;
        s.beginPath();
        s.arc(sx, sy, rr, 0, Math.PI * 2);
        s.fill();
      }
    };

    const drawFrame = (time: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (staticRef.current) ctx.drawImage(staticRef.current, 0, 0, w, h);

      const { cx, cy, r } = geoRef.current;
      const now = time;
      const dt = lastFrameRef.current ? Math.min(64, now - lastFrameRef.current) : 16;
      lastFrameRef.current = now;

      // rotasi otomatis berjalan terus; drag/inersia hanya MENAMBAH offset.
      if (!dragRef.current.active) {
        autoTimeRef.current += dt;
        // inersia: kecepatan peluruhan eksponensial (~0.95 per 16ms)
        if (Math.abs(spinVelRef.current) > 0.01) {
          userSpinRef.current += spinVelRef.current * (dt / 16.7);
          spinVelRef.current *= Math.pow(0.95, dt / 16.7);
        } else {
          spinVelRef.current = 0;
        }
      }
      const spin = (autoTimeRef.current / 1000) * (360 / 55) + userSpinRef.current; // satu rotasi ±55 detik
      const tilt = tiltRef.current;

      // ---- halo atmosfer champagne amber (di belakang bola) ----
      const halo = ctx.createRadialGradient(cx, cy, r * 0.90, cx, cy, r * 1.32);
      halo.addColorStop(0, 'rgba(217,155,56,0)');
      halo.addColorStop(0.55, 'rgba(217,155,56,0.18)');
      halo.addColorStop(1, 'rgba(217,155,56,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.32, 0, Math.PI * 2);
      ctx.fill();

      // ---- bola bumi sisi malam (warm obsidian) ----
      const body = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r);
      body.addColorStop(0, '#231E18');
      body.addColorStop(0.55, '#131210');
      body.addColorStop(1, '#09090B');
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();

      // tepi atmosfer champagne amber
      ctx.strokeStyle = 'rgba(234,179,84,0.38)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();

      // ---- cincin orbit satelit (belakang: samar; depan: jelas) ----
      for (const spec of SATELLITES) {
        for (let i = 0; i < 72; i++) {
          const a = (i / 72) * 360;
          const v = satPoint(spec, a, 0, tilt);
          const px = cx + v.x * r * spec.radius;
          const py = cy - v.y * r * spec.radius;
          const insideGlobe = v.z <= 0 && (v.x * v.x + v.y * v.y) < 1;
          if (insideGlobe) continue;
          const front = v.z > 0;
          ctx.fillStyle = front ? 'rgba(245,201,112,0.46)' : 'rgba(217,155,56,0.14)';
          ctx.fillRect(px - 0.75, py - 0.75, 1.5, 1.5);
        }
      }

      // ---- lampu kota emas di daratan (hanya hemisfer depan) ----
      for (let i = 0; i < landPts.length; i++) {
        const p = landPts[i];
        const v = toSphere(p.lon, p.lat, spin, tilt);
        if (v.z <= 0.02) continue;
        const px = cx + v.x * r;
        const py = cy - v.y * r;
        const depth = Math.pow(v.z, 0.65); // gelap di tepi (limb darkening)
        ctx.fillStyle = `rgba(234,179,84,${0.16 + depth * 0.56})`;
        ctx.beginPath();
        ctx.arc(px, py, 0.9 + depth * 0.9, 0, Math.PI * 2);
        ctx.fill();
      }

      // ---- pusat keuangan: titik champagne berdenyut di sisi depan ----
      FINANCIAL_CENTERS.forEach((c, i) => {
        const v = toSphere(c.lon, c.lat, spin, tilt);
        if (v.z <= 0.05) return;
        const px = cx + v.x * r;
        const py = cy - v.y * r;
        const pulse = 0.55 + 0.45 * Math.sin(time / 900 + i * 1.3);
        ctx.fillStyle = `rgba(245,201,112,${0.65 + pulse * 0.3})`;
        ctx.beginPath();
        ctx.arc(px, py, c.tier === 1 ? 3 : 2.1, 0, Math.PI * 2);
        ctx.fill();
        if (c.tier === 1) {
          ctx.strokeStyle = `rgba(245,201,112,${0.32 * pulse})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(px, py, 6.5 + pulse * 4, 0, Math.PI * 2);
          ctx.stroke();
        }
      });

      // ---- kabel antar pusat keuangan (busur di permukaan, sisi depan) ----
      for (const [ai, bi] of SPLASH_ARCS) {
        const A = FINANCIAL_CENTERS[ai];
        const B = FINANCIAL_CENTERS[bi];
        // interpolasi great-circle sederhana + ketinggian kabel
        const segs = 28;
        let prev: Vec3 | null = null;
        for (let s = 0; s <= segs; s++) {
          const t = s / segs;
          const lon = A.lon + (B.lon - A.lon) * t;
          const lat = A.lat + (B.lat - A.lat) * t;
          const lift = 1.045 + 0.02 * Math.sin(t * Math.PI);
          const v = toSphere(lon, lat, spin, tilt);
          const vx = v.x * lift;
          const vy = v.y * lift;
          const vz = v.z * lift;
          const vis = vz > 0.03 && !(prev && prev.z <= 0.03);
          if (prev && vis && vz > 0.03 && prev.z > 0.03) {
            ctx.strokeStyle = 'rgba(234,179,84,0.34)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(cx + prev.x * r, cy - prev.y * r);
            ctx.lineTo(cx + vx * r, cy - vy * r);
            ctx.stroke();
          }
          prev = { x: vx, y: vy, z: vz };
        }
        // dua pulsa data ivory hangat berlawanan arah per kabel
        for (const dir of [0, 1]) {
          const t = ((time / 3600) + dir * 0.5 + (ai * 0.13 + bi * 0.07)) % 1;
          const lon = A.lon + (B.lon - A.lon) * t;
          const lat = A.lat + (B.lat - A.lat) * t;
          const lift = 1.045 + 0.02 * Math.sin(t * Math.PI);
          const v = toSphere(lon, lat, spin, tilt);
          if (v.z <= 0.05) continue;
          ctx.fillStyle = 'rgba(255,244,214,0.92)';
          ctx.beginPath();
          ctx.arc(cx + v.x * lift * r, cy - v.y * lift * r, 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // ---- satelit mengorbit (dot + glow champagne + ekor pendek) ----
      for (const spec of SATELLITES) {
        const angle = (time / 1000) * spec.speed * (180 / Math.PI) + spec.phase * 57.3;
        for (let trail = 4; trail >= 0; trail--) {
          const a = angle - trail * 3.4 * Math.sign(spec.speed);
          const w2 = satPoint(spec, a, 0, tilt);
          const px = cx + w2.x * r * spec.radius;
          const py = cy - w2.y * r * spec.radius;
          const insideGlobe = w2.z <= 0 && (w2.x * w2.x + w2.y * w2.y) < 1;
          if (insideGlobe) continue;
          const alpha = trail === 0 ? 0.95 : 0.48 - trail * 0.1;
          const rad = trail === 0 ? 3 : 1.6;
          ctx.fillStyle = `rgba(245,209,138,${alpha})`;
          ctx.beginPath();
          ctx.arc(px, py, rad, 0, Math.PI * 2);
          ctx.fill();
        }
        const head = satPoint(spec, angle, 0, tilt);
        const hx = cx + head.x * r * spec.radius;
        const hy = cy - head.y * r * spec.radius;
        const glow = ctx.createRadialGradient(hx, hy, 0, hx, hy, 14);
        glow.addColorStop(0, 'rgba(234,179,84,0.52)');
        glow.addColorStop(1, 'rgba(234,179,84,0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(hx, hy, 14, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const loop = (time: number) => {
      if (document.hidden) {
        rafRef.current = requestAnimationFrame(loop);
        return;
      }
      drawFrame(time);
      rafRef.current = requestAnimationFrame(loop);
    };

    // ---- interaksi drag: putar bumi + kemiringan (pointer & sentuh) ----
    const onPointerDown = (e: PointerEvent) => {
      if (dragRef.current.active) return;
      dragRef.current = { active: true, id: e.pointerId, lastX: e.clientX, lastY: e.clientY };
      spinVelRef.current = 0;
      canvas.style.cursor = 'grabbing';
      try { canvas.setPointerCapture(e.pointerId); } catch { /* no-op */ }
    };
    const onPointerMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d.active || e.pointerId !== d.id) return;
      const { r } = geoRef.current;
      const dx = e.clientX - d.lastX;
      const dy = e.clientY - d.lastY;
      d.lastX = e.clientX;
      d.lastY = e.clientY;
      // 1 px ≈ 0.30° di ekuator: putaran penuh ≈ 4 layar lebar ponsel
      userSpinRef.current += dx * (180 / Math.max(r, 80)) * 0.55;
      spinVelRef.current = dx * (180 / Math.max(r, 80)) * 0.55 * 0.35;
      tiltRef.current = Math.max(TILT_MIN, Math.min(TILT_MAX, tiltRef.current - dy * 0.0035));
    };
    const endDrag = (e: PointerEvent) => {
      if (!dragRef.current.active || e.pointerId !== dragRef.current.id) return;
      dragRef.current.active = false;
      canvas.style.cursor = 'grab';
      try { canvas.releasePointerCapture(e.pointerId); } catch { /* no-op */ }
    };

    const handleResize = () => buildStatic();
    buildStatic();
    canvas.style.cursor = 'grab';
    canvas.style.touchAction = 'none';
    rafRef.current = requestAnimationFrame(loop);
    window.addEventListener('resize', handleResize);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    return () => {
      cancelAnimationFrame(rafRef.current);
      window.removeEventListener('resize', handleResize);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', endDrag);
      canvas.removeEventListener('pointercancel', endDrag);
    };
  }, [compact]);

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 w-full h-full"
      aria-hidden="true"
      data-splash-globe
    />
  );
};
