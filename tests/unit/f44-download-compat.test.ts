import { afterEach, describe, expect, it, vi } from "vitest";
import { telegram } from "@/lib/channels/telegram";
import { whatsapp } from "@/lib/channels/whatsapp";

// Regressão da interface: download(auth, fileId, media?) ganhou o 3º parâmetro; Telegram e WhatsApp oficial seguem iguais e ignoram o ref.
const REF = { segredo: "SEGREDO-REF-0001" };
const media = { fileId: "F1", mime: "audio/ogg", ref: REF };
afterEach(() => vi.unstubAllGlobals());

function stub(handler: (url: string) => Response) {
  const urls: string[] = [];
  const bodies: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => { urls.push(url); bodies.push(String(init?.body ?? "")); return handler(url); }));
  return { urls, bodies };
}

describe("download: Telegram e WhatsApp oficial não mudam com o 3º parâmetro", () => {
  it("Telegram: mesmo resultado com e sem media, e o ref não vai a lugar nenhum", async () => {
    const seen = stub((url) => url.includes("getFile")
      ? new Response(JSON.stringify({ ok: true, result: { file_path: "voice/a.oga", file_size: 3 } }), { status: 200 })
      : new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    const auth = { token: "123456:ABCDEF", account: null };
    const a = await telegram.download!(auth, "F1");
    const b = await telegram.download!(auth, "F1", media);
    expect(b).toEqual(a);
    expect(b?.mime).toBe("audio/ogg");
    expect([...b!.data]).toEqual([1, 2, 3]);
    expect([...seen.urls, ...seen.bodies].join(" ")).not.toContain("SEGREDO-REF");
  });
  it("WhatsApp oficial: mesmo resultado com e sem media, e o ref não vai a lugar nenhum", async () => {
    const seen = stub((url) => url.includes("/MEDIA1")
      ? new Response(JSON.stringify({ url: "https://exemplo.invalid/arquivo", mime_type: "audio/ogg; codecs=opus", file_size: 3 }), { status: 200 })
      : new Response(new Uint8Array([4, 5, 6]), { status: 200 }));
    const auth = { token: "EAA-token-de-teste", account: "123456789" };
    const a = await whatsapp.download!(auth, "MEDIA1");
    const b = await whatsapp.download!(auth, "MEDIA1", { ...media, fileId: "MEDIA1" });
    expect(b).toEqual(a);
    expect(b?.mime).toBe("audio/ogg");
    expect([...b!.data]).toEqual([4, 5, 6]);
    expect([...seen.urls, ...seen.bodies].join(" ")).not.toContain("SEGREDO-REF");
  });
});
