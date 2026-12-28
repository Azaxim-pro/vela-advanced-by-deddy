// Dotted world map (240x110 grid) + global financial centers and arcs.
export const MAP_GRID_W = 240;
export const MAP_GRID_H = 110;

type Ring = ReadonlyArray<readonly [number, number]>;

// Clean lon/lat continent outlines for crisp, artifact-free dot projection.
const LAND_POLYGONS: ReadonlyArray<Ring> = [
  // North America
  [[-168, 66], [-162, 70], [-140, 70], [-125, 71], [-108, 70], [-95, 69], [-83, 66], [-78, 62], [-77, 56], [-64, 59], [-55, 52], [-64, 46], [-70, 42], [-76, 36], [-81, 30], [-81, 25], [-85, 30], [-91, 29], [-97, 26], [-96, 20], [-90, 21], [-87, 20], [-88, 16], [-83, 15], [-83, 10], [-78, 8], [-82, 8], [-87, 13], [-93, 15], [-100, 17], [-105, 20], [-110, 25], [-114, 31], [-117, 33], [-121, 35], [-124, 40], [-124, 48], [-131, 54], [-140, 60], [-152, 59], [-162, 56], [-166, 61]],
  // Greenland
  [[-52, 60], [-42, 61], [-34, 66], [-20, 71], [-18, 78], [-30, 81], [-52, 80], [-66, 76], [-56, 69]],
  // Cuba / Caribbean
  [[-84, 22], [-74, 20], [-76, 22], [-83, 23]],
  // South America
  [[-78, 10], [-72, 12], [-62, 10], [-51, 2], [-35, -6], [-38, -14], [-41, -22], [-48, -26], [-53, -34], [-58, -38], [-65, -43], [-67, -53], [-72, -55], [-74, -47], [-72, -36], [-71, -22], [-76, -14], [-81, -5], [-79, 2]],
  // Europe
  [[-9, 37], [-9, 43], [-2, 44], [-5, 48], [2, 51], [8, 54], [9, 57], [12, 55], [19, 55], [22, 57], [28, 60], [21, 61], [19, 64], [25, 66], [19, 70], [29, 71], [41, 67], [56, 68], [62, 64], [60, 52], [47, 46], [39, 45], [30, 46], [28, 41], [23, 37], [20, 40], [16, 41], [15, 38], [11, 44], [6, 43], [0, 39], [-5, 36]],
  // UK & Ireland
  [[-6, 50], [2, 51], [1, 55], [-3, 58], [-6, 57], [-5, 52]],
  [[-10, 52], [-6, 52], [-6, 55], [-10, 54]],
  // Iceland
  [[-24, 64], [-14, 64], [-14, 66], [-23, 66]],
  // Africa
  [[-17, 15], [-16, 21], [-10, 30], [-6, 36], [10, 37], [12, 33], [21, 32], [32, 32], [39, 20], [43, 12], [51, 12], [46, 3], [40, -6], [40, -15], [35, -24], [30, -31], [20, -35], [15, -29], [12, -16], [12, -5], [9, 4], [2, 6], [-8, 5], [-15, 11]],
  // Madagascar
  [[44, -25], [47, -25], [50, -14], [49, -12], [45, -16], [44, -21]],
  // Asia
  [[27, 41], [35, 42], [43, 42], [52, 46], [58, 56], [62, 68], [75, 72], [95, 74], [120, 73], [146, 71], [172, 67], [176, 63], [164, 59], [158, 52], [144, 55], [138, 45], [131, 42], [129, 35], [126, 37], [122, 40], [118, 38], [122, 31], [118, 24], [109, 20], [109, 12], [104, 10], [101, 14], [104, 2], [100, 3], [98, 13], [96, 17], [91, 22], [86, 20], [80, 13], [77, 8], [73, 19], [68, 24], [60, 25], [56, 27], [51, 28], [59, 22], [52, 16], [43, 13], [36, 28], [36, 36], [28, 36]],
  // Japan
  [[130, 32], [134, 34], [140, 36], [141, 41], [144, 44], [141, 44], [139, 39], [136, 36], [132, 34]],
  // Taiwan & Philippines
  [[120, 22], [122, 25], [121, 25], [120, 23]],
  [[120, 14], [122, 18], [124, 13], [126, 7], [123, 7], [121, 10]],
  // Indonesia (Sumatra, Java, Borneo, Sulawesi, Papua)
  [[95, 5], [101, 0], [105, -6], [103, -6], [97, 2]],
  [[106, -6], [114, -8], [114, -9], [106, -7]],
  [[109, 1], [114, 4], [118, 1], [116, -3], [111, -3]],
  [[119, -5], [121, 1], [124, 1], [122, -3], [120, -5]],
  [[132, -2], [141, -3], [150, -10], [145, -10], [138, -7], [132, -4]],
  // Australia
  [[114, -22], [122, -18], [131, -12], [136, -12], [142, -11], [146, -18], [153, -27], [150, -37], [141, -38], [133, -33], [124, -34], [115, -34], [113, -26]],
  // Tasmania
  [[145, -41], [148, -41], [147, -43], [145, -43]],
  // New Zealand
  [[167, -46], [171, -43], [174, -41], [178, -37], [175, -35], [173, -39], [169, -43]],
];

function pointInRing(lon: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function buildLandB64(): string {
  const rowBytes = Math.ceil(MAP_GRID_W / 8);
  const bytes = new Uint8Array(rowBytes * MAP_GRID_H);
  for (let gy = 0; gy < MAP_GRID_H; gy++) {
    const lat = 80 - (gy * 140) / (MAP_GRID_H - 1);
    for (let gx = 0; gx < MAP_GRID_W; gx++) {
      const lon = -180 + (gx * 360) / (MAP_GRID_W - 1);
      for (let r = 0; r < LAND_POLYGONS.length; r++) {
        if (pointInRing(lon, lat, LAND_POLYGONS[r])) {
          const idx = gy * rowBytes + (gx >> 3);
          bytes[idx] |= 1 << (gx & 7);
          break;
        }
      }
    }
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
}

export const MAP_LAND_B64 = buildLandB64();

export interface SplashCity { name: string; lon: number; lat: number; tier: 1 | 2 }
export const FINANCIAL_CENTERS: SplashCity[] = [
  { name: 'Jakarta', lon: 106.85, lat: -6.2, tier: 1 as const },
  { name: 'Singapore', lon: 103.85, lat: 1.29, tier: 1 as const },
  { name: 'Tokyo', lon: 139.69, lat: 35.68, tier: 1 as const },
  { name: 'Hong Kong', lon: 114.17, lat: 22.32, tier: 1 as const },
  { name: 'Shanghai', lon: 121.47, lat: 31.23, tier: 2 as const },
  { name: 'Sydney', lon: 151.21, lat: -33.87, tier: 2 as const },
  { name: 'Mumbai', lon: 72.88, lat: 19.08, tier: 2 as const },
  { name: 'Dubai', lon: 55.27, lat: 25.2, tier: 2 as const },
  { name: 'Frankfurt', lon: 8.68, lat: 50.11, tier: 2 as const },
  { name: 'London', lon: -0.13, lat: 51.51, tier: 1 as const },
  { name: 'Zurich', lon: 8.54, lat: 47.37, tier: 2 as const },
  { name: 'New York', lon: -74.01, lat: 40.71, tier: 1 as const },
  { name: 'Toronto', lon: -79.38, lat: 43.65, tier: 2 as const },
  { name: 'Sao Paulo', lon: -46.63, lat: -23.55, tier: 2 as const },
  { name: 'Seoul', lon: 126.98, lat: 37.57, tier: 2 as const },
];

/** Index pairs of FINANCIAL_CENTERS connected by network arcs. */
export const SPLASH_ARCS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 3], [3, 4], [4, 2], [2, 14], [1, 6], [6, 7],
  [7, 8], [8, 10], [8, 9], [9, 12], [12, 11], [11, 13], [9, 11], [0, 5], [11, 9], [2, 3], [5, 1], [6, 14],
];
