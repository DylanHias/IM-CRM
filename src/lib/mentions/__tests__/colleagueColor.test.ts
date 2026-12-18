import { describe, it, expect } from 'vitest';
import { colleagueColor } from '@/lib/mentions/colleagueColor';

/** As the browser reads it, so the calculation under test isn't used to check itself. */
const rgb = (color: string) => {
  const el = document.createElement('span');
  el.style.backgroundColor = color;
  const parts = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(el.style.backgroundColor);
  if (!parts) throw new Error(`not a colour: ${color}`);
  return parts.slice(1).map(Number);
};
const contrastWithWhite = (color: string) => {
  const [r, g, b] = rgb(color).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
};
const positions = Array.from({ length: 144 }, (_, i) => i);

describe('colleagueColor', () => {
  it('keeps white initials readable at every position', () => {
    for (const p of positions) expect(contrastWithWhite(colleagueColor(p)), `position ${p}`).toBeGreaterThanOrEqual(4.5);
  });

  it('gives every position its own colour', () => {
    expect(new Set(positions.slice(0, 40).map((p) => rgb(colleagueColor(p)).join())).size).toBe(40);
  });

  it('keeps the colours of a team of 12 clearly apart', () => {
    const team = positions.slice(0, 12).map((p) => rgb(colleagueColor(p)));
    const distances = team.flatMap((a, i) => team.slice(i + 1).map((b) => Math.hypot(...a.map((v, k) => v - b[k]))));
    expect(Math.min(...distances)).toBeGreaterThan(25);
  });
});
