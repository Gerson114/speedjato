"use client";
import { useEffect } from "react";
import Link from "next/link";
import { TelaErro, textoInicio } from "../features/erro/tela-erro";

// Falha inesperada numa página: mostra o código para achar o erro no log.
export default function Falha({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : "";
  useEffect(() => {
    console.error("falha na página", error);
  }, [error]);
  return (
    <TelaErro codigo="Ops" titulo="Algo deu errado" texto="Não conseguimos carregar esta página agora. Tente de novo em alguns segundos.">
      <button type="button" className="tela-erro-botao" onClick={() => retry()}>Tentar de novo</button>
      <Link href="/" className="tela-erro-botao secundario-erro">{textoInicio}</Link>
      {digest && <small className="tela-erro-digest">Código do erro: {digest}</small>}
    </TelaErro>
  );
}
