import { describe, expect, it } from "vitest";
import { audioSeconds } from "@/lib/audio-duration";
import { sttCostMicros } from "@/lib/platform-cost";

function wav(seconds: number, opts: { dataSize?: number } = {}) {
  const rate = 32000, bytes = seconds * rate;
  const b = new Uint8Array(44 + bytes);
  const v = new DataView(b.buffer);
  b.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0); v.setUint32(4, 36 + bytes, true);
  b.set([..."WAVEfmt "].map((c) => c.charCodeAt(0)), 8); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, rate, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  b.set([..."data"].map((c) => c.charCodeAt(0)), 36); v.setUint32(40, opts.dataSize ?? bytes, true);
  return b;
}
function ogg(granule: number, preSkip = 312) {
  const head = new Uint8Array(47 + 14 + 8);
  head.set([..."OggS"].map((c) => c.charCodeAt(0)), 0);
  head.set([..."OpusHead"].map((c) => c.charCodeAt(0)), 28);
  head[38] = preSkip & 255; head[39] = preSkip >> 8;
  const last = 47 + 0;
  head.set([..."OggS"].map((c) => c.charCodeAt(0)), last + 8);
  const v = new DataView(head.buffer);
  v.setUint32(last + 8 + 6, granule % 2 ** 32, true); v.setUint32(last + 8 + 10, Math.floor(granule / 2 ** 32), true);
  return head;
}

describe("duração do áudio", () => {
  it("WAV 16 kHz mono: segundos exatos", () => {
    expect(audioSeconds(wav(3), "audio/wav")).toBe(3);
    expect(audioSeconds(wav(0.5), "audio/x-wav")).toBe(0.5);
  });
  it("WAV com tamanho zero ou gigante (fluxo) usa o que há no arquivo", () => {
    expect(audioSeconds(wav(2, { dataSize: 0xffffffff }), "audio/wav")).toBe(2);
  });
  it("OGG/Opus: posição final menos o pré-corte, a 48 kHz", () => {
    expect(audioSeconds(ogg(48000 * 4 + 312), "audio/ogg; codecs=opus")).toBe(4);
  });
  it("lixo, vazio, formato desconhecido ou posição inválida: 0", () => {
    expect(audioSeconds(new Uint8Array(0), "audio/wav")).toBe(0);
    expect(audioSeconds(new Uint8Array([1, 2, 3, 4, 5]), "audio/ogg")).toBe(0);
    expect(audioSeconds(wav(2), "audio/mpeg")).toBe(0);
    expect(audioSeconds(ogg(2 ** 53), "audio/ogg")).toBeGreaterThanOrEqual(0);
  });
  it("custo de ouvir: US$ 1 por hora de áudio", () => {
    expect(sttCostMicros(3600)).toBe(1_000_000);
    expect(sttCostMicros(10)).toBe(2778);
    expect(sttCostMicros(0)).toBe(0);
    expect(sttCostMicros(NaN)).toBe(0);
  });
});
