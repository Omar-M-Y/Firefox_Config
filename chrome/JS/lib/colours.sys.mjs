// The strongest colours in a picture. Used by media_player.uc.js (artwork) and
// page_accent.uc.js (site icons).
//
// Returns { hue, chroma, hue2 }: the strongest colour's hue in degrees (OKLCH), how
// colourful the picture is from 0 (black, white and greys) to 1, and a second hue.
export function coloursOf(image, document) {
  const SIZE = 24;
  const canvas = document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0, SIZE, SIZE);
  const { data } = context.getImageData(0, 0, SIZE, SIZE);
  const linear = v => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const buckets = Array.from({ length: 12 }, () => ({ weight: 0, a: 0, b: 0 }));
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const [r, g, b] = [linear(data[i]), linear(data[i + 1]), linear(data[i + 2])];
    const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * b);
    const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b);
    const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
    const A = 1.978 * l - 2.4286 * m + 0.4506 * s;
    const B = 0.0259 * l + 0.7828 * m - 0.8087 * s;
    const chroma = Math.hypot(A, B);
    total++;
    if (chroma < 0.03) continue;
    const hue = (Math.atan2(B, A) / (2 * Math.PI) + 1) % 1;
    const bucket = buckets[Math.floor(hue * 12)];
    bucket.weight += chroma;
    bucket.a += A * chroma;
    bucket.b += B * chroma;
  }
  const strongest = buckets.filter(b => b.weight).sort((x, y) => y.weight - x.weight);
  if (!strongest.length || strongest[0].weight / total < 0.004) return { hue: 0, chroma: 0, hue2: 0 };
  const angle = b => ((Math.atan2(b.b, b.a) * 180) / Math.PI + 360) % 360;
  const hue = angle(strongest[0]);
  // A second colour if there's enough of one, else a neighbour of the first
  const second = strongest[1]?.weight > strongest[0].weight * 0.25 ? angle(strongest[1]) : hue + 35;
  return { hue, chroma: Math.min(1, (strongest[0].weight / total) * 25), hue2: second };
}
