import { TalkingHead } from 'talkinghead';
import { alignToAudio, alignUniform } from './ko-visemes.js';
import * as tts from './supertonic.js';

const $ = (id) => document.getElementById(id);

// ── 얼굴(아바타) 목록: TalkingHead 저장소의 예시 아바타와 그 권장 설정 ──
const FACES = [
  {
    id: 'man', label: '남성', body: 'M', url: './avatars/avatarsdk.glb',
    retarget: {
      Neck: { z: -0.01, rx: -0.15 }, Neck1: { z: -0.01, rx: -0.15 }, Neck2: { z: -0.01, rx: -0.15 },
      LeftShoulder: { rz: -0.3 }, RightShoulder: { rz: 0.3 },
      scaleToEyesLevel: 1.0, origin: { y: -0.1 },
    },
    baseline: { headRotateX: -0.04, eyeBlinkLeft: 0.05, eyeBlinkRight: 0.05 },
  },
  {
    id: 'woman1', label: '여성 1', body: 'F', url: './avatars/avaturn.glb',
    retarget: {
      Hips: { y: 0.03 }, Spine: { y: 0.02 }, Spine1: { y: 0.02, z: 0.01 },
      Spine2: { y: 0.02, z: 0.01 }, Neck: { z: 0.02, y: 0.01 }, Head: { z: 0.02 },
      LeftShoulder: { rx: -0.5 }, RightShoulder: { rx: -0.5 },
      scaleToHipsLevel: 1.0,
    },
    baseline: { headRotateX: -0.05, eyeBlinkLeft: 0.15, eyeBlinkRight: 0.15 },
  },
  {
    id: 'woman2', label: '여성 2', body: 'F', url: './avatars/mpfb.glb',
    baseline: { headRotateX: -0.01, eyeBlinkLeft: 0.05, eyeBlinkRight: 0.05 },
    modelDynamicBones: [
      { bone: 'Ponytail1', type: 'mix2', stiffness: 100, damping: 4, limits: [null, null, [null, 0.02], null], pivot: true },
      { bone: 'Ponytail2', type: 'mix2', stiffness: 150, damping: 4, limits: [null, null, [null, 0.01], null] },
      { bone: 'Ponytail3', type: 'mix2', stiffness: 200, damping: 4, limits: [null, null, [null, 0.01], null] },
    ],
  },
  { id: 'woman3', label: '여성 3', body: 'F', url: './avatars/brunette.glb' },
];

const MOODS = [
  ['neutral', '기본'], ['happy', '기쁨'], ['angry', '화남'], ['sad', '슬픔'],
  ['fear', '두려움'], ['disgust', '싫음'], ['love', '애정'], ['sleep', '졸림'],
];
const GESTURES = [['handup', '✋ 손들기'], ['index', '☝ 가리키기'], ['shrug', '🤷 갸웃'], ['thumbup', '👍 좋아요']];
const VIEWS = [['head', '얼굴'], ['upper', '상반신'], ['mid', '반신'], ['full', '전신']];

const store = {
  get(k, d) { try { return localStorage.getItem('asker.' + k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('asker.' + k, v); } catch { /* 무시 */ } },
};

let head = null;
let face = FACES.find((f) => f.id === store.get('face', 'woman1')) || FACES[1];
let mood = store.get('mood', 'neutral');
let last = null;      // 마지막으로 만든 대화 { items, key[] }
let busy = false;
let speakingWeb = false;

const status = (msg, cls = '') => { $('status').textContent = msg; $('status').className = 'status ' + cls; };
const progress = (v) => { const p = $('prog'); if (v == null) p.hidden = true; else { p.hidden = false; p.value = v; } };

function chips(container, items, current, onPick) {
  const el = $(container);
  el.textContent = '';
  for (const [value, label] of items) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.textContent = label; b.dataset.value = value;
    if (current !== undefined) b.setAttribute('aria-pressed', String(value === current));
    b.addEventListener('click', () => {
      if (current !== undefined) for (const c of el.children) c.setAttribute('aria-pressed', String(c === b));
      onPick(value);
    });
    el.appendChild(b);
  }
}

// ── 아바타 ──
async function showFace(f) {
  face = f;
  store.set('face', f.id);
  $('loading').hidden = false;
  $('loading').textContent = '얼굴을 불러오는 중…';
  stopAll();
  try {
    await head.showAvatar({
      url: f.url, body: f.body, avatarMood: mood, lipsyncLang: 'ko',
      ...(f.retarget ? { retarget: f.retarget } : {}),
      ...(f.baseline ? { baseline: f.baseline } : {}),
      ...(f.modelDynamicBones ? { modelDynamicBones: f.modelDynamicBones } : {}),
    }, (ev) => {
      if (ev.lengthComputable) $('loading').textContent = `얼굴을 불러오는 중… ${Math.round((ev.loaded / ev.total) * 100)}%`;
    });
    head.setView(store.get('view', 'upper'));
    $('loading').hidden = true;
  } catch (e) {
    console.error(e);
    $('loading').textContent = '얼굴을 불러오지 못했습니다. 새로 고침 해 주세요.';
  }
  fillVoices();
}

// ── 목소리 ──
function fillVoices() {
  const sel = $('voice');
  const engine = $('engine').value;
  sel.textContent = '';
  if (engine === 'hq') {
    const add = (g, name) => {
      const og = document.createElement('optgroup'); og.label = name;
      tts.VOICES[g].forEach((v, i) => og.appendChild(new Option(`${name} ${i + 1}`, v)));
      sel.appendChild(og);
    };
    if (face.body === 'M') { add('M', '남성'); add('F', '여성'); } else { add('F', '여성'); add('M', '남성'); }
    const saved = store.get('voice.' + face.body, '');
    if (saved && [...sel.options].some((o) => o.value === saved)) sel.value = saved;
  } else {
    const voices = (window.speechSynthesis?.getVoices() || []).filter((v) => v.lang.startsWith('ko'));
    if (!voices.length) sel.appendChild(new Option('기기 기본 음성', ''));
    voices.forEach((v) => sel.appendChild(new Option(v.name.replace(/Microsoft |Google /, ''), v.name)));
  }
  $('quality').hidden = engine !== 'hq';
  updateNote();
}

async function updateNote() {
  const engine = $('engine').value;
  const note = $('engineNote');
  if (engine === 'web') {
    note.textContent = '기기에 설치된 음성으로 바로 말합니다. 입 모양은 대략 맞춰지고, 파일 저장은 할 수 없습니다.';
  } else if (await tts.isCached()) {
    note.textContent = '음성 모델이 이 기기에 준비되어 있습니다.';
  } else {
    note.textContent = `처음 한 번 음성 모델(약 ${Math.round(tts.MODEL_BYTES / 1048576)}MB)을 내려받습니다. 이후에는 이 기기에 보관되어 바로 쓸 수 있습니다.`;
  }
  $('save').disabled = !(last && engine === 'hq');
}

// ── 대본 ──
const MOOD_BY_LABEL = Object.fromEntries(MOODS.map(([k, l]) => [l, k]));

/** 한 줄 = 한 번의 말. "(기쁨) 내용 [8]" 형식을 읽는다. */
function parseScript(raw) {
  const items = [];
  for (let line of raw.split('\n')) {
    line = line.trim();
    if (!line) continue;
    let gap = null; let lineMood = null;
    const g = line.match(/\[\s*(\d+(?:\.\d+)?)\s*초?\s*\]\s*$/);
    if (g) { gap = +g[1]; line = line.slice(0, g.index).trim(); }
    const m = line.match(/^\(\s*([가-힣]+)\s*\)\s*/);
    if (m && MOOD_BY_LABEL[m[1]]) { lineMood = MOOD_BY_LABEL[m[1]]; line = line.slice(m[0].length).trim(); }
    if (!line && gap == null) continue;
    items.push({ text: line, mood: lineMood, gap });
  }
  return items;
}

// ── 말하기 ──
const audioCache = new Map();   // 같은 문장·음색·빠르기는 다시 만들지 않는다
let runId = 0;                  // 실행 취소용 번호
let skipWait = null;            // 기다림을 끝내는 함수
let nodTimer = null;

function setBusy(b) {
  busy = b;
  $('speak').disabled = b;
  $('stop').disabled = !b;
  if (!b) { $('next').disabled = true; badge(''); }
}

function showBubble(text) {
  const el = $('bubble');
  if (!text) { el.hidden = true; return; }
  el.textContent = text; el.hidden = false;
}

function badge(text) {
  $('turnBadge').hidden = !text;
  $('turnBadge').textContent = text;
}

function stopAll() {
  runId++;
  clearTimeout(nodTimer);
  if (skipWait) { const f = skipWait; skipWait = null; f(); }
  if (!head) return;
  try { head.stopSpeaking(); } catch { /* 무시 */ }
  if (speakingWeb) { speakingWeb = false; speechSynthesis.cancel(); }
  showBubble('');
  progress(null);
  setBusy(false);
}

/** 합성된 음성을 입모양과 함께 재생하고, 끝나면 resolve */
function play(audio) {
  return new Promise((resolve) => {
    const ctx = head.audioCtx;
    ctx.resume?.();
    const buf = ctx.createBuffer(1, audio.samples.length, audio.sampleRate);
    buf.copyToChannel(audio.samples, 0);
    const v = alignToAudio(audio.text, audio.samples, audio.sampleRate);
    const ms = (audio.samples.length / audio.sampleRate) * 1000;
    head.makeEyeContact(Math.min(8000, ms));
    head.speakAudio({ audio: buf, words: [], wtimes: [], wdurations: [], ...v });
    head.speakMarker(resolve);
    // stopSpeaking()으로 끊기면 marker가 불리지 않으므로 시간으로도 끝낸다
    const id = runId;
    const tick = () => { if (id !== runId) resolve(); else setTimeout(tick, 200); };
    tick();
  });
}

/** 기기 내장 음성으로 말하고, 끝나면 resolve */
function playWeb(text) {
  return new Promise((resolve) => {
    const rate = +$('speed').value;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ko-KR'; u.rate = rate;
    const voice = speechSynthesis.getVoices().find((v) => v.name === $('voice').value);
    if (voice) u.voice = voice;
    u.pitch = face.body === 'M' ? 0.6 : 1.05;
    const v = alignUniform(text, rate);
    u.onstart = () => {
      const ctx = head.audioCtx;
      const silent = ctx.createBuffer(1, Math.max(1, Math.ceil((v.total / 1000) * 8000)), 8000);
      head.makeEyeContact(Math.min(8000, v.total));
      head.speakAudio({ audio: silent, words: [], wtimes: [], wdurations: [], visemes: v.visemes, vtimes: v.vtimes, vdurations: v.vdurations });
    };
    const done = () => {
      if (speakingWeb) { speakingWeb = false; try { head.stopSpeaking(); } catch { /* 무시 */ } }
      resolve();
    };
    u.onend = done; u.onerror = done;
    head.audioCtx.resume?.();
    speechSynthesis.cancel();
    speakingWeb = true;
    speechSynthesis.speak(u);
  });
}

/** 진행자 차례: 듣는 것처럼 눈을 맞추고 가끔 끄덕이며 기다린다. seconds가 null이면 넘길 때까지. */
function waitTurn(seconds, id) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    let timer = null;
    const finish = () => {
      clearInterval(timer); clearTimeout(nodTimer);
      skipWait = null; $('next').disabled = true; badge('');
      resolve();
    };
    skipWait = finish;
    $('next').disabled = false;
    const nod = () => {
      if (id !== runId) return;
      try { head.makeEyeContact(2500); if (Math.random() < 0.7) head.playGesture('yes', 1.5); } catch { /* 무시 */ }
      nodTimer = setTimeout(nod, 2200 + Math.random() * 2600);
    };
    nodTimer = setTimeout(nod, 900 + Math.random() * 900);
    const show = () => {
      if (id !== runId) { finish(); return; }
      if (seconds == null) { badge('진행자 차례 · 스페이스로 다음 말'); return; }
      const left = seconds - (performance.now() - t0) / 1000;
      if (left <= 0) { finish(); return; }
      badge(`진행자 차례 · ${Math.ceil(left)}초 뒤 다음 말`);
    };
    show();
    if (skipWait) timer = setInterval(show, 100);
  });
}

/** i번째 줄 뒤에 기다릴 시간(초). 0이면 기다리지 않고, null이면 넘길 때까지 기다린다. */
function gapAfter(items, i, defGap, manual) {
  const it = items[i];
  if (!it.text) return it.gap || 0;                 // 말없이 기다리는 줄
  if (i === items.length - 1) return 0;
  if (it.gap != null) return it.gap;                // 줄마다 정한 간격
  if (!items[i + 1].text) return 0;                 // 바로 뒤가 기다리는 줄이면 그 줄에 맡긴다
  return manual ? null : defGap;
}

const cacheKey = (text) => [text, $('voice').value, $('quality').value, $('speed').value].join('|');

/** 고품질 음성: 대본 전체를 미리 만들어 둔다 (간격이 정확하게 지켜지도록) */
async function prepare(items, id) {
  const todo = items.filter((it) => it.text && !audioCache.has(cacheKey(it.text)));
  if (!todo.length) return true;
  $('stop').disabled = true;
  await tts.load((got, total, label) => {
    progress(got / total);
    status(`${label} · ${Math.round(got / 1048576)} / ${Math.round(total / 1048576)}MB`);
  });
  $('stop').disabled = false;
  for (let i = 0; i < todo.length; i++) {
    if (id !== runId) return false;
    status(`목소리를 만드는 중… (${i + 1}/${todo.length})`);
    progress(0);
    const key = cacheKey(todo[i].text);
    const { samples, sampleRate } = await tts.synthesize(todo[i].text, {
      voice: $('voice').value, steps: +$('quality').value, speed: +$('speed').value,
      onProgress: (d, t) => progress(d / t),
    });
    audioCache.set(key, { samples, sampleRate, text: todo[i].text });
  }
  progress(null);
  return id === runId;
}

async function runScript() {
  if (busy) return;
  const items = parseScript($('text').value);
  if (!items.some((it) => it.text)) { status('말할 내용을 먼저 입력해 주세요.', 'err'); $('text').focus(); return; }
  store.set('text', $('text').value);
  const hq = $('engine').value === 'hq';
  if (!hq && !window.speechSynthesis) { status('이 브라우저는 내장 음성을 지원하지 않습니다.', 'err'); return; }
  const id = ++runId;
  setBusy(true);
  head.audioCtx.resume?.();
  try {
    if (hq) {
      if (!(await prepare(items, id))) return;
      last = { items, key: items.map((it) => cacheKey(it.text)) };
      $('save').disabled = false;
      updateNote();
    }
    const manual = $('turn').value === 'manual';
    const defGap = Math.max(0, +$('gap').value || 0);
    const spoken = items.filter((it) => it.text).length;
    let n = 0;
    for (let i = 0; i < items.length; i++) {
      if (id !== runId) return;
      const it = items[i];
      if (it.text) {
        n++;
        status(`말하는 중… (${n}/${spoken})`);
        head.setMood(it.mood || mood);
        showBubble(it.text);
        if (hq) await play(audioCache.get(cacheKey(it.text))); else await playWeb(it.text);
        if (id !== runId) return;
        showBubble('');
        if (it.mood) head.setMood(mood);
      }
      const gap = gapAfter(items, i, defGap, manual);
      if (gap !== 0) {
        status('진행자 차례 (듣는 중)');
        await waitTurn(gap, id);
      }
    }
    if (id === runId) { setBusy(false); status('대화를 마쳤습니다.', 'ok'); }
  } catch (e) {
    console.error(e);
    if (id === runId) {
      stopAll();
      status(`목소리를 만들지 못했습니다: ${e.message || e}. '빠른 음성'으로 바꿔 보세요.`, 'err');
    }
  }
}

/** 마지막으로 만든 대화를 간격(무음)까지 넣어 WAV 하나로 저장 */
function onSave() {
  if (!last) return;
  const defGap = Math.max(0, +$('gap').value || 0);
  const parts = [];
  let sr = 44100;
  last.items.forEach((it, i) => {
    const a = it.text ? audioCache.get(last.key[i]) : null;
    if (it.text && !a) return;
    if (a) { sr = a.sampleRate; parts.push(a.samples); }
    const gap = gapAfter(last.items, i, defGap, false);
    if (gap > 0) parts.push(Math.round(gap * sr));
  });
  const total = parts.reduce((s, p) => s + (typeof p === 'number' ? p : p.length), 0);
  const samples = new Float32Array(total);
  let off = 0;
  for (const p of parts) { if (typeof p === 'number') off += p; else { samples.set(p, off); off += p.length; } }
  const blob = tts.toWavBlob(samples, sr);
  const d = new Date();
  const p2 = (x) => String(x).padStart(2, '0');
  const name = `질문자_목소리_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}.wav`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  status(`저장했습니다: ${name} (${(total / sr).toFixed(1)}초)`, 'ok');
}

// ── 시작 ──
function init() {
  head = new TalkingHead($('avatar'), {
    ttsEndpoint: '', lipsyncModules: [], lipsyncLang: 'ko',
    cameraView: store.get('view', 'upper'), avatarMood: mood,
    modelPixelRatio: Math.min(2, window.devicePixelRatio || 1),
    avatarIdleEyeContact: 0.3, avatarSpeakingEyeContact: 0.7,
  });
  window.__head = head;

  chips('faces', FACES.map((f) => [f.id, f.label]), face.id, (id) => showFace(FACES.find((f) => f.id === id)));
  chips('moods', MOODS, mood, (m) => { mood = m; store.set('mood', m); head.setMood(m); });
  chips('gestures', GESTURES, undefined, (g) => head.playGesture(g, 3));
  chips('views', VIEWS, store.get('view', 'upper'), (v) => { store.set('view', v); head.setView(v); });

  const savedText = store.get('text', '');
  if (savedText) $('text').value = savedText;
  $('engine').value = store.get('engine', 'hq');
  $('speed').value = store.get('speed', '1.05');
  $('speedVal').textContent = (+$('speed').value).toFixed(2);

  $('engine').addEventListener('change', () => { store.set('engine', $('engine').value); fillVoices(); });
  $('voice').addEventListener('change', () => { if ($('engine').value === 'hq') store.set('voice.' + face.body, $('voice').value); });
  $('speed').addEventListener('input', () => { $('speedVal').textContent = (+$('speed').value).toFixed(2); store.set('speed', $('speed').value); });
  $('speak').addEventListener('click', runScript);
  $('next').addEventListener('click', () => skipWait?.());
  $('stop').addEventListener('click', () => { stopAll(); status('멈췄습니다.'); });
  $('save').addEventListener('click', onSave);
  $('text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) runScript(); });
  $('turn').value = store.get('turn', 'auto');
  $('gap').value = store.get('gap', '5');
  $('turn').addEventListener('change', () => store.set('turn', $('turn').value));
  $('gap').addEventListener('change', () => store.set('gap', $('gap').value));
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || !skipWait) return;
    if (/^(TEXTAREA|INPUT|SELECT)$/.test(document.activeElement?.tagName)) return;
    e.preventDefault();
    skipWait();
  });
  window.speechSynthesis?.addEventListener?.('voiceschanged', () => { if ($('engine').value === 'web') fillVoices(); });

  // 눈동자·고개가 포인터를 따라간다
  $('follow').checked = store.get('follow', '1') === '1';
  $('follow').addEventListener('change', () => store.set('follow', $('follow').checked ? '1' : '0'));
  let lastLook = 0;
  window.addEventListener('pointermove', (e) => {
    if (!$('follow').checked || !head.armature) return;
    const now = performance.now();
    if (now - lastLook < 120) return;
    lastLook = now;
    try { head.lookAt(e.clientX, e.clientY, 700); } catch { /* 아바타 교체 중 */ }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') head.start(); else head.stop();
  });

  showFace(face);
}

init();
