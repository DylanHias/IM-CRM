const SATURATION = 0.65;

/** Contrast of white text on this HSL colour (WCAG). */
function contrastWithWhite(hue: number, lightness: number): number {
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    const value = lightness - SATURATION * Math.min(lightness, 1 - lightness) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 1.05 / (0.2126 * channel(0) + 0.7152 * channel(8) + 0.0722 * channel(4) + 0.05);
}

/**
 * The colour of the nth colleague. The golden angle keeps the hues apart however many there are. Yellow and green look
 * lighter than blue, so each hue gets the highest lightness that keeps white initials readable.
 */
export function colleagueColor(position: number): string {
  const hue = (position * 137.5) % 360;
  let lightness = 50;
  while (contrastWithWhite(hue, lightness / 100) < 4.6) lightness--;
  return `hsl(${hue}, ${SATURATION * 100}%, ${lightness}%)`;
}
