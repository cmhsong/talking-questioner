// 한국어 텍스트 → Oculus 입모양(viseme) 변환과 오디오 정렬
// TalkingHead에는 한국어 립싱크 모듈이 없어 직접 만든 모듈입니다.

const ONSET = ['kk','kk','nn','DD','DD','RR','PP','PP','PP','SS','SS',null,'CH','CH','CH','kk','DD','PP',null];
const VOWEL = [
  ['aa'],['E'],['I','aa'],['I','E'],['aa'],['E'],['I','aa'],['I','E'],['O'],
  ['U','aa'],['U','E'],['U','E'],['I','O'],['U'],['U','aa'],['U','E'],['U','I'],
  ['I','U'],['I'],['I'],['I']
];
const CODA = [null,'kk','kk','kk','nn','nn','nn','DD','RR','kk','PP','RR','RR','RR','PP','RR',
  'PP','PP','PP','DD','DD','nn','DD','DD','kk','DD','PP','DD'];

const DIGIT = ['영','일','이','삼','사','오','육','칠','팔','구'];
const LATIN = {
  a:'aa', e:'E', i:'I', o:'O', u:'U', y:'I',
  b:'PP', p:'PP', m:'PP', f:'FF', v:'FF', w:'U',
  s:'SS', z:'SS', x:'SS', c:'kk', k:'kk', g:'kk', q:'kk',
  t:'DD', d:'DD', n:'nn', l:'nn', r:'RR', j:'CH', h:null
};
const VOWELS = new Set(['aa','E','I','O','U']);

/** 텍스트를 [{v: viseme, w: 가중치}] 목록으로 바꾼다. */
export function textToUnits(text) {
  const units = [];
  const push = (v, w) => { if (v) units.push({ v, w }); };
  const syllable = (code) => {
    const s = code - 0xAC00;
    push(ONSET[Math.floor(s / 588)], 0.6);
    const vs = VOWEL[Math.floor((s % 588) / 28)];
    if (vs.length === 2) { push(vs[0], 0.5); push(vs[1], 1.0); } else push(vs[0], 1.3);
    push(CODA[s % 28], 0.6);
  };
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code >= 0xAC00 && code <= 0xD7A3) {
      syllable(code);
    } else if (ch >= '0' && ch <= '9') {
      syllable(DIGIT[+ch].codePointAt(0));
    } else {
      const v = LATIN[ch.toLowerCase()];
      if (v) push(v, VOWELS.has(v) ? 1.0 : 0.6);
    }
  }
  return units;
}

/**
 * 입모양을 실제 소리가 나는 구간에 맞춰 배치한다.
 * 음량(RMS)으로 유성 구간을 찾아, 가중치 누적 비율을 유성 시간 누적 비율에 대응시킨다.
 * @return {{visemes:string[], vtimes:number[], vdurations:number[]}} 시간 단위 ms
 */
export function alignToAudio(text, samples, sampleRate) {
  const units = textToUnits(text);
  const out = { visemes: [], vtimes: [], vdurations: [] };
  if (!units.length || !samples.length) return out;

  const hop = Math.max(1, Math.floor(sampleRate / 100)); // 10ms
  const n = Math.floor(samples.length / hop);
  const rms = new Float32Array(n);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = i * hop, e = j + hop; j < e; j++) s += samples[j] * samples[j];
    rms[i] = Math.sqrt(s / hop);
    if (rms[i] > peak) peak = rms[i];
  }
  const thr = Math.max(0.004, peak * 0.08);
  const cum = new Float32Array(n + 1); // 유성 프레임 누적 개수
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + (rms[i] > thr ? 1 : 0);
  const voiced = cum[n];
  if (!voiced) return out;

  // 누적 유성 프레임 수 → 시간(ms)
  let fi = 0;
  const timeAt = (target) => {
    while (fi < n && cum[fi + 1] < target) fi++;
    const inFrame = cum[fi + 1] - cum[fi] > 0 ? (target - cum[fi]) : 0;
    return (fi + Math.min(1, Math.max(0, inFrame))) * 10;
  };

  const total = units.reduce((a, u) => a + u.w, 0);
  let acc = 0;
  for (const u of units) {
    const t0 = timeAt((acc / total) * voiced);
    acc += u.w;
    const t1 = timeAt((acc / total) * voiced);
    out.visemes.push(u.v);
    out.vtimes.push(Math.round(t0));
    out.vdurations.push(Math.round(Math.min(220, Math.max(40, t1 - t0))));
  }
  return out;
}

/** 오디오가 없을 때(브라우저 내장 음성) 일정한 속도로 배치한다. */
export function alignUniform(text, rate = 1) {
  const out = { visemes: [], vtimes: [], vdurations: [], total: 0 };
  let t = 150;
  const per = 105 / rate; // 가중치 1당 ms
  for (const ch of text) {
    const units = textToUnits(ch);
    if (!units.length) {
      if (/[.!?。]/.test(ch)) t += 380 / rate;
      else if (/[,;:\n]/.test(ch)) t += 220 / rate;
      else if (/\s/.test(ch)) t += 40 / rate;
      continue;
    }
    for (const u of units) {
      const d = u.w * per;
      out.visemes.push(u.v);
      out.vtimes.push(Math.round(t));
      out.vdurations.push(Math.round(d));
      t += d;
    }
  }
  out.total = t + 300;
  return out;
}
