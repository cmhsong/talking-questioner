// 브라우저 안에서 도는 음성 합성 (Supertonic 2, ONNX)
// supertone-oss-archive/supertonic 의 web/helper.js (MIT)를 바탕으로 줄여 옮긴 것입니다.
// 모델 가중치는 Hugging Face에서 처음 한 번 내려받아 브라우저에 보관합니다 (OpenRAIL-M).

const ORT_VERSION = '1.31.1';
const ORT_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
const HF = 'https://huggingface.co/supertone-oss-archive/supertonic-2/resolve/main';
const CACHE = 'supertonic-2-v1';

const MODELS = [
  ['duration_predictor.onnx', 1521526],
  ['text_encoder.onnx', 27431318],
  ['vector_estimator.onnx', 132471364],
  ['vocoder.onnx', 101405066],
];
export const MODEL_BYTES = MODELS.reduce((a, m) => a + m[1], 0);
export const VOICES = {
  F: ['F1', 'F2', 'F3', 'F4', 'F5'],
  M: ['M1', 'M2', 'M3', 'M4', 'M5'],
};

let ort = null;
let state = null;        // { cfgs, indexer, sessions, provider }
let loading = null;
const styles = new Map();

async function openCache() {
  try { return await caches.open(CACHE); } catch { return null; }
}

async function fetchCached(url, onBytes) {
  const cache = await openCache();
  if (cache) {
    const hit = await cache.match(url);
    if (hit) {
      const buf = await hit.arrayBuffer();
      onBytes?.(buf.byteLength);
      return buf;
    }
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`내려받기 실패 (${res.status}): ${url.split('/').pop()}`);
  const reader = res.body.getReader();
  const chunks = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    onBytes?.(value.byteLength);
  }
  const blob = new Blob(chunks);
  if (cache) {
    try { await cache.put(url, new Response(blob)); } catch { /* 저장 공간 부족: 보관 없이 계속 */ }
  }
  return await blob.arrayBuffer();
}

export async function isCached() {
  const cache = await openCache();
  if (!cache) return false;
  for (const [name] of MODELS) {
    if (!(await cache.match(`${HF}/onnx/${name}`))) return false;
  }
  return true;
}

async function loadBuffers(onBytes) {
  const buffers = [];
  for (const [name] of MODELS) buffers.push(await fetchCached(`${HF}/onnx/${name}`, onBytes));
  return buffers;
}

async function createSessions(buffers, provider) {
  const sessions = [];
  for (const buf of buffers) {
    sessions.push(await ort.InferenceSession.create(new Uint8Array(buf), {
      executionProviders: [provider],
      graphOptimizationLevel: 'all',
    }));
  }
  return sessions;
}

/**
 * 모델을 준비한다. onProgress(받은 바이트, 전체 바이트, 단계 설명)
 */
export function load(onProgress) {
  if (state) return Promise.resolve(state);
  if (loading) return loading;
  loading = (async () => {
    onProgress?.(0, MODEL_BYTES, '음성 엔진 불러오는 중');
    ort = await import(`${ORT_BASE}ort.webgpu.min.mjs`);
    ort.env.wasm.wasmPaths = ORT_BASE;
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

    const cfgs = await (await fetch(`${HF}/onnx/tts.json`)).json();
    const indexer = await (await fetch(`${HF}/onnx/unicode_indexer.json`)).json();

    let got = 0;
    const buffers = await loadBuffers((b) => {
      got += b;
      onProgress?.(Math.min(got, MODEL_BYTES), MODEL_BYTES, '음성 모델 내려받는 중');
    });

    onProgress?.(MODEL_BYTES, MODEL_BYTES, '음성 모델 준비 중');
    let provider = 'wasm';
    let sessions = null;
    if (navigator.gpu) {
      try {
        sessions = await createSessions(buffers, 'webgpu');
        provider = 'webgpu';
      } catch (e) {
        console.warn('WebGPU를 쓸 수 없어 WASM으로 전환합니다.', e);
      }
    }
    if (!sessions) sessions = await createSessions(buffers, 'wasm');
    state = { cfgs, indexer, sessions, provider };
    return state;
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

async function loadStyle(name) {
  if (styles.has(name)) return styles.get(name);
  const buf = await fetchCached(`${HF}/voice_styles/${name}.json`);
  const j = JSON.parse(new TextDecoder().decode(buf));
  const tensor = (s) => new ort.Tensor('float32', Float32Array.from(s.data.flat(Infinity)), s.dims);
  const style = { ttl: tensor(j.style_ttl), dp: tensor(j.style_dp) };
  styles.set(name, style);
  return style;
}

function preprocess(text, lang) {
  text = text.normalize('NFKD');
  text = text.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]+/gu, '');
  const rep = { '–': '-', '‑': '-', '—': '-', '_': ' ', '\u201C': '"', '\u201D': '"', '\u2018': "'", '\u2019': "'",
    '´': "'", '`': "'", '[': ' ', ']': ' ', '|': ' ', '/': ' ', '#': ' ', '→': ' ', '←': ' ' };
  for (const [k, v] of Object.entries(rep)) text = text.replaceAll(k, v);
  text = text.replace(/[♥☆♡©\\]/g, '').replaceAll('@', ' at ');
  text = text.replace(/ ([,.!?;:'])/g, '$1');
  text = text.replace(/"{2,}/g, '"').replace(/'{2,}/g, "'");
  text = text.replace(/\s+/g, ' ').trim();
  if (!/[.!?;:,'"')\]}…。」』】〉》›»]$/.test(text)) text += '.';
  return `<${lang}>${text}</${lang}>`;
}

function chunkText(text, maxLen) {
  const chunks = [];
  for (const para of text.trim().split(/\n\s*\n+/)) {
    const sentences = para.trim().split(/(?<=[.!?。])\s+/);
    let cur = '';
    for (let s of sentences) {
      s = s.trim();
      if (!s) continue;
      // 한 문장이 너무 길면 쉼표·공백에서 더 나눈다
      while (s.length > maxLen) {
        let cut = s.lastIndexOf(',', maxLen);
        if (cut < maxLen * 0.4) cut = s.lastIndexOf(' ', maxLen);
        if (cut < maxLen * 0.4) cut = maxLen;
        if (cur) { chunks.push(cur); cur = ''; }
        chunks.push(s.slice(0, cut + 1).trim());
        s = s.slice(cut + 1).trim();
      }
      if (cur.length + s.length + 1 <= maxLen) cur += (cur ? ' ' : '') + s;
      else { if (cur) chunks.push(cur); cur = s; }
    }
    if (cur) chunks.push(cur);
  }
  return chunks;
}

async function inferOne(text, lang, style, steps, speed, onStep) {
  const { cfgs, indexer, sessions } = state;
  const [dp, enc, est, voc] = sessions;
  const proc = preprocess(text, lang);
  const len = proc.length;

  const ids = new BigInt64Array(len);
  for (let i = 0; i < len; i++) {
    const cp = proc.codePointAt(i);
    ids[i] = BigInt(cp < indexer.length ? indexer[cp] : -1);
  }
  const textIds = new ort.Tensor('int64', ids, [1, len]);
  const textMask = new ort.Tensor('float32', new Float32Array(len).fill(1), [1, 1, len]);

  const dpOut = await dp.run({ text_ids: textIds, style_dp: style.dp, text_mask: textMask });
  const duration = dpOut.duration.data[0] / speed;

  const encOut = await enc.run({ text_ids: textIds, style_ttl: style.ttl, text_mask: textMask });
  const textEmb = encOut.text_emb;

  const sr = cfgs.ae.sample_rate;
  const chunk = cfgs.ae.base_chunk_size * cfgs.ttl.chunk_compress_factor;
  const dim = cfgs.ttl.latent_dim * cfgs.ttl.chunk_compress_factor;
  const wavLen = Math.floor(duration * sr);
  const latLen = Math.floor((wavLen + chunk - 1) / chunk);

  let xt = new Float32Array(dim * latLen);
  for (let i = 0; i < xt.length; i++) {
    const u1 = Math.max(1e-4, Math.random());
    xt[i] = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * Math.random());
  }
  const latentMask = new ort.Tensor('float32', new Float32Array(latLen).fill(1), [1, 1, latLen]);
  const totalStep = new ort.Tensor('float32', Float32Array.of(steps), [1]);

  for (let step = 0; step < steps; step++) {
    const out = await est.run({
      noisy_latent: new ort.Tensor('float32', xt, [1, dim, latLen]),
      text_emb: textEmb,
      style_ttl: style.ttl,
      latent_mask: latentMask,
      text_mask: textMask,
      current_step: new ort.Tensor('float32', Float32Array.of(step), [1]),
      total_step: totalStep,
    });
    xt = Float32Array.from(out.denoised_latent.data);
    onStep?.();
  }

  const vocOut = await voc.run({ latent: new ort.Tensor('float32', xt, [1, dim, latLen]) });
  const wav = Float32Array.from(vocOut.wav_tts.data);
  return wav.subarray(0, Math.min(wav.length, wavLen));
}

/**
 * 텍스트를 음성으로 합성한다.
 * @return {{samples: Float32Array, sampleRate: number}}
 */
export async function synthesize(text, { voice = 'F1', steps = 5, speed = 1.05, onProgress } = {}) {
  await load();
  const lang = /[\u3131-\u318E\uAC00-\uD7A3]/.test(text) ? 'ko' : 'en';
  const chunks = chunkText(text, lang === 'ko' ? 120 : 300);
  if (!chunks.length) throw new Error('읽을 내용이 없습니다.');

  const run = async () => {
    const style = await loadStyle(voice);
    const sr = state.cfgs.ae.sample_rate;
    const gap = new Float32Array(Math.floor(0.3 * sr));
    const parts = [];
    const totalSteps = chunks.length * steps;
    let done = 0;
    for (let i = 0; i < chunks.length; i++) {
      if (i) parts.push(gap);
      parts.push(await inferOne(chunks[i], lang, style, steps, speed, () => onProgress?.(++done, totalSteps)));
    }
    const samples = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
    let off = 0;
    for (const p of parts) { samples.set(p, off); off += p.length; }
    return { samples, sampleRate: sr };
  };

  try {
    return await run();
  } catch (e) {
    // WebGPU 실행이 실패하면 WASM으로 한 번 더 시도한다
    if (state.provider !== 'webgpu') throw e;
    console.warn('WebGPU 합성 실패, WASM으로 다시 시도합니다.', e);
    state.sessions = await createSessions(await loadBuffers(), 'wasm');
    state.provider = 'wasm';
    styles.clear();
    return await run();
  }
}

export function provider() {
  return state?.provider || null;
}

/** Float32 PCM → 16비트 모노 WAV Blob */
export function toWavBlob(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buffer);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}
