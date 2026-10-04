import { redirect } from "next/navigation";

// O site institucional mora em www.naya.ia.br (projeto naya-site). Aqui é o sistema: a raiz vai para o painel,
// e quem não está logado cai no login (src/proxy.ts).
export default function Home() {
  redirect("/painel");
}
