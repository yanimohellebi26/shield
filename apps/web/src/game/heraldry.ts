/** One coat of arms per seat, in seat order: every player is recognised by a beast and two colours. */
export interface Arms {
  field: string;
  second: string;
  charge: string;
  /** Cell of art/emblems.webp (4 columns, 2 rows). */
  beast: number;
  division: 'pale' | 'fess' | 'bend' | 'quarterly' | 'chevron' | 'plain' | 'chief' | 'pile';
}

// Muted heraldic paints: they must sit on green cloth under warm light without shouting.
export const ARMS: readonly Arms[] = [
  { beast: 0, field: '#7d2226', second: '#5a171b', charge: '#d9b061', division: 'plain' },
  { beast: 4, field: '#cfc3a4', second: '#2f4a6b', charge: '#1d1a18', division: 'chief' },
  { beast: 2, field: '#2d5240', second: '#c9b991', charge: '#e2d3a4', division: 'plain' },
  { beast: 1, field: '#c49a3f', second: '#a87f2c', charge: '#1d1815', division: 'plain' },
  { beast: 3, field: '#2b4468', second: '#7d8a94', charge: '#dcd6c4', division: 'fess' },
  { beast: 5, field: '#9a5a2c', second: '#d8c9a5', charge: '#221a14', division: 'chevron' },
  { beast: 6, field: '#8f979b', second: '#5f2a3a', charge: '#17181a', division: 'bend' },
  { beast: 7, field: '#3b2f3f', second: '#241c28', charge: '#a9bf8c', division: 'pale' },
];

export const armsOf = (seatIndex: number): Arms => ARMS[((seatIndex % ARMS.length) + ARMS.length) % ARMS.length]!;

let sheet: HTMLImageElement | null = null;

export function loadEmblems(): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => ((sheet = img), resolve());
    // Without the sheet the shields keep their colours, only the beast is missing.
    img.onerror = () => resolve();
    img.src = `${import.meta.env.BASE_URL}art/emblems.webp`;
  });
}

function division(ctx: CanvasRenderingContext2D, a: Arms, W: number, H: number) {
  ctx.fillStyle = a.field;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = a.second;
  ctx.beginPath();
  switch (a.division) {
    case 'pale':
      ctx.rect(W / 2, 0, W / 2, H);
      break;
    case 'fess':
      ctx.rect(0, H * 0.4, W, H * 0.2);
      break;
    case 'chief':
      ctx.rect(0, 0, W, H * 0.2);
      break;
    case 'bend':
      ctx.moveTo(0, 0);
      ctx.lineTo(W * 0.3, 0);
      ctx.lineTo(W, H * 0.62);
      ctx.lineTo(W, H * 0.92);
      break;
    case 'chevron':
      ctx.moveTo(W / 2, H * 0.6);
      ctx.lineTo(W, H * 0.86);
      ctx.lineTo(W, H * 1.05);
      ctx.lineTo(W / 2, H * 0.79);
      ctx.lineTo(0, H * 1.05);
      ctx.lineTo(0, H * 0.86);
      break;
    default:
      break;
  }
  ctx.fill();
}

function beast(ctx: CanvasRenderingContext2D, a: Arms, cx: number, cy: number, size: number) {
  if (!sheet) return;
  const cell = sheet.width / 4;
  const c = document.createElement('canvas');
  c.width = c.height = Math.ceil(size);
  const k = c.getContext('2d')!;
  k.drawImage(sheet, (a.beast % 4) * cell, Math.floor(a.beast / 4) * cell, cell, cell, 0, 0, size, size);
  k.globalCompositeOperation = 'source-in';
  k.fillStyle = a.charge;
  k.fillRect(0, 0, size, size);
  ctx.drawImage(c, cx - size / 2, cy - size / 2);
}

/** Small deterministic generator, so a shield keeps the same wear from one frame or reload to the next. */
function seeded(seed: number) {
  let s = seed * 7919 + 17;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

const painted = new Map<string, HTMLCanvasElement>();

/** Painted wooden face of a shield. `scarred`: it has been struck, so its value is public. */
export function shieldFace(seatIndex: number, scarred: boolean): HTMLCanvasElement {
  const key = `${seatIndex}${scarred}`;
  const known = painted.get(key);
  if (known) return known;
  const a = armsOf(seatIndex);
  const W = 512;
  const H = 620;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const rnd = seeded(seatIndex + 1);
  division(ctx, a, W, H);
  beast(ctx, a, W / 2, H * (a.division === 'chief' ? 0.52 : 0.45), W * 0.74);
  // Brush strokes: long, thin and barely lighter or darker than the paint.
  for (let i = 0; i < 260; i++) {
    const y = rnd() * H;
    const x = rnd() * W;
    ctx.strokeStyle = rnd() < 0.5 ? 'rgba(255,240,210,0.045)' : 'rgba(20,10,4,0.07)';
    ctx.lineWidth = 1 + rnd() * 3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rnd() - 0.5) * 14, y + 40 + rnd() * 120);
    ctx.stroke();
  }
  // Paint worn off near the rim, showing the wood.
  const chip = (x: number, y: number, r: number) => {
    ctx.fillStyle = rnd() < 0.7 ? '#8a6540' : '#5d4128';
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const t = (k / 8) * Math.PI * 2;
      const q = r * (0.45 + rnd() * 0.8);
      ctx.lineTo(x + Math.cos(t) * q * 0.7, y + Math.sin(t) * q * 1.5);
    }
    ctx.fill();
  };
  for (let i = 0; i < 42; i++) {
    const side = rnd();
    if (side < 0.35) chip(rnd() * W, 14 + rnd() * 26, 3 + rnd() * 7);
    else chip(side < 0.67 ? 12 + rnd() * 26 : W - 12 - rnd() * 26, rnd() * H * 0.6, 3 + rnd() * 7);
  }
  if (scarred) {
    // Cuts from the blows: dark groove, bare wood on one side.
    for (let i = 0; i < 6; i++) {
      const x = W * (0.2 + rnd() * 0.6);
      const y = H * (0.12 + rnd() * 0.5);
      const t = -0.9 + rnd() * 1.8;
      const l = 70 + rnd() * 130;
      const dx = Math.sin(t) * l;
      const dy = Math.cos(t) * l;
      const w = 5 + rnd() * 8;
      const cut = (color: string, off: number, width: number) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(x - dx / 2 + off, y - dy / 2);
        ctx.quadraticCurveTo(x + width + off, y, x + dx / 2 + off, y + dy / 2);
        ctx.quadraticCurveTo(x - width + off, y, x - dx / 2 + off, y - dy / 2);
        ctx.fill();
      };
      cut('#a67a4c', 4, w * 1.4);
      cut('#1c110a', 0, w * 0.7);
    }
    for (let i = 0; i < 16; i++) chip(W * (0.2 + rnd() * 0.6), H * (0.1 + rnd() * 0.6), 4 + rnd() * 9);
  }
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(255,240,210,0.08)');
  g.addColorStop(1, 'rgba(10,5,2,0.35)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  painted.set(key, c);
  return c;
}

const icons = new Map<number, string>();

/** The same arms as a small picture for the interface (tiles, clash panel). */
export function armsUrl(seatIndex: number): string {
  const known = icons.get(seatIndex);
  if (known) return known;
  const a = armsOf(seatIndex);
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 116;
  const ctx = c.getContext('2d')!;
  const outline = (m: number) => {
    ctx.beginPath();
    ctx.moveTo(m, m);
    ctx.lineTo(96 - m, m);
    ctx.lineTo(96 - m, 52);
    ctx.quadraticCurveTo(96 - m, 90, 48, 116 - m);
    ctx.quadraticCurveTo(m, 90, m, 52);
    ctx.closePath();
  };
  ctx.save();
  outline(4);
  ctx.clip();
  division(ctx, a, 96, 116);
  beast(ctx, a, 48, a.division === 'chief' ? 60 : 52, 74);
  ctx.restore();
  outline(4);
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#8c8479';
  ctx.stroke();
  const url = c.toDataURL('image/png');
  // The emblem sheet may still be loading: don't keep a shield without its beast.
  if (sheet) icons.set(seatIndex, url);
  return url;
}
