// Botão "Baixar planilha": abre direto no Excel ou no Google Planilhas (Arquivo → Importar).
export function ExportButton({ href, label = "Baixar planilha" }: { href: string; label?: string }) {
  return (
    <a href={href} download className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:border-accent hover:text-accent">
      <span aria-hidden>⬇</span> {label}
    </a>
  );
}
