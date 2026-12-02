import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

// Tela usada pelo 404 e pelas falhas inesperadas.
export function TelaErro({ codigo, titulo, texto, children }: { codigo: string; titulo: string; texto: string; children: ReactNode }) {
  return (
    <main className="tela-erro">
      <div className="tela-erro-caixa">
        <Link href="/" aria-label="SpeedJato, página inicial">
          <Image src="/speedjato.webp" width={594} height={314} alt="SpeedJato" className="tela-erro-logo" priority />
        </Link>
        <p className="tela-erro-codigo" aria-hidden="true">{codigo}</p>
        <h1>{titulo}</h1>
        <p className="tela-erro-texto">{texto}</p>
        <div className="tela-erro-acoes">{children}</div>
      </div>
    </main>
  );
}

export const textoInicio = "Voltar para o início";
