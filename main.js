const $ = id => document.getElementById(id);
const num = v => +v.toFixed(3); // 인게임 감도는 소수점 셋째 자리까지 들어간다
const form = $('form'), canvas = $('view'), ctx = canvas.getContext('2d');

const RADIUS = 1; // 표적 반지름(°)
const SHOTS = 10; // 감도 한 번에 쏘는 발 수. 감도마다 두 번 나온다

let dpi, sens, zoom, scoped;        // zoom: 조준경 배율(맨눈은 1), scoped: 조준경 감도(맨눈은 1)
let playing, view;                  // 진행 여부, 보는 방향(°)
let blocks, shots, nextAt;          // 남은 세트, 기록, 다음 표적이 나올 시각
let target, samples;                // 표적, 이번 발의 움직임
let mark, audio;                    // 방금 쏜 자리, 소리 장치

function show(id) {
  for (const s of document.querySelectorAll('section')) s.hidden = s.id !== id;
  scrollTo(0, 0);
  $(id).querySelector('h1, h2').focus();
}

// 윈도우 마우스 가속이 섞이면 결과가 틀어지므로, 가속을 끌 수 없으면 잠그지 않는다
async function lock(el) {
  try {
    const locked = el.requestPointerLock({ unadjustedMovement: true });
    if (!locked) throw new DOMException('', 'NotSupportedError'); // 이 옵션을 모르는 옛 브라우저
    await locked;
    $('error').hidden = true;
    return true;
  } catch (e) {
    document.exitPointerLock();
    $('error').textContent = e.name === 'NotSupportedError'
      ? '이 브라우저는 마우스 가속을 끌 수 없어 정확히 잴 수 없습니다. 최신 Chrome, Edge, Firefox에서 열어 주세요.'
      : '마우스를 잠그지 못했습니다. 잠시 뒤 다시 클릭해 주세요.';
    $('error').hidden = false;
    return false;
  }
}

/* 1. 입력 */

function turn(edpi) {
  const cm = cm360(edpi) / 2;
  return `<div class="pad" style="--cm:${cm}"><div class="tape"></div><span>45cm 패드</span></div>
    <p>뒤로(180°) 도는 데 <b>${cm.toFixed(1)}cm</b>${cm > 45 ? '. 45cm 패드보다 깁니다' : ''}</p>`;
}

// 저장소를 막아 둔 브라우저에서는 기억하지 않고 그냥 쓴다
try {
  const { sound = true, ...saved } = JSON.parse(localStorage.getItem('form')) ?? {};
  for (const name in saved) form[name].value = saved[name];
  form.sound.checked = sound;
} catch {}

const presets = document.querySelectorAll('[data-dpi]');
for (const b of presets) b.addEventListener('click', () => { form.dpi.value = b.dataset.dpi; readForm(); });

function readForm() {
  dpi = +form.dpi.value;
  for (const b of presets) b.ariaPressed = +b.dataset.dpi === dpi;
  sens = +form.sens.value;
  zoom = +form.zoom.value;
  form.scoped.disabled = $('scopedField').hidden = zoom === 1;
  scoped = zoom === 1 ? 1 : +form.scoped.value;
  $('preview').innerHTML = form.checkValidity() ? turn(dpi * sens)
    : '<div class="pad"></div><p>DPI와 감도를 넣으면 뒤로 도는 데 필요한 거리가 나옵니다</p>';
  const { dpi: d, sens: s, scoped: c, crosshair, sound } = form;
  try {
    localStorage.setItem('form', JSON.stringify({ dpi: d.value, sens: s.value, scoped: c.value, crosshair: crosshair.value, sound: sound.checked }));
  } catch {}
}
form.addEventListener('input', readForm);
readForm();

form.addEventListener('submit', e => {
  e.preventDefault();
  $('checked').textContent = '';
  show('check');
});

/* 2. DPI 확인 */

const drag = $('drag'), dragText = drag.textContent;
let counts, pressed;

drag.addEventListener('mousedown', async e => {
  if (e.button) return;
  counts = 0;
  pressed = true;
  if (!await lock(drag)) return;
  if (!pressed) return document.exitPointerLock(); // 잠기기 전에 버튼을 놓았다
  drag.classList.add('on');
  drag.textContent = '지금 밀고, 끝에서 버튼을 놓으세요';
});
drag.addEventListener('mousemove', e => {
  if (document.pointerLockElement === drag) counts += e.movementX;
});
addEventListener('mouseup', () => {
  pressed = false;
  if (document.pointerLockElement !== drag) return;
  document.exitPointerLock();
  const measured = Math.round(Math.abs(counts) / ($('ref').value / 2.54) / 50) * 50;
  const same = Math.abs(measured / dpi - 1) <= 0.1; // 손으로 재는 오차
  $('checked').textContent = same ? `입력한 DPI와 맞습니다. (측정값 약 ${measured})`
    : measured < 300 ? '움직인 거리가 너무 짧습니다. 기준 길이만큼 끝까지 밀어 주세요.'
    : `입력한 DPI는 ${dpi}, 측정값은 약 ${measured}입니다. 다시 밀어도 같으면 DPI를 고쳐 주세요.`;
});
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement) return;
  drag.classList.remove('on');
  drag.textContent = dragText;
});

$('back').addEventListener('click', () => show('start'));

/* 3. 조준 테스트 */

$('begin').addEventListener('click', () => {
  const mix = () => LEVELS.map(v => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const first = mix();
  let second;
  do second = mix(); while (second[0] === first.at(-1)); // 같은 감도가 이어지면 손이 적응해 버린다
  blocks = [{ mult: 1, left: 5, warmup: true }, ...[...first, ...second].map(mult => ({ mult, left: SHOTS }))];
  shots = [];
  room = grid(zoom === 1 ? 2 : 0.5);
  show('test');
  pause((zoom === 1 ? '' : `조준경을 ${zoom}배로 켠 화면입니다. `) + '연습 5발부터 합니다. 표적이 나오면 게임에서처럼 빠르게 쏘세요. 전체 화면으로 바뀌고, Esc를 누르면 멈춥니다.');
  requestAnimationFrame(frame);
});

const hud = () => blocks[0].warmup ? '연습' : `${shots.length} / ${LEVELS.length * 2 * SHOTS}`;

function pause(message) {
  playing = false;
  view = { yaw: 0, pitch: 0 };
  target = mark = null;
  $('message').textContent = message;
  $('pause').hidden = false;
  $('quit').hidden = document.pointerLockElement === canvas; // 커서가 잠긴 동안은 누를 수 없다
  $('hud').textContent = hud();
}

$('test').addEventListener('mousedown', async e => {
  if (e.button || e.target === $('quit')) return;
  if (playing) return shoot(e.timeStamp);
  audio ??= new AudioContext(); // 클릭한 순간에 만들어야 소리가 막히지 않는다
  if (document.pointerLockElement !== canvas) {
    // 잠금을 먼저 요청해야 한다. 전체 화면 요청이 클릭 권한을 써 버린다
    const locked = lock(canvas);
    if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    if (!await locked) return;
  }
  $('pause').hidden = true;
  playing = true;
  nextAt = performance.now() + 700;
});
$('quit').addEventListener('click', () => {
  show('start');
  if (document.fullscreenElement) document.exitFullscreen();
});
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && !$('test').hidden) pause('멈췄습니다.');
});

canvas.addEventListener('pointermove', e => {
  if (!playing || document.pointerLockElement !== canvas) return;
  const deg = degPerCount(sens, scoped, zoom) * blocks[0].mult;
  const moves = e.getCoalescedEvents?.() ?? [];
  for (const m of moves.length ? moves : [e]) {
    view.yaw += m.movementX * deg;
    view.pitch = clamp(view.pitch - m.movementY * deg, -89, 89);
    if (target) samples.push([m.timeStamp,
      (view.yaw - target.from.yaw) * target.dx + (view.pitch - target.from.pitch) * target.dy]);
  }
});

function spawn(now) {
  let yaw;
  // 조준경에서는 각도를 배율로 나눠야 표적이 화면 안에 비슷한 크기로 나온다
  do yaw = (Math.random() * 36 - 18) / zoom; while (Math.abs(yaw - view.yaw) < 8 / zoom);
  const pitch = (Math.random() * 6 - 3) / zoom;
  const dist = Math.hypot(yaw - view.yaw, pitch - view.pitch);
  target = { yaw, pitch, dist, misses: 0, from: { ...view }, dx: (yaw - view.yaw) / dist, dy: (pitch - view.pitch) / dist };
  samples = [[now, 0]];
}

function shoot(at) {
  if (!target) return;
  const hit = Math.hypot(view.yaw - target.yaw, view.pitch - target.pitch) <= RADIUS / zoom;
  mark = { hit, at, yaw: hit ? target.yaw : view.yaw, pitch: hit ? target.pitch : view.pitch };
  if (!hit) {
    target.misses++;
    return ping([310, 190], 0.07);
  }
  ping([1870, 2810, 4420], 0.22);
  const block = blocks[0];
  if (!block.warmup) {
    shots.push({ mult: block.mult, ratio: firstFlick(samples, target.dist), misses: target.misses, time: at - samples[0][0] });
    $('hud').textContent = hud();
  }
  target = null;
  nextAt = performance.now() + 400 + Math.random() * 400;
  if (--block.left) return;
  blocks.shift();
  if (!blocks.length) finish();
  else pause(block.warmup ? `이제부터 잽니다. ${SHOTS}발마다 감도가 바뀝니다. 마우스를 편한 자리에 두세요.`
    : '감도가 바뀌었습니다. 마우스를 편한 자리에 두세요.');
}

// 타격음은 소리 파일 없이 그 자리에서 만든다
function ping(tones, length) {
  if (!form.sound.checked) return;
  const t = audio.currentTime;
  tones.forEach((frequency, i) => {
    const osc = new OscillatorNode(audio, { type: 'triangle', frequency }), amp = new GainNode(audio);
    amp.gain.setValueAtTime(0.4 / (i + 1), t);
    amp.gain.exponentialRampToValueAtTime(0.001, t + length);
    osc.connect(amp).connect(audio.destination);
    osc.start(t);
    osc.stop(t + length);
  });
}

// 12m 거리의 벽과 바닥 격자. 돌 때 움직임이 보이게 하는 기준선이다
// 확대하면 선이 화면 밖으로 빠지므로 조준경에서는 간격(m)을 좁힌다
let room;
function grid(step) {
  const lines = [];
  for (let i = -12; i <= 12; i += step) {
    lines.push([[i, -2, -12], [i, -2, 12]], [[-12, -2, i], [12, -2, i]]);
    for (const s of [-12, 12]) lines.push([[i, -2, s], [i, 6, s]], [[s, -2, i], [s, 6, i]]);
  }
  for (let y = step - 2; y <= 6; y += step)
    for (const s of [-12, 12]) lines.push([[-12, y, s], [12, y, s]], [[s, y, -12], [s, y, 12]]);
  return lines;
}

function frame(now) {
  if ($('test').hidden) return;
  if (playing && !target && now >= nextAt) spawn(now);
  draw();
  requestAnimationFrame(frame);
}

function draw() {
  const w = canvas.clientWidth, h = canvas.clientHeight, scale = devicePixelRatio;
  if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const f = h / 2 / halfHeight(zoom), near = 0.1;
  const ya = rad(view.yaw), pi = rad(view.pitch);
  // 방 좌표(오른쪽, 위, 앞) → 카메라 좌표 → 화면 좌표
  const cam = ([x, y, z]) => {
    const depth = x * Math.sin(ya) + z * Math.cos(ya);
    return [x * Math.cos(ya) - z * Math.sin(ya),
      y * Math.cos(pi) - depth * Math.sin(pi), y * Math.sin(pi) + depth * Math.cos(pi)];
  };
  const put = ([x, y, z]) => [w / 2 + f * x / z, h / 2 - f * y / z];
  // 카메라 뒤로 넘어간 끝을 잘라 낸다
  const cut = (a, b) => a.map((v, i) => v + (b[i] - v) * (near - a[2]) / (b[2] - a[2]));

  const lines = (color, list) => {
    ctx.strokeStyle = color;
    ctx.beginPath();
    for (const [p, q] of list) {
      let a = cam(p), b = cam(q);
      if (a[2] < near && b[2] < near) continue;
      if (a[2] < near) a = cut(a, b);
      if (b[2] < near) b = cut(b, a);
      ctx.moveTo(...put(a));
      ctx.lineTo(...put(b));
    }
    ctx.stroke();
  };
  const poly = (color, points) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    points.map(cam).forEach((a, i, all) => {
      const b = all[(i + 1) % all.length];
      if (a[2] >= near) ctx.lineTo(...put(a));
      if (a[2] >= near !== b[2] >= near) ctx.lineTo(...put(cut(a, b)));
    });
    ctx.fill();
  };

  lines('#3d4147', room);
  const disk = (color, at, size) => {
    const y = rad(at.yaw), p = rad(at.pitch), r = Math.tan(rad(size / zoom));
    poly(color, Array.from({ length: 24 }, (_, i) => {
      const u = Math.cos(i * Math.PI / 12) * r, v = Math.sin(i * Math.PI / 12) * r;
      return [
        Math.sin(y) * Math.cos(p) + u * Math.cos(y) - v * Math.sin(y) * Math.sin(p),
        Math.sin(p) + v * Math.cos(p),
        Math.cos(y) * Math.cos(p) - u * Math.sin(y) - v * Math.cos(y) * Math.sin(p)];
    }));
  };
  if (target) disk('#f5c518', target, RADIUS);
  // 맞히면 표적이 퍼지며 사라지고, 빗나가면 쏜 자리에 탄흔이 잠깐 남는다
  const age = mark ? clamp((performance.now() - mark.at) / (mark.hit ? 200 : 700), 0, 1) : 1;
  if (age < 1) {
    ctx.globalAlpha = 1 - age;
    if (mark.hit) disk('#f5c518', mark, RADIUS * (1 + age));
    else disk('#c8ccd2', mark, RADIUS / 4);
    ctx.globalAlpha = 1;
  }

  drawCross(ctx, w / 2, h / 2, form.crosshair.value);
}

function drawCross(c, x, y, kind) {
  for (const [color, edge] of [['#111', 1], ['#7ef9ff', 0]]) { // 어두운 테두리를 먼저 깐다
    c.fillStyle = c.strokeStyle = color;
    c.lineWidth = 2 + edge * 2;
    c.beginPath();
    if (kind === 'cross') {
      c.moveTo(x - 7 - edge, y); c.lineTo(x + 7 + edge, y);
      c.moveTo(x, y - 7 - edge); c.lineTo(x, y + 7 + edge);
    }
    if (kind === 'circle') c.arc(x, y, 9, 0, 7);
    c.stroke();
    if (kind === 'cross') continue;
    c.beginPath();
    c.arc(x, y, (kind === 'dot' ? 2.5 : 1.5) + edge, 0, 7);
    c.fill();
  }
}
for (const c of document.querySelectorAll('.cross canvas')) {
  const p = c.getContext('2d');
  p.scale(2, 2);
  drawCross(p, 20, 20, c.previousElementSibling.value);
}

/* 4. 결과 */

function finish() {
  const hip = zoom === 1, now = hip ? sens : scoped, name = hip ? '감도' : '조준경 감도';
  const r = recommend(shots, now, hip && dpi);
  const pick = r.keep ? now : num(r.best);
  const title = !r.clear ? '이번에는 판정하지 못했습니다'
    : r.keep ? `지금 ${name}가 손에 잘 맞습니다`
    : `${name}를 ${r.best < now ? '낮춰' : '높여'} 보세요`;
  const notes = [
    !r.clear && '감도를 바꿔도 첫 플릭 위치가 뚜렷하게 달라지지 않았습니다. 한 번 더 재 보세요.',
    r.edge && '테스트한 범위의 끝 값입니다. 이 감도를 넣고 한 번 더 재 보세요.',
    r.zoned && '한 바퀴 도는 거리가 20~80cm를 벗어나면 조준이 느려진다는 <a href="https://arxiv.org/abs/2203.12050" target="_blank">연구</a>가 있어 그 안으로 맞췄습니다.',
    !hip && `조준 감도 ${sens}, ${zoom}배에서 잰 값입니다. 게임에서는 저격총마다 따로 넣을 수 없으니 가장 자주 쓰는 저격총에 맞추세요.`,
  ].filter(Boolean);

  const range = !r.clear ? '알 수 없음'
    : r.low < r.high ? `${num(r.low)}~${num(r.high)}`
    : `${num(r.low)} ${r.low > now ? '이상' : '이하'}`; // 테스트한 범위를 벗어났다

  $('result').innerHTML = `
    <h2 tabindex="-1">${title}</h2>
    <p class="pick"><b>${pick}</b><button id="copy" class="quiet">${name} 복사</button></p>
    ${notes.map(n => `<p>${n}</p>`).join('')}
    <dl>
      <div><dt>손에 맞는 범위</dt><dd>${range}</dd></div>
      ${hip ? `<div><dt>eDPI</dt><dd>${Math.round(pick * dpi)}</dd></div>
      <div><dt>한 바퀴(360°)</dt><dd>${cm360(pick * dpi).toFixed(1)}cm</dd></div>`
      : `<div><dt>조준 감도</dt><dd>${sens}</dd></div><div><dt>조준경 배율</dt><dd>${zoom}배</dd></div>`}
    </dl>
    ${hip ? `<div class="turn">${turn(pick * dpi)}</div>` : ''}
    ${chart(r, now, hip ? '인게임 감도' : '조준경 감도')}
    ${table(r, now, pick)}
    <p class="note">지금 손에 맞는 감도를 잰 값이며, 실력이 오른다는 뜻은 아닙니다. 감도를 바꿨다면 며칠 써 본 뒤 다시 재 보세요.</p>
    <div class="actions"><button id="again">다시 재기</button>
      ${hip ? '<button id="toScope" class="quiet">이 감도로 조준경 감도 찾기</button>' : ''}</div>`;
  show('result');
  document.exitPointerLock();
  if (document.fullscreenElement) document.exitFullscreen();
  $('copy').addEventListener('click', async e => {
    await navigator.clipboard.writeText(pick);
    e.target.textContent = '복사했습니다';
  });
  $('again').addEventListener('click', () => show('start'));
  $('toScope')?.addEventListener('click', () => {
    form.sens.value = pick;
    form.zoom.value = '2.5';
    readForm();
    show('start');
  });
}

function chart(r, now, axis) {
  const W = 640, H = 320, left = 52, right = W - 8, top = 36, bottom = H - 48;
  const points = r.points.filter(p => p.n);
  const lo = Math.floor(Math.min(0.8, ...points.map(p => p.ratio)) * 5) / 5;
  const hi = Math.ceil(Math.max(1.2, ...points.map(p => p.ratio)) * 5) / 5;
  const y = ratio => bottom - (ratio - lo) / (hi - lo) * (bottom - top);
  const x = mult => left + 44 + Math.log(mult / LEVELS[0]) / Math.log(LEVELS.at(-1) / LEVELS[0]) * (right - left - 88);
  const pct = ratio => `${Math.round(ratio * 100)}%`;
  const ends = [LEVELS[0], LEVELS.at(-1)];
  const mark = x(r.fit / now);

  let grid = '';
  for (let t = lo; t < hi + 0.01; t += 0.2)
    grid += `<line class="grid" x1="${left}" x2="${right}" y1="${y(t)}" y2="${y(t)}"/>
      <text x="${left - 8}" y="${y(t) + 4}" text-anchor="end">${pct(t)}</text>`;

  return `<figure>
    <figcaption>감도별로 첫 플릭이 떨어진 곳
      <span>표적 한가운데가 100%입니다. 넘으면 지나친 것, 못 미치면 모자란 것입니다.</span></figcaption>
    <svg viewBox="0 0 ${W} ${H}">
      ${grid}
      <rect x="${left}" width="${right - left}" y="${y(1)}" height="${y(0.9) - y(1)}" fill="#f0eee8" opacity=".1"/>
      <text x="${left + 6}" y="${y(0.9) - 5}">맞는 구간</text>
      <line class="target" x1="${left}" x2="${right}" y1="${y(1)}" y2="${y(1)}"/>
      <text x="${right}" y="${y(1) - 7}" text-anchor="end">표적 100%</text>
      ${r.clear ? `<line class="grid" x1="${mark}" x2="${mark}" y1="${top - 8}" y2="${bottom}"/>
        <text class="strong" x="${mark}" y="${top - 16}" text-anchor="middle">측정값 ${num(r.fit)}</text>
        <line class="fit" x1="${x(ends[0])}" y1="${y(r.ratioAt(ends[0]))}" x2="${x(ends[1])}" y2="${y(r.ratioAt(ends[1]))}"/>` : ''}
      ${points.map(p => `<g tabindex="0" role="img" aria-label="${axis} ${num(p.mult * now)}, 첫 플릭 ${pct(p.ratio)}">
        <circle class="hit" cx="${x(p.mult)}" cy="${y(p.ratio)}" r="16"/>
        <circle class="dot" cx="${x(p.mult)}" cy="${y(p.ratio)}" r="6"/>
        <text class="strong tip" x="${x(p.mult)}" y="${y(p.ratio) - 14}" text-anchor="middle">${pct(p.ratio)}</text></g>`).join('')}
      ${LEVELS.map(m => `<text x="${x(m)}" y="${bottom + 20}" text-anchor="middle">${num(m * now)}${m === 1 ? ' (지금)' : ''}</text>`).join('')}
      <text x="${(left + right) / 2}" y="${H - 6}" text-anchor="middle">${axis}</text>
    </svg>
  </figure>`;
}

function table(r, now, pick) {
  const gap = mult => Math.abs(Math.log(mult * now / pick));
  const best = r.clear && LEVELS.reduce((a, b) => gap(b) < gap(a) ? b : a);
  const tag = mult => [mult === 1 && '지금', mult === best && '추천과 가장 가까움'].filter(Boolean).join(', ');
  return `<table>
    <caption>감도별 사격 기록
      <span>감도마다 ${SHOTS * 2}발이라 작은 차이는 우연일 수 있습니다. 추천 감도는 첫 플릭만으로 계산합니다.</span></caption>
    <tr><th>감도</th><th>첫 플릭</th><th>명중률</th><th>맞힐 때까지</th></tr>
    ${record(shots).map(({ mult, rate, time }, i) => `<tr${mult === best ? ' class="best"' : ''}>
      <td>${num(mult * now)} <small>${tag(mult)}</small></td>
      <td>${r.points[i].n ? Math.round(r.points[i].ratio * 100) + '%' : '-'}</td>
      <td>${Math.round(rate * 100)}%</td><td>${(time / 1000).toFixed(2)}초</td></tr>`).join('')}
  </table>`;
}
