/**
 * The audio front-end of IndicConformer, in TypeScript (prompt C1): 16 kHz samples in, the 80-band normalised log-mel features the
 * encoder expects out. It reproduces the model's own preprocessor (NeMo's AudioToMelSpectrogramPreprocessor, exported as
 * TorchScript): pre-emphasis 0.97, reflect-pad 256 each side, a 512-point FFT of a 400-sample Hann window every 160 samples,
 * power spectrum, a Slaney mel filterbank, ln(x + 2^-24), then per-band mean and standard deviation over the phrase.
 * `test/asr-features.test.ts` checks it against the original on a fixed signal.
 */
export const SAMPLE_RATE = 16_000;
export const HOP = 160;
export const N_FFT = 512;
export const WIN = 400;
export const N_MELS = 80;
const BINS = N_FFT / 2 + 1;
const PREEMPH = 0.97;
const LOG_GUARD = 2 ** -24;
const STD_GUARD = 1e-5;

/** Hann window of `n` samples, symmetric (the model's window is not periodic). */
function hann(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  return w;
}

const hzToMel = (f: number) => (f < 1000 ? f / (200 / 3) : 15 + Math.log(f / 1000) / (Math.log(6.4) / 27));
const melToHz = (m: number) => (m < 15 ? m * (200 / 3) : 1000 * Math.exp((Math.log(6.4) / 27) * (m - 15)));

/** Slaney-scale triangular mel filters, area-normalised: [BINS][N_MELS], as librosa builds them. */
function melFilters(): Float64Array[] {
  const lo = hzToMel(0);
  const hi = hzToMel(SAMPLE_RATE / 2);
  const hz = Array.from({ length: N_MELS + 2 }, (_, i) => melToHz(lo + ((hi - lo) * i) / (N_MELS + 1)));
  const out = Array.from({ length: BINS }, () => new Float64Array(N_MELS));
  for (let m = 0; m < N_MELS; m++) {
    const [a, b, c] = [hz[m] as number, hz[m + 1] as number, hz[m + 2] as number];
    for (let k = 0; k < BINS; k++) {
      const f = (k * SAMPLE_RATE) / N_FFT;
      const w = Math.max(0, Math.min((f - a) / (b - a), (c - f) / (c - b)));
      (out[k] as Float64Array)[m] = (w * 2) / (c - a);
    }
  }
  return out;
}

const WINDOW = hann(WIN);
const MEL = melFilters();
const COS = new Float64Array(N_FFT / 2);
const SIN = new Float64Array(N_FFT / 2);
for (let i = 0; i < N_FFT / 2; i++) {
  COS[i] = Math.cos((2 * Math.PI * i) / N_FFT);
  SIN[i] = -Math.sin((2 * Math.PI * i) / N_FFT);
}
const REV = new Uint16Array(N_FFT);
for (let i = 0; i < N_FFT; i++) {
  let r = 0;
  for (let b = 0; b < 9; b++) if (i & (1 << b)) r |= 1 << (8 - b);
  REV[i] = r;
}

/** In-place radix-2 FFT of N_FFT points. */
function fft(re: Float64Array, im: Float64Array): void {
  for (let i = 0; i < N_FFT; i++) {
    const j = REV[i] as number;
    if (j > i) {
      [re[i], re[j]] = [re[j] as number, re[i] as number];
      [im[i], im[j]] = [im[j] as number, im[i] as number];
    }
  }
  for (let size = 2; size <= N_FFT; size <<= 1) {
    const half = size >> 1;
    const step = N_FFT / size;
    for (let start = 0; start < N_FFT; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = COS[k * step] as number;
        const wi = SIN[k * step] as number;
        const a = start + k;
        const b = a + half;
        const tr = (re[b] as number) * wr - (im[b] as number) * wi;
        const ti = (re[b] as number) * wi + (im[b] as number) * wr;
        re[b] = (re[a] as number) - tr;
        im[b] = (im[a] as number) - ti;
        re[a] = (re[a] as number) + tr;
        im[a] = (im[a] as number) + ti;
      }
    }
  }
}

export interface Features {
  /** [N_MELS][frames], row-major: the layout the encoder's `audio_signal` input takes (with a batch of one in front). */
  data: Float32Array;
  frames: number;
}

/** Features of a phrase; null when it is too short for the front-end (under about 17 ms). */
export function logMelFeatures(samples: Float32Array): Features | null {
  const n = samples.length;
  if (n <= N_FFT / 2) return null;
  // pre-emphasis, then reflect-padding by half a window on each side
  const y = new Float64Array(n);
  y[0] = samples[0] as number;
  for (let i = 1; i < n; i++) y[i] = (samples[i] as number) - PREEMPH * (samples[i - 1] as number);
  const pad = N_FFT / 2;
  const padded = new Float64Array(n + 2 * pad);
  padded.set(y, pad);
  for (let i = 1; i <= pad; i++) {
    padded[pad - i] = y[i] as number;
    padded[pad + n - 1 + i] = y[n - 1 - i] as number;
  }
  const frames = Math.floor(n / HOP) + 1;
  const feat = new Float64Array(N_MELS * frames);
  const re = new Float64Array(N_FFT);
  const im = new Float64Array(N_FFT);
  const power = new Float64Array(BINS);
  const offset = (N_FFT - WIN) / 2;
  for (let t = 0; t < frames; t++) {
    re.fill(0);
    im.fill(0);
    const base = t * HOP;
    for (let k = 0; k < WIN; k++) re[offset + k] = (padded[base + offset + k] as number) * (WINDOW[k] as number);
    fft(re, im);
    for (let k = 0; k < BINS; k++) power[k] = (re[k] as number) ** 2 + (im[k] as number) ** 2;
    for (let m = 0; m < N_MELS; m++) {
      let s = 0;
      for (let k = 0; k < BINS; k++) s += (power[k] as number) * ((MEL[k] as Float64Array)[m] as number);
      feat[m * frames + t] = Math.log(s + LOG_GUARD);
    }
  }
  // each band: subtract its mean over the phrase and divide by its standard deviation
  const out = new Float32Array(N_MELS * frames);
  for (let m = 0; m < N_MELS; m++) {
    let mean = 0;
    for (let t = 0; t < frames; t++) mean += feat[m * frames + t] as number;
    mean /= frames;
    let v = 0;
    for (let t = 0; t < frames; t++) v += ((feat[m * frames + t] as number) - mean) ** 2;
    const std = Math.sqrt(Math.max(v / Math.max(1, frames - 1), 5.9604644775390625e-8));
    for (let t = 0; t < frames; t++) out[m * frames + t] = ((feat[m * frames + t] as number) - mean) / (std + STD_GUARD);
  }
  return { data: out, frames };
}
