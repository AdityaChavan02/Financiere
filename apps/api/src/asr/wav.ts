/** Reads a WAV file's samples as floats in -1..1: 16-bit and 24-bit integer or 32-bit float, mono or stereo (mixed to mono). */
export function readWav(b: Buffer): { samples: Float32Array; rate: number } {
  if (b.length < 12 || b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") throw new Error("not a WAV file");
  let p = 12;
  let fmt = 1;
  let channels = 1;
  let rate = 16000;
  let bits = 16;
  while (p + 8 <= b.length) {
    const id = b.toString("ascii", p, p + 4);
    const size = b.readUInt32LE(p + 4);
    if (id === "fmt ") {
      fmt = b.readUInt16LE(p + 8);
      channels = b.readUInt16LE(p + 10);
      rate = b.readUInt32LE(p + 12);
      bits = b.readUInt16LE(p + 22);
    } else if (id === "data") {
      const start = p + 8;
      const bytes = Math.min(size, b.length - start);
      const per = bits / 8;
      const frames = Math.floor(bytes / (per * channels));
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) {
          const o = start + (i * channels + c) * per;
          if (fmt === 3 && bits === 32) sum += b.readFloatLE(o);
          else if (bits === 16) sum += b.readInt16LE(o) / 32768;
          else if (bits === 24) sum += b.readIntLE(o, 3) / 8388608;
          else throw new Error(`unsupported WAV: format ${fmt}, ${bits} bits`);
        }
        out[i] = sum / channels;
      }
      return { samples: out, rate };
    }
    p += 8 + size + (size % 2);
  }
  throw new Error("no audio in the WAV file");
}
