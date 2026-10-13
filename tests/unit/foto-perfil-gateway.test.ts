import { describe, expect, it } from "vitest";
import { evolutionDriver } from "@/lib/gateway/evolution";

const access = { baseUrl: "http://127.0.0.1:8080/", instance: "ensaio2", token: "token-da-instancia-de-teste-0002" };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

function fake(photoUrl: unknown, photo: Response | null = new Response(JPEG, { headers: { "content-type": "image/jpeg" } })) {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    if (url.includes("/chat/fetchProfilePictureUrl/")) return new Response(JSON.stringify({ profilePictureUrl: photoUrl }));
    if (!photo) throw new Error("falha de rede");
    return photo;
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("foto de perfil pelo gateway", () => {
  it("baixa a foto da URL do WhatsApp", async () => {
    const { f, calls } = fake("https://pps.whatsapp.net/v/t61/foto.jpg");
    const r = await evolutionDriver.profilePicture(access, "5511999990000", f);
    expect(r?.mime).toBe("image/jpeg");
    expect(r?.data.byteLength).toBe(JPEG.byteLength);
    expect(calls[0]).toContain("/chat/fetchProfilePictureUrl/ensaio2");
  });
  it("não segue URL que não seja https de um host do WhatsApp/Meta", async () => {
    for (const u of ["http://pps.whatsapp.net/x.jpg", "https://evil.example.com/x.jpg", "https://pps.whatsapp.net.evil.com/x.jpg", "https://user:pw@pps.whatsapp.net/x.jpg", "ftp://pps.whatsapp.net/x", "lixo", 5, null]) {
      const { f, calls } = fake(u);
      expect(await evolutionDriver.profilePicture(access, "5511999990000", f)).toBeNull();
      expect(calls).toHaveLength(1); // só a consulta ao gateway: o arquivo nunca é baixado
    }
  });
  it("sem foto: arquivo grande demais, não-imagem, erro de rede ou credencial inválida", async () => {
    const big = new Response(new Uint8Array(1048577), { headers: { "content-type": "image/jpeg" } });
    expect(await evolutionDriver.profilePicture(access, "55", fake("https://pps.whatsapp.net/a.jpg", big).f)).toBeNull();
    expect(await evolutionDriver.profilePicture(access, "55", fake("https://pps.whatsapp.net/a.jpg", new Response("<html>", { headers: { "content-type": "text/html" } })).f)).toBeNull();
    expect(await evolutionDriver.profilePicture(access, "55", fake("https://pps.whatsapp.net/a.jpg", null).f)).toBeNull();
    expect(await evolutionDriver.profilePicture({ ...access, token: "curto" }, "55", fake("https://pps.whatsapp.net/a.jpg").f)).toBeNull();
  });
});
