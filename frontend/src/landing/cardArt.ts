export const finishes = [
  { name: 'Lime', color: '#bdff56', stops: ['#ebffb1', '#c4ff54', '#93d929', '#d5ff78'] },
  { name: 'Titanium', color: '#c3c6cb', stops: ['#fff', '#c8ccd2', '#878d9b', '#f4f4f7'] },
  { name: 'Graphite', color: '#414348', stops: ['#56595d', '#24262b', '#111215', '#42454d'] },
];

export function artwork(finish: number, back: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = 1600;
  canvas.height = 1000;
  const c = canvas.getContext('2d')!;
  const dark = finish === 2;
  const ink = dark ? '#f3f5ef' : '#101708';
  const g = c.createLinearGradient(0, 0, 1580, 830);
  finishes[finish].stops.forEach((s, i) => g.addColorStop([0, 0.36, 0.78, 1][i], s));
  c.fillStyle = g;
  c.fillRect(0, 0, 1600, 1000);
  // Engraved curves on the face. The back reverses the pattern.
  c.save();
  if (back) {
    c.translate(1600, 0);
    c.scale(-1, 1);
  }
  for (let i = 0; i < 165; i++) {
    const t = i / 164;
    const path = new Path2D();
    path.moveTo(60 + t * 1490, 1170);
    path.bezierCurveTo(
      1800 - 1250 * t,
      750 - 650 * t,
      590 + 1150 * t,
      500 + 360 * t,
      1380 + t * 760,
      -220,
    );
    c.lineWidth = 2.2 + 1.6 * Math.sin(t * 7);
    c.strokeStyle = dark ? 'rgba(210,225,230,.38)' : 'rgba(19,47,3,.54)';
    c.stroke(path);
    c.save();
    c.translate(-2, -3);
    c.lineWidth = 2;
    c.strokeStyle = dark ? '#0006' : '#ffffff65';
    c.stroke(path);
    c.restore();
  }
  c.restore();
  const logo = (x: number, y: number, scale: number) => {
    c.save();
    c.translate(x, y);
    c.scale(scale, scale);
    c.fillStyle = ink;
    c.fill(new Path2D('M8 2h11a14 14 0 1 1 0 28H0l4-7h15a7 7 0 1 0 0-14H4z M5 12h16l-4.5 8H.5z'));
    c.restore();
  };
  c.fillStyle = ink;
  if (back) {
    c.fillStyle = '#141518';
    c.fillRect(0, 115, 1600, 202);
    c.fillStyle = ink;
    logo(96, 789, 3.8);
    c.font = '600 42px Arial';
    c.fillText('DenPay   /   Virtual card', 100, 430);
    c.font = '36px monospace';
    c.fillText('DEMO     •••• 8420', 100, 515);
    c.font = 'bold 44px Arial';
    c.fillText('Solana', 1335, 887);
  } else {
    logo(94, 83, 3.65);
    c.font = 'bold 112px Arial';
    c.letterSpacing = '-6px';
    c.fillText('DenPay', 230, 181);
    c.letterSpacing = '0px';
    c.strokeStyle = ink;
    c.lineWidth = 12;
    c.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      c.beginPath();
      c.arc(1354, 140, 51 + i * 30, -0.53, 0.53);
      c.stroke();
    }
    c.save();
    c.translate(110, 434);
    const gold = c.createLinearGradient(0, 0, 206, 173);
    ['#7a672e', '#f9e9b7', '#c7ac65', '#fff6cf', '#8d7643'].forEach((col, i) =>
      gold.addColorStop(i / 4, col),
    );
    c.fillStyle = gold;
    c.lineWidth = 3.4;
    c.strokeStyle = '#5e542f';
    c.beginPath();
    c.roundRect(0, 0, 211, 162, 28);
    c.fill();
    c.stroke();
    c.stroke(
      new Path2D(
        'M14 9L63 47H147L197 9 M63 47V113L14 153 M147 47V113L197 153 M0 57H63 M0 103H63 M211 57H147 M211 103H147 M63 113H147 M105 0V47 M105 113V162',
      ),
    );
    c.restore();
    for (let j = 0; j < 3; j++)
      for (let i = 0; i < 4; i++) {
        c.beginPath();
        c.arc(127 + 42 * i + j * 199, 850, 12, 0, Math.PI * 2);
        c.fill();
      }
    c.font = '500 74px monospace';
    c.fillText('8420', 710, 876);
    c.save();
    c.translate(1345, 783);
    c.scale(5, 5);
    c.fill(new Path2D('M7 0H33L28 6H2Z M2 10H28L33 16H7Z M7 20H33L28 26H2Z'));
    c.restore();
  }
  // Micro-grain keeps the finish legible under the traveling highlight.
  const pixels = c.getImageData(0, 0, 1600, 1000);
  let seed = 812;
  for (let i = 0; i < pixels.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = (seed >>> 28) - 7;
    for (let j = 0; j < 3; j++) pixels.data[i + j] += noise;
  }
  c.putImageData(pixels, 0, 0);
  return canvas;
}
