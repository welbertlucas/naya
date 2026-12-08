"use client";

import { useEffect } from "react";
import { keyboardFrame } from "@/lib/keyboard-frame";

// Com o teclado aberto no celular, a conversa passa a caber só na parte visível: o cabeçalho (voltar e ações) continua na tela.
export function KeyboardFit() {
  useEffect(() => {
    const view = window.visualViewport;
    const screen = document.querySelector<HTMLElement>("[data-conversation-screen]");
    if (!view || !screen) return;
    const mobile = window.matchMedia("(width < 64rem)");
    const fit = () => {
      const frame = mobile.matches ? keyboardFrame(view, document.documentElement.clientHeight) : null;
      const list = screen.querySelector("ol");
      const atEnd = !!list && list.scrollHeight - list.scrollTop - list.clientHeight < 80;
      screen.style.top = frame ? `${frame.top}px` : "";
      screen.style.height = frame ? `${frame.height}px` : "";
      screen.style.paddingBottom = frame ? "0px" : "";
      // Quem estava lendo o fim da conversa continua no fim.
      if (list && atEnd) list.scrollTop = list.scrollHeight;
    };
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
      screen.style.top = screen.style.height = screen.style.paddingBottom = "";
    };
  }, []);
  return null;
}
