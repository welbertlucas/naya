import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Endereços antigos continuam funcionando depois das mudanças de menu.
  redirects() {
    return [
      { source: "/c/:slug/resumo", destination: "/c/:slug/configuracoes/resumo", permanent: false },
      { source: "/c/:slug/clientes/:path*", destination: "/c/:slug/contatos/:path*", permanent: false },
      { source: "/c/:slug/indicacoes/:path*", destination: "/c/:slug/campanhas/indicacoes/:path*", permanent: false },
    ];
  },
  /* config options here */
};

export default nextConfig;
