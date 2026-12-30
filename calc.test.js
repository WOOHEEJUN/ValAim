// 실행: node --test
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const vm = require('node:vm');
vm.runInThisContext(fs.readFileSync(__dirname + '/calc.js', 'utf8'));

let seed = 1;
const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
const near = (got, want, tol) => assert.ok(Math.abs(got / want - 1) <= tol, `${got} != ${want} ±${tol * 100}%`);

// 사람 손처럼 부드럽게 가속·감속하는 동작
const ease = u => { u = clamp(u, 0, 1); return u ** 3 * (10 - 15 * u + 6 * u * u); };
// 반응 200ms → land 비율까지 첫 플릭 → 멈춤 → 표적까지 보정
function flick(land, dist, hz, pause = 40) {
  const s = [[0, 0]];
  for (let t = 200; t <= 200 + 180 + pause + 130; t += 1000 / hz) {
    const p = dist * (land * ease((t - 200) / 180) + (1 - land) * ease((t - 380 - pause) / 130));
    if (p !== s.at(-1)[1]) s.push([t, p]); // 마우스가 멈추면 브라우저 이벤트도 오지 않는다
  }
  return s;
}
// 손이 hand 감도에 익숙한 사람이 sens 주변 5가지 감도로 20발씩 쏜 결과
const play = (hand, sens, adapt = 0.5, noise = 0.15) => LEVELS.flatMap(mult => Array.from({ length: 20 }, () => {
  const land = 0.95 * (mult * sens / hand) ** adapt * Math.exp(noise * gauss());
  const dist = 8 + 28 * rand();
  return { mult, ratio: firstFlick(flick(land, dist, 1000), dist) };
}));

test('800 DPI, 감도 0.35는 한 바퀴 46.65cm', () => near(cm360(800 * 0.35), 46.65, 0.001));

// 화면 한가운데가 움직이는 속도를 맨눈과 똑같이 만드는 조준경 감도. 커뮤니티에 알려진 값과 같아야 한다
test('조준경 회전과 시야각이 알려진 수치와 맞는다', () => {
  for (const [zoom, known] of [[2.5, 0.747], [3.5, 0.731], [5, 0.723]]) {
    const speed = scoped => degPerCount(0.35, scoped, zoom) / halfHeight(zoom);
    near(speed(known), degPerCount(0.35, 1, 1) / halfHeight(1), 0.001);
  }
});

test('조준경 감도에는 한 바퀴 거리 제한을 걸지 않는다', () => {
  const r = recommend(play(0.75, 1), 1);
  near(r.best, 0.75, 0.1);
  assert.ok(!r.zoned && !r.keep);
});

test('첫 플릭 위치를 주사율과 관계없이 찾는다', () => {
  for (const hz of [60, 144, 240, 1000])
    for (const land of [0.75, 0.9, 1.1, 1.3])
      for (const pause of [0, 40]) near(firstFlick(flick(land, 20, hz, pause), 20), land, 0.06);
});

test('손에 맞는 감도를 찾아낸다', () => {
  for (const hand of [0.25, 0.3, 0.35, 0.42]) near(recommend(play(hand, 0.35), 0.35, 800).best, hand, 0.1);
});

test('이미 맞는 감도면 유지하라고 한다', () => assert.ok(recommend(play(0.35, 0.35), 0.35, 800).keep));

test('감도를 바꿔도 결과가 같으면 판정하지 않는다', () => {
  const r = recommend(play(0.35, 0.35, 0), 0.35, 800);
  assert.equal(r.clear, false);
  assert.equal(r.best, 0.35);
});

test('기록이 없어도 지금 감도를 돌려준다', () => assert.equal(recommend([], 0.35, 800).best, 0.35));

test('한 바퀴 20cm보다 빠른 감도는 20cm로 낮춘다', () => {
  const r = recommend(play(1.2, 1.2), 1.2, 800);
  near(cm360(r.best * 800), 20, 0.001);
  near(r.fit, 1.2, 0.1); // 손에 맞는 값 자체는 그대로 알려 준다
  assert.ok(r.zoned && !r.keep);
});

test('명중률은 빗나간 발까지 세고, 시간은 튀는 값에 흔들리지 않는다', () => {
  const shots = [[0, 500], [1, 600], [0, 700], [3, 9000]].map(([misses, time]) => ({ mult: 1, misses, time }));
  const at = record(shots).find(r => r.mult === 1);
  assert.deepEqual(at, { mult: 1, n: 4, rate: 0.5, time: 650 });
});
