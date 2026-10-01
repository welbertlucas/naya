import "server-only";
import QRCode from "qrcode";

// QR Code da pesquisa: gerado localmente (sem API externa, sem custo), como PNG em data URL pro painel e
// como SVG pro material de divulicação (escala sem perder nitidez na impressão).
export async function qrDataUrl(url: string): Promise<string> {
  return QRCode.toDataURL(url, { margin: 1, width: 480, errorCorrectionLevel: "M" });
}

export async function qrSvg(url: string): Promise<string> {
  return QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
}
