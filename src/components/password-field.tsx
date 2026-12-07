"use client";

import { useState } from "react";

// Campo de senha com "Mostrar/Esconder", no visual do login (login/page.tsx).
export function PasswordField({ name, autoComplete, className, inputClassName }: { name: string; autoComplete: string; className: string; inputClassName: string }) {
  const [show, setShow] = useState(false);
  return (
    <span className={className}>
      <input name={name} type={show ? "text" : "password"} required autoComplete={autoComplete} className={inputClassName} />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Esconder senha" : "Mostrar senha"}
        className="rounded-r-[14px] px-[1.1rem] text-[0.82rem] font-semibold text-muted hover:text-[#5b4dff] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[#5b4dff]">
        {show ? "Esconder" : "Mostrar"}
      </button>
    </span>
  );
}
