"use client";
import { useEffect } from "react";
import "./globals.css";
import { TelaErro } from "../features/erro/tela-erro";

// Falha no layout raiz: substitui o documento inteiro.
export default function FalhaGeral({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : "";
  useEffect(() => {
    console.error("falha geral", error);
  }, [error]);
  return (
    <html lang="pt-BR">
      <body>
        <title>Algo deu errado | SpeedJato</title>
        <TelaErro codigo="Ops" titulo="Algo deu errado" texto="O SpeedJato teve um problema para abrir. Tente de novo em alguns segundos.">
          <button type="button" className="tela-erro-botao" onClick={() => retry()}>Tentar de novo</button>
          {digest && <small className="tela-erro-digest">Código do erro: {digest}</small>}
        </TelaErro>
      </body>
    </html>
  );
}
