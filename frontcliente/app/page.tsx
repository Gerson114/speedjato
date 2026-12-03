import { Suspense } from "react";
import Image from "next/image";
import { cookies, headers } from "next/headers";
import PainelCliente from "../features/cliente/painel";

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <Suspense
      fallback={
        <main className="aguarde">
          <Image src="/speedjato.webp" width={594} height={314} alt="SpeedJato" className="aguarde-logo" priority />
          <span>Carregando…</span>
        </main>
      }
    >
      <Entrada searchParams={searchParams} />
    </Suspense>
  );
}

async function Entrada({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const sessao = (await cookies()).has("token");
  // O ícone instalado abre "/?app=1" (start_url do manifest).
  const app = (await searchParams).app === "1";
  return <PainelCliente nonce={(await headers()).get("x-nonce") ?? undefined} comCookie={sessao} googleId={process.env.GOOGLE_CLIENT_ID} app={app} />;
}
