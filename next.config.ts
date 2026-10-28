import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Endereços antigos continuam funcionando depois das mudanças de menu.
  redirects() {
    return [
      { source: "/c/:slug/resumo", destination: "/c/:slug/configuracoes/resumo", permanent: false },
      { source: "/c/:slug/clientes/:path*", destination: "/c/:slug/contatos/:path*", permanent: false },
      { source: "/c/:slug/indicacoes/:path*", destination: "/c/:slug/campanhas/indicacoes/:path*", permanent: false },
      { source: "/c/:slug/configuracoes/email/:path*", destination: "/c/:slug/campanhas/email-marketing/:path*", permanent: false }, // E-mail saiu de Configurações para Marketing Digital
      { source: "/c/:slug/campanhas/cobrancas", destination: "/c/:slug/maquinas/cobrancas", permanent: false }, // Cobranças saiu de Marketing Digital para Máquinas
      { source: "/c/:slug/automacoes/:path*", destination: "/c/:slug/maquinas/:path*", permanent: false },
    ];
  },
  // As artes e o pôster leem as fontes de public/fonts em tempo de execução: o rastreio precisa incluí-las.
  outputFileTracingIncludes: {
    "/arte/[id]": ["./public/fonts/**/*.woff"],
    "/c/[slug]/campanhas/artes/imagem": ["./public/fonts/**/*.woff"],
    "/c/[slug]/nps/pesquisas/[id]/poster": ["./public/fonts/**/*.woff"],
  },
};

export default nextConfig;
