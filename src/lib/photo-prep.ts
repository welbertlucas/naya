// Prepara a foto no navegador antes de enviar (sem custo de servidor): corrige a orientação do celular (EXIF),
// reduz para no máximo 2560 px no lado maior (nunca amplia) e recodifica, para a arte não pesar nem sair torta.
import { FORMATS, type FormatKey } from "@/lib/arts";

const MAX_SIDE = 2560;

export type PreparedPhoto = { blob: Blob; type: "image/jpeg" | "image/png"; width: number; height: number; shrunk: boolean };

export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  // imageOrientation "from-image" aplica o EXIF: foto tirada em pé não chega deitada.
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const width = Math.round(bmp.width * k), height = Math.round(bmp.height * k);
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const g = canvas.getContext("2d")!;
  const toBlob = (type: string, q?: number) => new Promise<Blob | null>((res) => canvas.toBlob(res, type, q));
  // PNG continua PNG (pode ter transparência) se ficar leve; senão, JPEG com fundo branco.
  if (file.type === "image/png") {
    g.drawImage(bmp, 0, 0, width, height);
    const png = await toBlob("image/png");
    if (png && png.size <= 3 * 1024 * 1024) { bmp.close(); return { blob: png, type: "image/png", width, height, shrunk: k < 1 }; }
    g.clearRect(0, 0, width, height);
  }
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, width, height);
  g.drawImage(bmp, 0, 0, width, height);
  bmp.close();
  const jpg = await toBlob("image/jpeg", 0.85);
  if (!jpg) throw new Error("Não foi possível preparar a foto.");
  return { blob: jpg, type: "image/jpeg", width, height, shrunk: k < 1 };
}

// Formato da lista que mais se parece com a proporção da foto.
export function closestFormat(width: number, height: number): FormatKey {
  const r = width / height;
  return (Object.keys(FORMATS) as FormatKey[]).reduce((best, f) =>
    Math.abs(Math.log(r / (FORMATS[f].w / FORMATS[f].h))) < Math.abs(Math.log(r / (FORMATS[best].w / FORMATS[best].h))) ? f : best, "feed" as FormatKey);
}
