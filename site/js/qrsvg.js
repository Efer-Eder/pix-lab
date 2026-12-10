import { encode } from './qr/encoder.js';

/** SVG simples (preto no branco, margem de 4 módulos) para um texto. */
export function qrSvg(text, ecc = 'M') {
  const q = encode(text, { ecc });
  const quiet = 4;
  const n = q.size + quiet * 2;
  let d = '';
  for (let y = 0; y < q.size; y++) {
    for (let x = 0; x < q.size; x++) if (q.modules[y][x]) d += `M${x + quiet} ${y + quiet}h1v1h-1z`;
  }
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="QR code do Pix"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`,
    version: q.version,
    ecc: q.ecc,
  };
}
