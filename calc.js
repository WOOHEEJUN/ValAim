// 발로란트는 마우스 신호 1개당 0.07° × 인게임 감도만큼 돈다
const YAW = 0.07;
// 현재 감도에 곱해서 테스트할 배율
const LEVELS = [0.6, 0.8, 1, 1.25, 1.6];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const rad = deg => deg * Math.PI / 180;

// 조준경을 켜면 회전도 시야각도 배율로 나뉜다. 맨눈은 zoom 1, scoped 1이다.
// shortcut: 라이엇이 공개한 식이 아니라 커뮤니티 수치(0.747, 0.731, 0.723)와 맞춰 본 식, 게임에서 재 보고 다르면 고친다
const degPerCount = (sens, scoped, zoom) => YAW * sens * scoped / zoom;
// 발로란트 시야각은 16:9에서 가로 103°. 세로로 바꿔 두면 다른 비율 화면에서도 표적 크기가 같다
const halfHeight = zoom => Math.tan(rad(51.5 / zoom)) * 9 / 16;

// eDPI를 넣으면 한 바퀴 도는 데 필요한 cm, cm를 넣으면 eDPI가 나온다(같은 식)
const cm360 = edpi => 360 * 2.54 / (YAW * edpi);

// samples: [시각(ms), 표적 방향으로 움직인 각도(°)]의 배열.
// 첫 플릭이 멈춘 지점을 표적까지 거리에 대한 비율로 돌려준다(1 = 표적 한가운데)
function firstFlick(samples, dist) {
  let peak = 0;
  for (let i = 1, j = 0; i < samples.length; i++) {
    const [t, p] = samples[i], prev = samples[i - 1][1];
    // 1000Hz 마우스는 신호 간격이 짧아 속도가 튀므로 16ms 이상 벌려서 잰다
    while (j + 1 < i && t - samples[j + 1][0] >= 16) j++;
    if (t - samples[j][0] < 16) continue;
    const v = (p - samples[j][1]) / (t - samples[j][0]);
    peak = Math.max(peak, v);
    if (v < peak / 4 && prev > dist / 5) return prev / dist;
  }
  return samples.at(-1)[1] / dist; // 멈추지 않고 지나가며 맞힌 경우
}

// dpi를 빼면(조준경 배수) 한 바퀴 거리 제한을 걸지 않는다.
// shots: [{mult, ratio}]. 첫 플릭이 표적 거리의 95%에 떨어지는 감도를 직선으로 추정한다.
// 100%가 아닌 이유: 사람의 첫 동작은 원래 표적보다 조금 짧다. 90~100%는 맞는 범위로 본다.
// shortcut: 90·95·100%는 가정한 기준, 실제 사람의 기록이 쌓이면 그 값으로 바꾼다
function recommend(shots, sens, dpi) {
  const pts = shots.filter(s => s.ratio > 0.5 && s.ratio < 2)
    .map(s => ({ mult: s.mult, x: Math.log(s.mult), y: Math.log(s.ratio) }));
  const sum = (list, f) => list.reduce((a, p) => a + f(p), 0);
  const mx = sum(pts, p => p.x) / pts.length, my = sum(pts, p => p.y) / pts.length;
  const sxx = sum(pts, p => (p.x - mx) ** 2);
  const slope = sum(pts, p => (p.x - mx) * (p.y - my)) / sxx;
  const se = Math.sqrt(sum(pts, p => (p.y - my - slope * (p.x - mx)) ** 2) / (pts.length - 2) / sxx);
  const clear = slope > 3 * se; // 감도를 바꿔도 플릭 위치가 안 변하면 추정할 수 없다

  const multAt = ratio => clear ? Math.exp(mx + (Math.log(ratio) - my) / slope) : 1;
  // low~high: 손에 맞는 범위, fit: 그 가운데 측정값, best: 추천값
  const [low, fit, high] = [0.9, 0.95, 1].map(r => sens * clamp(multAt(r), LEVELS[0], LEVELS.at(-1)));
  // 한 바퀴 20~80cm 밖은 연구에서 성적이 떨어졌다(arXiv:2203.12050)
  const inZone = s => dpi ? clamp(s, cm360(80) / dpi, cm360(20) / dpi) : s;
  const best = inZone(fit);

  return {
    low, fit, high, best, clear,
    keep: low <= sens && sens <= high && inZone(sens) === sens,
    edge: clear && multAt(0.95) !== clamp(multAt(0.95), LEVELS[0], LEVELS.at(-1)),
    zoned: best !== fit,
    ratioAt: mult => Math.exp(my + slope * (Math.log(mult) - mx)),
    points: LEVELS.map(mult => {
      const at = pts.filter(p => p.mult === mult);
      return { mult, n: at.length, ratio: Math.exp(sum(at, p => p.y) / at.length) };
    }),
  };
}

// shots: [{mult, misses, time}]. 감도별 명중률과 맞힐 때까지 걸린 시간(ms, 중앙값). 추천 계산에는 쓰지 않는다
function record(shots) {
  return LEVELS.map(mult => {
    const list = shots.filter(s => s.mult === mult), times = list.map(s => s.time).sort((a, b) => a - b);
    return {
      mult, n: list.length,
      rate: list.length / list.reduce((n, s) => n + 1 + s.misses, 0),
      time: (times[(times.length - 1) >> 1] + times[times.length >> 1]) / 2,
    };
  });
}
