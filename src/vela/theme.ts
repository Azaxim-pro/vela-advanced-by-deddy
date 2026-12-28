/**
 * Deddy ST — tema aesthetic untuk chart Vela.
 *
 * Mengikuti Warm Obsidian & Champagne Amber design system terminal:
 * latar obsidian hangat, aksen champagne gold, naik hijau mint, turun merah.
 */

import { createTheme } from '@luxalgo/vela';

export const DEDDY_VELA_STORAGE_KEY = 'deddy-st-vela-workspace';

let cached: ReturnType<typeof createTheme> | null = null;

/** Theme Vela bertema Deddy ST (dibuat sekali, dipakai ulang). */
export function deddyVelaTheme() {
  if (!cached) {
    cached = createTheme({
      base: 'dark',
      colors: {
        background: '#0B0B0D',
        text: '#F2F0EB',
        grid: '#1B1B20',
        border: '#26262C',
        up: '#22C58B',
        down: '#E5484D',
        accent: '#EAB354',
      },
    });
  }
  return cached;
}
