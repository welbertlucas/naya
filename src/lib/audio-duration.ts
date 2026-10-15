// Duração do áudio em segundos, lida do próprio arquivo (sem decodificar). Serve para estimar o custo de ouvir (Azure Speech
// to Text cobra por hora de áudio). Aceita os dois formatos que o reconhecimento usa: WAV PCM e OGG/Opus.
// Arquivo ilegível ou formato desconhecido: 0 (o custo fica sem estimativa, nunca inventado).

const ascii = (b: Uint8Array, at: number, s: string) => at >= 0 && at + s.length <= b.length && [...s].every((c, i) => b[at + i] === c.charCodeAt(0));
const u32 = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

function wavSeconds(b: Uint8Array): number {
  if (!ascii(b, 0, "RIFF") || !ascii(b, 8, "WAVE")) return 0;
  let byteRate = 0;
  for (let at = 12; at + 8 <= b.length; ) {
    const size = u32(b, at + 4);
    if (ascii(b, at, "fmt ") && at + 20 <= b.length) byteRate = u32(b, at + 16);
    if (ascii(b, at, "data")) {
      const bytes = Math.min(size, b.length - (at + 8)); // tamanho 0 ou gigante (gravação em fluxo): vale o que há no arquivo
      return byteRate > 0 ? Math.max(0, bytes) / byteRate : 0;
    }
    at += 8 + size + (size % 2);
  }
  return 0;
}

function opusSeconds(b: Uint8Array): number {
  if (!ascii(b, 0, "OggS")) return 0;
  let preSkip = 0;
  for (let i = 0; i + 18 < Math.min(b.length, 512); i++) if (ascii(b, i, "OpusHead")) { preSkip = b[i + 10] | (b[i + 11] << 8); break; }
  for (let i = b.length - 14; i >= 0; i--) {
    if (!ascii(b, i, "OggS")) continue;
    const lo = u32(b, i + 6), hi = u32(b, i + 10);
    if (lo === 0xffffffff && hi === 0xffffffff) return 0; // página sem posição final
    const granule = hi * 2 ** 32 + lo;
    return Math.max(0, granule - preSkip) / 48000; // Opus conta sempre a 48 kHz
  }
  return 0;
}

export function audioSeconds(audio: Uint8Array, mime: string): number {
  const s = mime.includes("wav") ? wavSeconds(audio) : mime.includes("ogg") || mime.includes("opus") ? opusSeconds(audio) : 0;
  return Number.isFinite(s) && s > 0 ? s : 0;
}
