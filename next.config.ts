import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Endereços antigos continuam funcionando depois das mudanças de menu.
  redirects() {
    return [{ source: "/c/:slug/resumo", destination: "/c/:slug/configuracoes/resumo", permanent: false }];
  },
  /* config options here */
};

export default nextConfig;
