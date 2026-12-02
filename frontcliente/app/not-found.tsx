import type { Metadata } from "next";
import Link from "next/link";
import { TelaErro, textoInicio } from "../features/erro/tela-erro";

export const metadata: Metadata = {
  title: "Página não encontrada",
  robots: { index: false, follow: false },
};

export default function NaoEncontrada() {
  return (
    <TelaErro codigo="404" titulo="Página não encontrada" texto="O endereço pode estar errado ou a página foi removida. Confira o link ou volte para o início.">
      <Link href="/" className="tela-erro-botao">{textoInicio}</Link>
    </TelaErro>
  );
}
