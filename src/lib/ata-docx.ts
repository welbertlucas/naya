// Gera o arquivo Word (.docx) da ata no navegador, para baixar e enviar a quem não usa o sistema.
export async function downloadAtaDocx(title: string, content: string, fileName: string) {
  const { Document, HeadingLevel, Packer, Paragraph } = await import("docx");
  const lines = content.split("\n");
  const doc = new Document({
    sections: [{
      children: [
        new Paragraph({ text: title, heading: HeadingLevel.HEADING_1 }),
        new Paragraph({ text: "" }),
        ...lines.map((line) => new Paragraph({ text: line })),
      ],
    }],
  });
  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${fileName}.docx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
