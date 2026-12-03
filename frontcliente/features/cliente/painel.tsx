"use client";
import { acompanhar } from "../acompanhar";
import { ativarPush, desativarPush, estadoPush, registrarServiceWorker, type EstadoPush } from "./push";
import { liberarSom, tocarAviso } from "./som";
import Image from "next/image";
import Script from "next/script";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

type Perfil = { nome: string; email: string };
type TipoVeiculo = "carro" | "moto";
const tiposVeiculo: { id: TipoVeiculo; rotulo: string }[] = [{ id: "carro", rotulo: "Carro" }, { id: "moto", rotulo: "Moto" }];
type Servico = {
  id: number;
  nome: string;
  duracaoMinutos: number;
  precoCentavos: number;
  precoPromocionalCentavos: number | null;
  tipoVeiculo: TipoVeiculo;
  descricao: string;
  itens: string[];
  produtos: { id: number; nome: string }[];
  // Promoção relâmpago: só as primeiras `vagas` reservas pagam `precoCentavos`.
  relampago: { id: number; precoCentavos: number; vagas: number; usadas: number; terminaEm?: string | null } | null;
};
type Carro = { id: number; apelido: string; modelo: string; placa: string; cor: string };
type Reserva = {
  id: number;
  servico: string;
  veiculo: string;
  data: string;
  inicio: string;
  fim: string;
  precoCentavos: number;
  modelo?: string;
  placa?: string;
  status: string;
  lavagemStatus: string;
  situacaoCliente: string;
  chegou?: boolean;
  canceladoPor?: "cliente" | "admin";
  relampago?: boolean;
};
type Aviso = { id: number; mensagem: string; criadoEm: string; lido: boolean };
type Secao = "servicos" | "veiculos" | "agendamentos" | "avisos" | "conta";

class ErroDaApi extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function api<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  const r = await fetch("/api/usuario/" + path, {
    method,
    signal,
    cache: "no-store",
    headers: body
      ? { "Content-Type": "application/json", ...(path === "google" ? { "X-Requested-With": "XMLHttpRequest" } : {}) }
      : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const d = await r.json();
  if (!r.ok) throw new ErroDaApi(d.error || "Não foi possível continuar", r.status);
  return d;
}

const reais = (v: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v / 100);
// A promoção relâmpago vale enquanto houver vaga, não tiver expirado e for mais barata.
const relampago = (s: Servico) => {
  const r = s.relampago;
  const expirou = r?.terminaEm ? new Date(r.terminaEm).getTime() <= Date.now() : false;
  return r && !expirou && r.usadas < r.vagas && r.precoCentavos < (s.precoPromocionalCentavos ?? s.precoCentavos) ? r : null;
};
// "Termina hoje às 18:00" / "Termina amanhã às 09:00" / "Termina em 05/12 às 18:00".
function terminoRelampago(terminaEm?: string | null) {
  if (!terminaEm) return "";
  const fim = new Date(terminaEm);
  const fuso = { timeZone: "America/Fortaleza" } as const;
  const dia = (d: Date) => new Intl.DateTimeFormat("en-CA", fuso).format(d);
  const hora = new Intl.DateTimeFormat("pt-BR", { ...fuso, hour: "2-digit", minute: "2-digit" }).format(fim);
  const hoje = new Date();
  const amanha = new Date(hoje.getTime() + 86400_000);
  if (dia(fim) === dia(hoje)) return `Termina hoje às ${hora}`;
  if (dia(fim) === dia(amanha)) return `Termina amanhã às ${hora}`;
  return `Termina em ${new Intl.DateTimeFormat("pt-BR", { ...fuso, day: "2-digit", month: "2-digit" }).format(fim)} às ${hora}`;
}
const vagasRestantes = (r: NonNullable<Servico["relampago"]>) => Math.max(0, r.vagas - r.usadas);
const precoPromocao = (s: Servico) => relampago(s)?.precoCentavos ?? s.precoPromocionalCentavos;
const precoFinal = (s: Servico) => precoPromocao(s) ?? s.precoCentavos;
// Mostra "de R$ 50 por R$ 40" quando o serviço está em promoção.
function Preco({ s, className }: { s: Servico; className?: string }) {
  const promocao = precoPromocao(s);
  if (promocao == null) return <span className={className}>{reais(s.precoCentavos)}</span>;
  return (
    <span className={"preco-com-promocao " + (className ?? "")}>
      <s aria-label={"de " + reais(s.precoCentavos)}>{reais(s.precoCentavos)}</s>
      <span aria-label={"por " + reais(promocao)}>{reais(promocao)}</span>
    </span>
  );
}
// Percentual de desconto arredondado, para o selo "−20%".
const desconto = (s: Servico) => {
  const promocao = precoPromocao(s);
  return promocao == null || s.precoCentavos <= 0 ? 0 : Math.round((1 - promocao / s.precoCentavos) * 100);
};
function Raio() {
  return (
    <svg className="icone-raio" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M13 2 4.5 13.5H11L10 22l8.5-11.5H12L13 2Z" fill="currentColor" />
    </svg>
  );
}
function SeloPromocao({ s }: { s: Servico }) {
  const pct = desconto(s);
  if (relampago(s)) return <span className="selo-promocao selo-relampago"><Raio />Promoção{pct > 0 ? ` · −${pct}%` : ""}</span>;
  return s.precoPromocionalCentavos != null ? <span className="selo-promocao">Promoção{pct > 0 ? ` · −${pct}%` : ""}</span> : null;
}
// Barra com quantas vagas da promoção relâmpago ainda restam.
function VagasRelampago({ s }: { s: Servico }) {
  const r = relampago(s);
  if (!r) return null;
  const restantes = vagasRestantes(r);
  return (
    <div className="vagas-relampago">
      <p>
        <strong>{restantes === 1 ? "Última vaga" : `${restantes} vagas restantes`}</strong>
        <span>{r.usadas} de {r.vagas} reservadas</span>
      </p>
      <div className="vagas-barra" role="progressbar" aria-valuemin={0} aria-valuemax={r.vagas} aria-valuenow={r.usadas} aria-label="Vagas da promoção já usadas">
        <span style={{ width: `${(r.usadas / r.vagas) * 100}%` }} />
      </div>
      <small>
        Válido para as {r.vagas} primeiras reservas{r.terminaEm ? "" : "."}
        {r.terminaEm && <> · <b className="termino-relampago">{terminoRelampago(r.terminaEm)}</b></>}
      </small>
    </div>
  );
}
const diaUtc = (iso: string) => new Date(`${iso}T12:00:00Z`);
const valido = (iso: string) => /^\d{4}-\d{2}-\d{2}$/.test(iso);
const dataLonga = (iso: string) =>
  valido(iso)
    ? new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(diaUtc(iso))
    : iso;
const diaMes = (iso: string) => (valido(iso) ? iso.slice(8, 10) : "");
const mesCurto = (iso: string) =>
  valido(iso) ? new Intl.DateTimeFormat("pt-BR", { month: "short", timeZone: "UTC" }).format(diaUtc(iso)).replace(".", "") : iso;
const duracao = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`);

const icones: Record<string, ReactNode> = {
  servicos: <path d="M12 3c3.5 4.2 6 7.6 6 10.5a6 6 0 0 1-12 0C6 10.6 8.5 7.2 12 3Z" />,
  veiculos: (
    <>
      <path d="M4 16v-4l2-5h12l2 5v4M3 16h18v2H3z" />
      <circle cx="7.5" cy="16.5" r="1.5" />
      <circle cx="16.5" cy="16.5" r="1.5" />
    </>
  ),
  agendamentos: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M4 10h16M9 3v4M15 3v4" />
    </>
  ),
  avisos: <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16Zm4 4h4" />,
  conta: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
    </>
  ),
  sair: <path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10" />,
  relogio: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v4l3 2" />
    </>
  ),
  check: <path d="m5 12 4 4 10-10" />,
  carro: (
    <>
      <path d="M4 16v-4l2-5h12l2 5v4M3 16h18v2H3z" />
      <circle cx="7.5" cy="16.5" r="1.5" />
      <circle cx="16.5" cy="16.5" r="1.5" />
    </>
  ),
  moto: (
    <>
      <circle cx="5.5" cy="16" r="3" />
      <circle cx="18.5" cy="16" r="3" />
      <path d="M5.5 16 9 10h5l4.5 6M14 10l-1.5-3H10M15 7h3" />
    </>
  ),
};

function Icone({ n }: { n: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {icones[n]}
    </svg>
  );
}

function agruparReservas(lista: Reserva[], hoje: string) {
  const agora: Reserva[] = [], doDia: Reserva[] = [], proximos: Reserva[] = [], historico: Reserva[] = [];
  for (const r of lista) {
    const encerrada = r.status === "cancelado" || r.lavagemStatus === "concluida";
    if (!encerrada && (r.lavagemStatus === "em_andamento" || r.lavagemStatus === "proximo")) agora.push(r);
    else if (encerrada || r.data < hoje) historico.push(r);
    else if (r.data === hoje) doDia.push(r);
    else proximos.push(r);
  }
  const crescente = (a: Reserva, b: Reserva) => (a.data + a.inicio).localeCompare(b.data + b.inicio);
  agora.sort((a, b) => (a.lavagemStatus === "em_andamento" ? -1 : 0) - (b.lavagemStatus === "em_andamento" ? -1 : 0) || crescente(a, b));
  doDia.sort(crescente);
  proximos.sort(crescente);
  return { agora, hoje: doDia, proximos, historico };
}

// Situação em linguagem simples, com a cor do cartão.
function situacao(r: Reserva, hoje: string): { cor: string; titulo: string; explicacao: string } {
  if (r.status === "cancelado")
    return r.canceladoPor === "cliente"
      ? { cor: "cinza", titulo: "Você cancelou", explicacao: "Este agendamento foi cancelado por você." }
      : { cor: "cinza", titulo: "Cancelado pelo lava-jato", explicacao: "O lava-jato cancelou este horário." };
  if (r.lavagemStatus === "concluida") return { cor: "azul-escuro", titulo: "Pronto", explicacao: "Lavagem concluída." };
  if (r.lavagemStatus === "em_andamento") return { cor: "verde", titulo: "Lavando agora", explicacao: "Seu veículo está sendo lavado neste momento." };
  if (r.lavagemStatus === "proximo") return { cor: "laranja", titulo: "Você é o próximo", explicacao: "Seu veículo será lavado em seguida." };
  if (r.data < hoje) return { cor: "cinza", titulo: "Não realizado", explicacao: "O dia deste agendamento já passou." };
  if (r.status === "pendente") return { cor: "amarelo", titulo: "Esperando confirmação", explicacao: "O lava-jato ainda vai confirmar seu horário." };
  return { cor: "azul", titulo: "Confirmado", explicacao: "Tudo certo. Chegue no horário marcado." };
}

function diaPorExtenso(iso: string, hoje: string) {
  if (iso === hoje) return "Hoje";
  const amanha = new Date(`${hoje}T12:00:00Z`);
  amanha.setUTCDate(amanha.getUTCDate() + 1);
  if (iso === amanha.toISOString().slice(0, 10)) return "Amanhã";
  const texto = dataLonga(iso);
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

// Hora atual no fuso do lava-jato, no formato HH:MM.
function horaAgora() {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Fortaleza", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
}

// O cliente pode cancelar enquanto a lavagem não começou e o horário ainda não chegou.
function podeCancelar(r: Reserva, hoje: string) {
  if (r.status === "cancelado" || r.lavagemStatus !== "aguardando" || r.chegou) return false;
  return r.data > hoje || (r.data === hoje && r.inicio > horaAgora());
}

function minutosEntre(inicio: string, fim: string) {
  const [hi, mi] = inicio.split(":").map(Number);
  const [hf, mf] = fim.split(":").map(Number);
  const total = hf * 60 + mf - (hi * 60 + mi);
  return Number.isFinite(total) && total > 0 ? total : 0;
}

// Cartão largo do agendamento. Clicar abre os detalhes logo abaixo.
function CartaoReserva({ r, hoje, aoCancelar }: { r: Reserva; hoje: string; destaque?: boolean; aoCancelar?: (r: Reserva) => void }) {
  const [aberto, setAberto] = useState(false);
  const s = situacao(r, hoje);
  const etapa = r.status === "cancelado" ? "cancelado" : r.status === "pendente" && r.lavagemStatus === "aguardando" ? "pendente" : r.lavagemStatus;
  const minutos = minutosEntre(r.inicio, r.fim);
  const idDetalhes = `reserva-detalhes-${r.id}`;
  return (
    <article className="cartao reserva" data-etapa={etapa} data-aberto={aberto || undefined}>
      <button type="button" className="reserva-topo" aria-expanded={aberto} aria-controls={idDetalhes} onClick={() => setAberto((a) => !a)}>
        <span className="reserva-data">
          <strong>{diaMes(r.data) || r.data}</strong>
          <span>{mesCurto(r.data)}</span>
        </span>
        <span className="reserva-info">
          <strong>{r.servico}</strong>
          <span>{diaPorExtenso(r.data, hoje)} · {r.inicio}–{r.fim}</span>
          <span>{r.modelo || r.veiculo}{r.placa ? ` · ${r.placa}` : ""}</span>
        </span>
        <span className="status">{s.titulo}</span>
        <strong className="reserva-preco">{reais(r.precoCentavos)}</strong>
        <span className="reserva-seta" aria-hidden="true" />
      </button>
      {aberto && (
        <div className="reserva-detalhes" id={idDetalhes}>
          <p className="reserva-explicacao">{s.explicacao}</p>
          <dl>
            <div><dt>Serviço</dt><dd>{r.servico}{r.relampago ? " · promoção" : ""}</dd></div>
            <div><dt>Dia</dt><dd>{diaPorExtenso(r.data, hoje)}</dd></div>
            <div><dt>Horário</dt><dd>{r.inicio} às {r.fim}</dd></div>
            {minutos > 0 && <div><dt>Duração</dt><dd>{duracao(minutos)}</dd></div>}
            <div><dt>Veículo</dt><dd>{r.modelo || r.veiculo}</dd></div>
            {r.placa && <div><dt>Placa</dt><dd>{r.placa}</dd></div>}
            <div><dt>Valor</dt><dd>{reais(r.precoCentavos)}</dd></div>
            <div><dt>Código</dt><dd>#{r.id}</dd></div>
          </dl>
          {aoCancelar && podeCancelar(r, hoje) && (
            <div className="reserva-acoes">
              <span className="suave">Cancelamento grátis até o horário marcado.</span>
              <button type="button" className="botao secundario cancelar-reserva" onClick={() => aoCancelar(r)}>Cancelar agendamento</button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function Sino({ naoLidos, abrir }: { naoLidos: number; abrir: () => void }) {
  return (
    <button type="button" className="sino" onClick={abrir} aria-label={naoLidos ? `Avisos, ${naoLidos} não lidos` : "Avisos"}>
      <Icone n="avisos" />
      {naoLidos > 0 && <small aria-hidden="true">{naoLidos > 99 ? "99+" : naoLidos}</small>}
    </button>
  );
}

function Logo({ className = "" }: { className?: string }) {
  return <Image src="/speedjato.webp" width={594} height={314} alt="SpeedJato" className={`logo-speedjato ${className}`} priority />;
}

function Placa({ placa }: { placa: string }) {
  return (
    <span className="placa" aria-label={`Placa ${placa}`}>
      <i>BRASIL</i>
      <b>{placa}</b>
    </span>
  );
}

function Calendario({ hoje, valor, selecionar }: { hoje: string; valor: string; selecionar: (dia: string) => void }) {
  const [mes, setMes] = useState(() => (valor || hoje).slice(0, 7));
  const [ano, numeroMes] = mes.split("-").map(Number);
  const primeiroDia = new Date(Date.UTC(ano, numeroMes - 1, 1)).getUTCDay();
  const diasNoMes = new Date(Date.UTC(ano, numeroMes, 0)).getUTCDate();
  function mudarMes(delta: number) {
    const proximo = new Date(Date.UTC(ano, numeroMes - 1 + delta, 1));
    setMes(`${proximo.getUTCFullYear()}-${String(proximo.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  const nomeMes = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(ano, numeroMes - 1, 1)),
  );
  const titulo = nomeMes.charAt(0).toUpperCase() + nomeMes.slice(1);
  // A agenda aceita reservas até 90 dias à frente (mesmo limite do servidor).
  const limite = new Date(`${hoje}T12:00:00Z`);
  limite.setUTCDate(limite.getUTCDate() + 90);
  const ultimoDia = limite.toISOString().slice(0, 10);
  return (
    <div className="calendario">
      <div className="calendario-topo">
        <button type="button" onClick={() => mudarMes(-1)} disabled={mes <= hoje.slice(0, 7)} aria-label="Mês anterior">‹</button>
        <strong>{titulo}</strong>
        <button type="button" onClick={() => mudarMes(1)} disabled={mes >= ultimoDia.slice(0, 7)} aria-label="Próximo mês">›</button>
      </div>
      <div className="calendario-grade">
        {["D", "S", "T", "Q", "Q", "S", "S"].map((dia, i) => <span key={i}>{dia}</span>)}
        {Array.from({ length: primeiroDia }, (_, i) => <span key={`vazio-${i}`} />)}
        {Array.from({ length: diasNoMes }, (_, i) => {
          const dia = `${mes}-${String(i + 1).padStart(2, "0")}`;
          return (
            <button
              type="button"
              key={dia}
              disabled={dia < hoje || dia > ultimoDia}
              data-hoje={dia === hoje || undefined}
              aria-pressed={dia === valor}
              aria-label={new Intl.DateTimeFormat("pt-BR", { dateStyle: "full", timeZone: "UTC" }).format(diaUtc(dia))}
              onClick={() => selecionar(dia)}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const titulos: Record<Secao, string> = {
  servicos: "Serviços",
  veiculos: "Meus veículos",
  agendamentos: "Agendamentos",
  avisos: "Avisos",
  conta: "Minha conta",
};

// Aberto pelo ícone instalado na tela inicial (PWA), e não pelo navegador.
function abertoComoApp() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export default function PainelCliente({ comCookie, googleId, nonce, app = false }: { comCookie: boolean; googleId?: string; nonce?: string; app?: boolean }) {
  const [googlePronto, setGooglePronto] = useState(false);
  // No app instalado, quem não está logado começa direto na tela de entrar.
  const [autenticando, setAutenticando] = useState(app && !comCookie);
  const [emApp, setEmApp] = useState(app);
  const [carregandoCatalogo, setCarregandoCatalogo] = useState(true);
  const [mostrarSenha, setMostrarSenha] = useState(false);
  const [mostrarConfirmacao, setMostrarConfirmacao] = useState(false);
  const [secao, setSecao] = useState<Secao>(comCookie ? "agendamentos" : "servicos");
  const [menuAberto, setMenuAberto] = useState(false);
  const [etapaServico, setEtapaServico] = useState<"lista" | "detalhes" | "agendar">("lista");
  const [voltandoDaGaragem, setVoltandoDaGaragem] = useState(false);
  const [logado, setLogado] = useState(comCookie);
  const [modo, setModo] = useState<"login" | "cadastro">("login");
  const [nome, setNome] = useState("");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [confirmarSenha, setConfirmarSenha] = useState("");
  const [manterConectado, setManterConectado] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [carros, setCarros] = useState<Carro[]>([]);
  const [reservas, setReservas] = useState<Reserva[]>([]);
  const [veiculo, setVeiculo] = useState("");
  const [servico, setServico] = useState("");
  const [tipoVeiculo, setTipoVeiculo] = useState<TipoVeiculo>("carro");
  const [data, setData] = useState("");
  const [horarios, setHorarios] = useState<string[]>([]);
  const [ocupados, setOcupados] = useState<string[]>([]);
  const [hora, setHora] = useState("");
  const [carro, setCarro] = useState({ modelo: "", placa: "", cor: "" });
  const [mensagem, setMensagem] = useState("");
  const [cancelando, setCancelando] = useState<Reserva | null>(null);
  const [motivoCancelamento, setMotivoCancelamento] = useState("");
  const [enviandoCancelamento, setEnviandoCancelamento] = useState(false);
  const [erroCancelamento, setErroCancelamento] = useState("");
  const [avisosDestacados, setAvisosDestacados] = useState<number[]>([]);
  const secaoRef = useRef<Secao>("servicos");
  // Trava contra cliques repetidos em "Confirmar agendamento". O ref vale na
  // hora; o estado só muda no próximo render.
  const agendandoRef = useRef(false);
  const [agendando, setAgendando] = useState(false);
  // Ao ver os avisos, marca todos como lidos e o sino volta a zero.
  const lerAvisos = (lista: Aviso[]) => {
    const novos = lista.filter((a) => !a.lido).map((a) => a.id);
    if (novos.length === 0) return lista;
    setAvisosDestacados((atual) => [...new Set([...atual, ...novos])]);
    api("avisos/lidos", "POST", {}).catch(() => undefined);
    return lista.map((a) => ({ ...a, lido: true }));
  };
  const [push, setPush] = useState<EstadoPush | null>(null);
  const [periodoAvisos, setPeriodoAvisos] = useState<"hoje" | "7dias" | "todos">("hoje");
  const [ativandoPush, setAtivandoPush] = useState(false);
  const [paginaHistorico, setPaginaHistorico] = useState(1);
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [filtroHistorico, setFiltroHistorico] = useState("");
  const [perfil, setPerfil] = useState<Perfil | null>(null);
  const [erroPerfil, setErroPerfil] = useState("");
  const [tentativaPerfil, setTentativaPerfil] = useState(0);
  const [consultando, setConsultando] = useState(true);
  const carregandoPerfil = !perfil && !erroPerfil;

  // Instalações antigas abrem em "/" sem ?app=1: detecta o modo app no aparelho.
  useEffect(() => {
    const detectar = () => {
      if (!abertoComoApp()) return;
      setEmApp(true);
      setManterConectado(true);
      if (!comCookie) setAutenticando(true);
    };
    detectar();
    // Só na abertura: depois o cliente pode voltar ao catálogo sem entrar.
  }, [comCookie]);

  useEffect(() => {
    if (secao !== "servicos" || autenticando) return;
    return acompanhar(
      (signal) => api<Servico[]>("servicos", "GET", undefined, signal),
      (lista) => {
        setServicos(lista);
        setCarregandoCatalogo(false);
        if (servico && !lista.some((item) => String(item.id) === servico)) {
          setServico("");
          setHora("");
          setEtapaServico("lista");
          setMensagem("Esse serviço foi retirado do catálogo.");
        }
      },
      (e) => {
        setErro(e.message);
        setCarregandoCatalogo(false);
      },
    );
  }, [secao, autenticando, servico]);

  useEffect(() => {
    if (!logado || secao !== "conta") return;
    return acompanhar(
      (signal) => api<Perfil>("perfil", "GET", undefined, signal),
      (dados) => {
        setPerfil(dados);
        setErroPerfil("");
      },
      (e) => setErroPerfil(e.message),
    );
  }, [logado, secao, tentativaPerfil]);

  useEffect(() => {
    if (!logado || secao !== "agendamentos") return;
    const params = new URLSearchParams({ pagina: String(paginaHistorico) });
    if (filtroHistorico) params.set("placa", filtroHistorico);
    return acompanhar(
      (signal) => api<Reserva[]>("agendamentos?" + params, "GET", undefined, signal),
      (lista) => {
        setReservas(lista);
        setConsultando(false);
      },
      (e) => {
        setErro(e.message);
        setConsultando(false);
      },
    );
  }, [logado, secao, paginaHistorico, filtroHistorico]);

  useEffect(() => {
    if (!logado) return;
    function falha(e: Error) {
      if (e instanceof ErroDaApi && (e.status === 401 || e.status === 403)) {
        setLogado(false);
        setAutenticando(false);
        setSecao("servicos");
        setEtapaServico("lista");
        setAvisos([]);
        setCarros([]);
        setReservas([]);
        setPerfil(null);
        setErro("");
      } else setErro(e.message);
    }
    const pararVeiculos = acompanhar(
      (signal) => api<Carro[]>("veiculos", "GET", undefined, signal),
      (lista) => {
        setCarros(lista);
        setVeiculo((id) => (lista.some((c) => String(c.id) === id) ? id : String(lista[0]?.id ?? "")));
      },
      falha,
      10000,
    );
    let ultimoAviso: number | null = null;
    const pararAvisos = acompanhar(
      (signal) => api<Aviso[]>("avisos", "GET", undefined, signal),
      (lista) => {
        // Bipe quando chega aviso novo com o painel aberto. Na primeira carga só guarda o maior id.
        const maior = lista.reduce((m, a) => Math.max(m, a.id), 0);
        const anterior = ultimoAviso;
        ultimoAviso = Math.max(anterior ?? 0, maior);
        if (anterior !== null && lista.some((a) => a.id > anterior && !a.lido)) tocarAviso();
        setAvisos(secaoRef.current === "avisos" ? lerAvisos(lista) : lista);
      },
      falha,
    );
    const pararSom = liberarSom();
    return () => {
      pararVeiculos();
      pararAvisos();
      pararSom();
    };
  }, [logado]);

  // Abre direto nos avisos quando a pessoa toca na notificação.
  useEffect(() => {
    if (!logado) return;
    const abrir = () => {
      if (window.location.hash !== "#avisos") return;
      secaoRef.current = "avisos";
      setSecao("avisos");
      setAvisos((lista) => lerAvisos(lista));
    };
    abrir();
    window.addEventListener("hashchange", abrir);
    return () => window.removeEventListener("hashchange", abrir);
  }, [logado]);

  useEffect(() => {
    if (!logado) return;
    void registrarServiceWorker().then(() => estadoPush()).then(setPush);
  }, [logado]);

  useEffect(() => {
    secaoRef.current = secao;
  }, [secao]);

  useEffect(() => {
    if (!logado || secao !== "servicos" || etapaServico !== "agendar" || !servico || !data) return;
    return acompanhar(
      (signal) =>
        api<{ horarios: string[]; ocupados: string[] }>(`disponibilidade?servicoId=${servico}&data=${data}`, "GET", undefined, signal),
      ({ horarios, ocupados }) => {
        setHorarios(horarios);
        setOcupados(ocupados);
        setHora((h) => (horarios.includes(h) && !ocupados.includes(h) ? h : ""));
      },
      (e) => setErro(e.message),
    );
  }, [logado, secao, etapaServico, servico, data]);

  function concluirLogin() {
    setSenha("");
    setConfirmarSenha("");
    setMensagem("");
    setAutenticando(false);
    if (etapaServico !== "agendar") setSecao("agendamentos");
    setLogado(true);
  }

  function entrarGoogle() {
    if (!googleId || ocupado) return;
    setErro("");
    setOcupado(true);
    const google = (
      window as Window & {
        google?: {
          accounts: {
            oauth2: {
              initCodeClient(config: {
                client_id: string;
                scope: string;
                ux_mode: "popup";
                select_account: boolean;
                callback: (res: { code?: string }) => void;
                error_callback: (erro: { type: string }) => void;
              }): { requestCode(): void };
            };
          };
        };
      }
    ).google;
    try {
      if (!google) throw Error("Google indisponível");
      google.accounts.oauth2
        .initCodeClient({
          client_id: googleId,
          scope: "openid email profile",
          ux_mode: "popup",
          select_account: true,
          callback: async ({ code }) => {
            try {
              if (!code) throw Error("Login com Google cancelado.");
              await api("google", "POST", { code, rememberMe: manterConectado });
              concluirLogin();
            } catch (e) {
              setErro((e as Error).message);
            } finally {
              setOcupado(false);
            }
          },
          error_callback: ({ type }) => {
            setOcupado(false);
            if (type === "popup_failed_to_open") setErro("Permita pop-ups para este site e clique novamente em Entrar com Google.");
            else if (type === "popup_closed") setErro("A janela do Google foi fechada antes de concluir o login. Tente novamente.");
            else setErro("Falha na comunicação com a janela do Google. Tente novamente ou entre com e-mail e senha.");
          },
        })
        .requestCode();
    } catch {
      setOcupado(false);
      setErro("Não foi possível abrir o Google.");
    }
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    setOcupado(true);
    setErro("");
    setMensagem("");
    const credenciais = { email: email.trim(), password: senha };
    const sessao = { ...credenciais, rememberMe: manterConectado };
    try {
      if (modo === "cadastro") {
        if (senha !== confirmarSenha) throw Error("As senhas não coincidem.");
        await api("cadastro", "POST", { ...credenciais, username: nome.trim() });
        setModo("login");
        setMensagem("Conta criada. Se necessário, entre para continuar.");
      }
      await api("login", "POST", sessao);
      concluirLogin();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  async function cadastrarCarro(e: FormEvent) {
    e.preventDefault();
    try {
      const c = await api<Carro>("veiculos", "POST", { ...carro, apelido: carro.modelo });
      setCarros([...carros, c]);
      setVeiculo(String(c.id));
      setCarro({ modelo: "", placa: "", cor: "" });
      setMensagem("Carro cadastrado.");
      if (voltandoDaGaragem) {
        setVoltandoDaGaragem(false);
        setSecao("servicos");
      }
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function agendar() {
    if (agendandoRef.current) return;
    agendandoRef.current = true;
    setAgendando(true);
    setErro("");
    try {
      const esperavaRelampago = servicoAtual ? relampago(servicoAtual) != null : false;
      const reserva = await api<Reserva>("agendamentos", "POST", { servicoId: Number(servico), veiculoId: Number(veiculo), data, inicio: hora });
      // Um reenvio do mesmo pedido devolve a reserva já criada: não duplica na lista.
      setReservas((atuais) => [reserva, ...atuais.filter((r) => r.id !== reserva.id)]);
      setSecao("agendamentos");
      // Volta a aba Serviços para o catálogo: sem isso, ao voltar nela o
      // cliente caía de novo na tela "Reservar horário" do serviço já reservado.
      setEtapaServico("lista");
      setServico("");
      setHora("");
      setMensagem(
        reserva.relampago
          ? `Horário reservado. Você garantiu a promoção por ${reais(reserva.precoCentavos)}!`
          : esperavaRelampago
            ? `Horário reservado. A promoção acabou antes da sua reserva (vagas esgotadas ou prazo encerrado); o valor ficou ${reais(reserva.precoCentavos)}.`
            : "Horário reservado com sucesso.",
      );
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      agendandoRef.current = false;
      setAgendando(false);
    }
  }

  function trocarModo() {
    setModo(modo === "cadastro" ? "login" : "cadastro");
    setErro("");
    setMostrarSenha(false);
    setMostrarConfirmacao(false);
  }

  if (!logado && autenticando) {
    const cadastro = modo === "cadastro";
    return (
      <main className="entrada">
        <section className="entrada-foto">
          <Link href="/" className="marca">
            <Logo />
          </Link>
          <div>
            <h1>{cadastro ? "Crie sua conta e reserve seu horário" : "Seu carro limpo, no horário que você escolher"}</h1>
            <p>Cadastre o carro, escolha o serviço e acompanhe a lavagem pelo celular.</p>
          </div>
        </section>
        <section className="entrada-lado">
          <form className="entrada-form" onSubmit={enviar}>
            <button
              type="button"
              className="voltar"
              disabled={ocupado}
              onClick={() => {
                setAutenticando(false);
                setEtapaServico("lista");
                setErro("");
                setMensagem("");
              }}
            >
              ← Voltar aos serviços
            </button>
            <h2>{cadastro ? "Criar conta" : "Entrar"}</h2>
            <p className="suave">{cadastro ? "Leva menos de um minuto." : "Use o e-mail da sua conta SpeedJato."}</p>
            {googleId && (
              <>
                <Script
                  nonce={nonce}
                  src="https://accounts.google.com/gsi/client"
                  onReady={() => setGooglePronto(true)}
                  onError={() => setErro("Não foi possível carregar o login com Google.")}
                />
                <button type="button" className="botao secundario largo" disabled={ocupado || !googlePronto} onClick={entrarGoogle}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path fill="#4285F4" d="M22.5 12.3c0-.8-.1-1.5-.2-2.3H12v4.3h5.9a5 5 0 0 1-2.2 3.3v2.7h3.5c2.1-1.9 3.3-4.7 3.3-8Z" />
                    <path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.5-2.7c-1 .7-2.3 1-3.8 1-2.9 0-5.4-2-6.3-4.6H2.1v2.8A11 11 0 0 0 12 23Z" />
                    <path fill="#FBBC05" d="M5.7 14c-.2-.7-.4-1.3-.4-2s.1-1.3.4-2V7.2H2.1a11 11 0 0 0 0 9.6L5.7 14Z" />
                    <path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 0 0 2.1 7.2L5.7 10c.9-2.6 3.4-4.6 6.3-4.6Z" />
                  </svg>
                  Continuar com Google
                </button>
                <p className="separador">ou com e-mail</p>
              </>
            )}
            {cadastro && (
              <label>
                Nome completo
                <input required maxLength={200} autoComplete="name" placeholder="Como podemos chamar você?" value={nome} onChange={(e) => setNome(e.target.value)} />
              </label>
            )}
            <label>
              E-mail
              <input type="email" required maxLength={254} autoComplete="email" placeholder="voce@email.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label>
              Senha
              <span className="senha-controle">
                <input
                  type={mostrarSenha ? "text" : "password"}
                  required
                  minLength={cadastro ? 15 : 1}
                  maxLength={72}
                  autoComplete={cadastro ? "new-password" : "current-password"}
                  placeholder={cadastro ? "Pelo menos 15 caracteres" : "Sua senha"}
                  value={senha}
                  onChange={(e) => setSenha(e.target.value)}
                />
                <button type="button" className="senha-mostrar" onClick={() => setMostrarSenha((v) => !v)} aria-label={mostrarSenha ? "Ocultar senha" : "Mostrar senha"}>
                  {mostrarSenha ? "Ocultar" : "Mostrar"}
                </button>
              </span>
            </label>
            {cadastro && (
              <>
                <div className="senha-ajuda" aria-live="polite">
                  <div className="senha-barra" data-ok={senha.length >= 15 || undefined}>
                    <i style={{ width: `${Math.min((senha.length / 15) * 100, 100)}%` }} />
                  </div>
                  <span className={senha.length >= 15 ? "ok" : ""}>
                    {senha.length >= 15 ? "Tamanho mínimo atendido" : `${senha.length} de 15 caracteres. Uma frase fácil de lembrar funciona bem.`}
                  </span>
                </div>
                <label>
                  Confirme a senha
                  <span className="senha-controle">
                    <input
                      type={mostrarConfirmacao ? "text" : "password"}
                      required
                      minLength={15}
                      maxLength={72}
                      autoComplete="new-password"
                      placeholder="Digite a senha novamente"
                      value={confirmarSenha}
                      onChange={(e) => setConfirmarSenha(e.target.value)}
                    />
                    <button
                      type="button"
                      className="senha-mostrar"
                      onClick={() => setMostrarConfirmacao((v) => !v)}
                      aria-label={mostrarConfirmacao ? "Ocultar confirmação" : "Mostrar confirmação"}
                    >
                      {mostrarConfirmacao ? "Ocultar" : "Mostrar"}
                    </button>
                  </span>
                  {confirmarSenha && (
                    <small className={confirmarSenha === senha ? "ok" : "ruim"}>
                      {confirmarSenha === senha ? "As senhas coincidem" : "As senhas ainda não coincidem"}
                    </small>
                  )}
                </label>
              </>
            )}
            {!emApp && (
              <label className="manter-conectado">
                <input type="checkbox" checked={manterConectado} onChange={(e) => setManterConectado(e.target.checked)} />
                Manter conectado
              </label>
            )}
            {erro && <p className="aviso-erro" role="alert">{erro}</p>}
            {mensagem && modo === "login" && <p className="aviso-ok" role="status">{mensagem}</p>}
            <button className="botao primario largo" disabled={ocupado}>
              {ocupado ? (cadastro ? "Criando conta…" : "Entrando…") : cadastro ? "Criar conta" : "Entrar"}
            </button>
            <p className="troca-modo">
              {cadastro ? "Já tem uma conta?" : "Ainda não tem conta?"}{" "}
              <button type="button" className="link" onClick={trocarModo}>
                {cadastro ? "Entrar" : "Criar cadastro"}
              </button>
            </p>
          </form>
        </section>
      </main>
    );
  }

  const hoje = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Fortaleza" }).format(new Date());
  const fecharCancelamento = () => {
    if (enviandoCancelamento) return;
    setCancelando(null);
    setMotivoCancelamento("");
    setErroCancelamento("");
  };
  async function confirmarCancelamento() {
    if (!cancelando) return;
    setEnviandoCancelamento(true);
    setErroCancelamento("");
    try {
      await api(`agendamentos/${cancelando.id}/cancelar`, "POST", { motivo: motivoCancelamento.trim() });
      const id = cancelando.id;
      setReservas((lista) => lista.map((r) => (r.id === id ? { ...r, status: "cancelado", canceladoPor: "cliente" } : r)));
      setCancelando(null);
      setMotivoCancelamento("");
      setMensagem("Agendamento cancelado. O horário ficou livre para outra pessoa.");
    } catch (e) {
      setErroCancelamento((e as Error).message);
    } finally {
      setEnviandoCancelamento(false);
    }
  }
  const trocarSecao = (aba: Secao) => {
    if (aba === "avisos") {
      secaoRef.current = "avisos";
      setAvisos(lerAvisos(avisos));
    }
    // Clicar em "Serviços" no menu sempre mostra o catálogo inteiro, mesmo
    // que antes do cadastro o cliente tenha parado na tela de horário.
    if (aba === "servicos") {
      setEtapaServico("lista");
      setServico("");
      setHora("");
    }
    setSecao(aba);
    setMenuAberto(false);
    setErro("");
    setMensagem("");
  };
  const servicoAtual = servicos.find((s) => String(s.id) === servico);
  const servicosDoTipo = servicos.filter((s) => (s.tipoVeiculo ?? "carro") === tipoVeiculo);
  const carroAtual = carros.find((c) => String(c.id) === veiculo);
  const reservasVisiveis = reservas.slice(0, 50);
  const grupos = agruparReservas(reservasVisiveis, hoje);
  const naoLidos = avisos.filter((a) => !a.lido).length;

  async function ligarNotificacoes() {
    setAtivandoPush(true);
    setErro("");
    try {
      setPush(await ativarPush(api));
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setAtivandoPush(false);
    }
  }

  async function desligarNotificacoes() {
    setAtivandoPush(true);
    try {
      await desativarPush(api);
      setPush("desligado");
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setAtivandoPush(false);
    }
  }

  async function sair() {
    try {
      // Este aparelho deixa de receber notificações da conta.
      await desativarPush(api).catch(() => undefined);
      await api("sair", "POST");
      window.location.reload();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  function querAgendar() {
    setEtapaServico("agendar");
    if (!logado) {
      setModo("cadastro");
      setAutenticando(true);
      setErro("");
      setMensagem("");
      return;
    }
    if (carros.length === 0) {
      setVoltandoDaGaragem(true);
      trocarSecao("veiculos");
    }
  }

  const abas: Secao[] = logado ? ["servicos", "agendamentos", "veiculos", "avisos", "conta"] : ["servicos"];

  return (
    <main className="shell">
      {menuAberto && <button className="menu-sombra" aria-label="Fechar menu" onClick={() => setMenuAberto(false)} />}
      <aside id="menu-cliente" className={`menu ${menuAberto ? "aberto" : ""}`}>
        <div className="menu-marca">
          <Link href="/" className="marca">
            <Logo />
          </Link>
          {logado && <Sino naoLidos={naoLidos} abrir={() => trocarSecao("avisos")} />}
        </div>
        <nav className="menu-links" aria-label="Menu do cliente">
          {abas.map((aba) => (
            <button key={aba} className={secao === aba ? "ativo" : ""} aria-current={secao === aba ? "page" : undefined} onClick={() => trocarSecao(aba)}>
              <Icone n={aba} />
              {titulos[aba]}
              {aba === "avisos" && naoLidos > 0 && <small>{naoLidos}</small>}
            </button>
          ))}
        </nav>
        <div className="menu-rodape">
          {logado ? (
            <button className="menu-sair" onClick={sair}>
              <Icone n="sair" />
              Sair da conta
            </button>
          ) : (
            <button
              className="botao primario largo"
              onClick={() => {
                setModo("login");
                setAutenticando(true);
                setMenuAberto(false);
              }}
            >
              Entrar
            </button>
          )}
        </div>
      </aside>

      <div className="conteudo">
        <header className="topo-movel">
          <button className="menu-toggle" onClick={() => setMenuAberto(true)} aria-label="Abrir menu" aria-controls="menu-cliente" aria-expanded={menuAberto}>
            <span />
            <span />
            <span />
          </button>
          <strong>{titulos[secao]}</strong>
          {logado && <Sino naoLidos={naoLidos} abrir={() => trocarSecao("avisos")} />}
          <Logo className="logo-topo" />
        </header>

        <div className="pagina">
          {erro && <p role="alert" className="aviso-erro">{erro}</p>}
          {mensagem && <p role="status" className="aviso-ok">{mensagem}</p>}

          {secao === "servicos" && etapaServico === "lista" && (
            <>
              <section className="hero">
                <div>
                  <h1>Agende sua lavagem</h1>
                  <p>Escolha o serviço, o dia e o horário. Você acompanha cada etapa por aqui.</p>
                </div>
                {!logado && (
                  <button className="botao claro" onClick={() => { setModo("login"); setAutenticando(true); }}>
                    Já tenho conta
                  </button>
                )}
              </section>
              {(() => {
                const emRelampago = servicos.filter((s) => relampago(s));
                return emRelampago.length > 0 && (
                  <section className="faixa-relampago" aria-labelledby="titulo-relampago">
                    <header>
                      <div>
                        <p className="faixa-etiqueta"><Raio />Oferta por tempo limitado</p>
                        <h2 id="titulo-relampago">Promoção</h2>
                        <p>Preço especial para as primeiras reservas. Quando as vagas acabam, o valor volta ao normal.</p>
                      </div>
                      <span className="faixa-contagem">
                        {emRelampago.length === 1 ? "1 serviço em oferta" : `${emRelampago.length} serviços em oferta`}
                      </span>
                    </header>
                    <div className="faixa-relampago-lista">
                      {emRelampago.map((s) => {
                        return (
                          <button
                            type="button"
                            key={s.id}
                            className="cartao-relampago"
                            onClick={() => {
                              setTipoVeiculo(s.tipoVeiculo ?? "carro");
                              setServico(String(s.id));
                              setHora("");
                              setEtapaServico("detalhes");
                            }}
                          >
                            <span className="cartao-relampago-topo">
                              <small>{s.tipoVeiculo === "moto" ? "Moto" : "Carro"} · {duracao(s.duracaoMinutos)}</small>
                              {desconto(s) > 0 && <b className="cartao-relampago-desconto">−{desconto(s)}%</b>}
                            </span>
                            <strong className="cartao-relampago-nome">{s.nome}</strong>
                            <Preco s={s} className="preco" />
                            <VagasRelampago s={s} />
                            <span className="cartao-relampago-acao">Reservar com desconto</span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                );
              })()}
              <div className="filtro-tipo" role="radiogroup" aria-label="Tipo de veículo">
                {tiposVeiculo.map((t) => (
                  <button
                    type="button"
                    key={t.id}
                    role="radio"
                    aria-checked={tipoVeiculo === t.id}
                    onClick={() => setTipoVeiculo(t.id)}
                  >
                    <Icone n={t.id} />
                    {t.rotulo}
                  </button>
                ))}
              </div>
              {carregandoCatalogo ? (
                <div className="servicos-grade" aria-busy="true">
                  {[0, 1, 2].map((i) => <div key={i} className="servico-card esqueleto" />)}
                </div>
              ) : servicosDoTipo.length === 0 ? (
                <div className="vazio">
                  {servicos.length === 0
                    ? "Nenhum serviço disponível no momento. Volte em breve."
                    : `Nenhum serviço para ${tipoVeiculo === "moto" ? "moto" : "carro"} no momento.`}
                </div>
              ) : (
                <div className="servicos-grade">
                  {servicosDoTipo.map((s) => (
                    <button
                      type="button"
                      key={s.id}
                      className={"servico-card" + (precoPromocao(s) != null ? " em-promocao" : "")}
                      onClick={() => {
                        setServico(String(s.id));
                        setHora("");
                        setEtapaServico("detalhes");
                      }}
                    >
                      <span className="servico-duracao">
                        <Icone n="relogio" />
                        {duracao(s.duracaoMinutos)}
                      </span>
                      <SeloPromocao s={s} />
                      <strong className="servico-nome">{s.nome}</strong>
                      {s.descricao && <span className="servico-resumo">{s.descricao}</span>}
                      <span className="servico-rodape">
                        <Preco s={s} className="preco" />
                        <span className="servico-abrir">Ver detalhes →</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          {secao === "servicos" && etapaServico === "detalhes" && servicoAtual && (
            <section className="servico-pagina">
              <nav className="trilha" aria-label="Caminho">
                <button className="link-trilha" onClick={() => setEtapaServico("lista")}>Serviços</button>
                <span aria-hidden="true">/</span>
                <span>{servicoAtual.tipoVeiculo === "moto" ? "Moto" : "Carro"}</span>
                <span aria-hidden="true">/</span>
                <span aria-current="page">{servicoAtual.nome}</span>
              </nav>
              <div className="servico-grade">
                <div className="servico-principal">
                  <header className="servico-cabecalho">
                    <h1>{servicoAtual.nome}</h1>
                    <ul className="servico-meta">
                      <li><Icone n="relogio" />{duracao(servicoAtual.duracaoMinutos)}</li>
                      <li><Icone n={servicoAtual.tipoVeiculo === "moto" ? "moto" : "carro"} />{servicoAtual.tipoVeiculo === "moto" ? "Para moto" : "Para carro"}</li>
                      {precoPromocao(servicoAtual) != null && (
                        <li className="meta-promocao">Economize {reais(servicoAtual.precoCentavos - precoFinal(servicoAtual))}</li>
                      )}
                    </ul>
                    {servicoAtual.descricao && <p className="servico-descricao">{servicoAtual.descricao}</p>}
                  </header>

                  {servicoAtual.itens?.length > 0 && (
                    <section className="servico-bloco">
                      <h2>O que está incluído</h2>
                      <ul className="lista-incluido">
                        {servicoAtual.itens.map((item) => (
                          <li key={item}><Icone n="check" />{item}</li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {servicoAtual.produtos?.length > 0 && (
                    <section className="servico-bloco">
                      <h2>Produtos utilizados</h2>
                      <ul className="lista-produtos">
                        {servicoAtual.produtos.map((produto) => <li key={produto.id}>{produto.nome}</li>)}
                      </ul>
                    </section>
                  )}

                  <section className="servico-bloco">
                    <h2>Como funciona</h2>
                    <ol className="passos">
                      <li><strong>Escolha o horário</strong><span>Veja os horários livres e reserve em poucos toques.</span></li>
                      <li><strong>Leve o veículo</strong><span>Chegue no horário marcado. Avisamos quando for a sua vez.</span></li>
                      <li><strong>Acompanhe</strong><span>A situação muda sozinha: próximo da fila, lavando e pronto.</span></li>
                      <li><strong>Retire</strong><span>Você recebe um aviso assim que a lavagem terminar.</span></li>
                    </ol>
                  </section>

                  <section className="servico-bloco">
                    <h2>Bom saber</h2>
                    <dl className="bom-saber">
                      <div><dt>Duração</dt><dd>Cerca de {duracao(servicoAtual.duracaoMinutos)}, contando a partir do início do horário.</dd></div>
                      <div><dt>Cancelamento</dt><dd>Você pode cancelar pelo app, sem custo, até o horário marcado.</dd></div>
                      <div><dt>Antes de chegar</dt><dd>Retire objetos de valor do veículo.</dd></div>
                    </dl>
                  </section>

                  {(() => {
                    const outros = servicos.filter((s) => s.id !== servicoAtual.id && (s.tipoVeiculo ?? "carro") === (servicoAtual.tipoVeiculo ?? "carro")).slice(0, 3);
                    return outros.length > 0 && (
                      <section className="servico-bloco">
                        <h2>Outros serviços para {servicoAtual.tipoVeiculo === "moto" ? "moto" : "carro"}</h2>
                        <ul className="outros-servicos">
                          {outros.map((s) => (
                            <li key={s.id}>
                              <button type="button" onClick={() => { setServico(String(s.id)); setHora(""); window.scrollTo({ top: 0 }); }}>
                                <span><strong>{s.nome}</strong><small>{duracao(s.duracaoMinutos)}</small></span>
                                <Preco s={s} />
                              </button>
                            </li>
                          ))}
                        </ul>
                      </section>
                    );
                  })()}
                </div>

                <aside className="reserva-cartao" aria-label="Reservar">
                  <div className="reserva-cartao-preco">
                    <SeloPromocao s={servicoAtual} />
                    <Preco s={servicoAtual} />
                  </div>
                  <VagasRelampago s={servicoAtual} />
                  <dl>
                    <div><dt>Duração</dt><dd>{duracao(servicoAtual.duracaoMinutos)}</dd></div>
                    <div><dt>Veículo</dt><dd>{servicoAtual.tipoVeiculo === "moto" ? "Moto" : "Carro"}</dd></div>
                  </dl>
                  <button className="botao primario largo" onClick={querAgendar}>Escolher horário</button>
                  <p>Cancelamento grátis até o horário marcado.</p>
                </aside>
              </div>
              <div className="barra-acao barra-acao-movel">
                <div>
                  <strong><Preco s={servicoAtual} /></strong>
                  <span>{duracao(servicoAtual.duracaoMinutos)}</span>
                </div>
                <button className="botao primario" onClick={querAgendar}>Escolher horário</button>
              </div>
            </section>
          )}

          {secao === "servicos" && etapaServico === "agendar" && servicoAtual && (
            <section className="agendar">
              <button className="voltar" onClick={() => setEtapaServico("detalhes")}>← {servicoAtual.nome}</button>
              <h1>Reservar horário</h1>
              {carros.length === 0 ? (
                <div className="cartao sem-carro">
                  <div>
                    <strong>Cadastre um carro para continuar</strong>
                    <p className="suave">O modelo e a placa são necessários para concluir a reserva.</p>
                  </div>
                  <button className="botao primario" onClick={() => { setVoltandoDaGaragem(true); trocarSecao("veiculos"); }}>
                    Cadastrar carro
                  </button>
                </div>
              ) : (
                <div className="agendar-grade">
                  <div className="etapas">
                    <section className="cartao etapa">
                      <h2><span>1</span>Veículo</h2>
                      <div className="escolha-carros">
                        {carros.map((c) => (
                          <button type="button" key={c.id} aria-pressed={String(c.id) === veiculo} onClick={() => setVeiculo(String(c.id))}>
                            <strong>{c.modelo}</strong>
                            <Placa placa={c.placa} />
                          </button>
                        ))}
                      </div>
                    </section>
                    <section className="cartao etapa">
                      <h2><span>2</span>Dia</h2>
                      <Calendario
                        hoje={hoje}
                        valor={data}
                        selecionar={(dia) => {
                          setData(dia);
                          setHora("");
                          setHorarios([]);
                          setOcupados([]);
                        }}
                      />
                    </section>
                    <section className="cartao etapa">
                      <h2><span>3</span>Horário</h2>
                      {!data ? (
                        <p className="suave">Escolha um dia para ver os horários.</p>
                      ) : horarios.length === 0 ? (
                        <p className="suave">Não há horários livres em {dataLonga(data)}. Tente outro dia.</p>
                      ) : (
                        <div className="grade-horarios">
                          {horarios.map((h) => (
                            <button type="button" key={h} disabled={ocupados.includes(h)} aria-pressed={hora === h} onClick={() => setHora(h)}>
                              {h}
                              {ocupados.includes(h) && <small>Ocupado</small>}
                            </button>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>
                  <aside className="resumo">
                    <h2>Resumo</h2>
                    <dl>
                      <div><dt>Serviço</dt><dd>{servicoAtual.nome}</dd></div>
                      <div><dt>Veículo</dt><dd>{carroAtual ? `${carroAtual.modelo} · ${carroAtual.placa}` : "—"}</dd></div>
                      <div><dt>Dia</dt><dd>{data ? dataLonga(data) : "—"}</dd></div>
                      <div><dt>Horário</dt><dd>{hora || "—"}</dd></div>
                      <div><dt>Duração</dt><dd>{duracao(servicoAtual.duracaoMinutos)}</dd></div>
                    </dl>
                    <p className="resumo-total"><span>Total</span><strong>{reais(precoFinal(servicoAtual))}</strong></p>
                    {relampago(servicoAtual) && (
                      <small className="aviso-relampago">O preço promocional é garantido apenas se ainda houver vaga e a promoção não tiver terminado no momento da confirmação.</small>
                    )}
                    <button className="botao primario largo" disabled={!veiculo || !data || !hora || agendando} aria-busy={agendando} onClick={agendar}>
                      {agendando ? "Confirmando…" : "Confirmar agendamento"}
                    </button>
                    <small className="suave">O pagamento é feito no lava-jato.</small>
                  </aside>
                </div>
              )}
            </section>
          )}

          {secao === "veiculos" && (
            <>
              <header className="cabecalho">
                <h1>Meus veículos</h1>
                <p>Cadastre seus carros para agendar mais rápido.</p>
              </header>
              <section className="veiculos-grade">
                <form className="cartao form-veiculo" onSubmit={cadastrarCarro}>
                  <h2>Adicionar carro</h2>
                  <label>
                    Modelo
                    <input required maxLength={100} placeholder="Ex.: Honda Civic" value={carro.modelo} onChange={(e) => setCarro({ ...carro, modelo: e.target.value })} />
                  </label>
                  <div className="linha-2">
                    <label>
                      Placa
                      <input required maxLength={12} placeholder="ABC1D23" value={carro.placa} onChange={(e) => setCarro({ ...carro, placa: e.target.value.toUpperCase() })} />
                    </label>
                    <label>
                      <span>
                        Cor <span className="suave">(opcional)</span>
                      </span>
                      <input maxLength={60} placeholder="Ex.: prata" value={carro.cor} onChange={(e) => setCarro({ ...carro, cor: e.target.value })} />
                    </label>
                  </div>
                  {carro.placa && <Placa placa={carro.placa} />}
                  <button className="botao primario" type="submit">Salvar veículo</button>
                </form>
                <div className="lista">
                  {carros.length === 0 ? (
                    <div className="vazio">Nenhum veículo ainda. Adicione o primeiro ao lado.</div>
                  ) : (
                    carros.map((c) => (
                      <article className="cartao veiculo" key={c.id}>
                        <div>
                          <strong>{c.modelo}</strong>
                          <span className="suave">{c.cor || "Cor não informada"}</span>
                        </div>
                        <Placa placa={c.placa} />
                        <button
                          className={`botao ${veiculo === String(c.id) ? "selecionado" : "secundario"}`}
                          onClick={() => {
                            setVeiculo(String(c.id));
                            setMensagem(`${c.modelo} selecionado para o próximo agendamento.`);
                          }}
                        >
                          {veiculo === String(c.id) ? "Selecionado" : "Usar no agendamento"}
                        </button>
                      </article>
                    ))
                  )}
                </div>
              </section>
            </>
          )}

          {secao === "agendamentos" && (
            <>
              <header className="cabecalho com-acao">
                <div>
                  <h1>Agendamentos</h1>
                  <p>A situação de cada lavagem se atualiza sozinha.</p>
                </div>
                <button className="botao primario" onClick={() => { trocarSecao("servicos"); setEtapaServico("lista"); }}>
                  Novo agendamento
                </button>
              </header>
              {carros.length > 1 && (
                <label className="filtro">
                  Veículo
                  <select
                    value={filtroHistorico}
                    onChange={(e) => {
                      setPaginaHistorico(1);
                      setFiltroHistorico(e.target.value);
                    }}
                  >
                    <option value="">Todos</option>
                    {carros.map((c) => (
                      <option key={c.id} value={c.placa}>{c.modelo} · {c.placa}</option>
                    ))}
                  </select>
                </label>
              )}
              {consultando ? (
                <p role="status" className="suave">Consultando suas lavagens…</p>
              ) : reservasVisiveis.length === 0 ? (
                <div className="vazio">
                  Você ainda não tem agendamentos.{" "}
                  <button className="link" onClick={() => trocarSecao("servicos")}>Agendar uma lavagem</button>
                </div>
              ) : (
                <>
                  {grupos.agora.length > 0 && (
                    <section className="grupo-reservas" aria-labelledby="grupo-agora">
                      <h2 id="grupo-agora">Agora</h2>
                      <div className="reservas">{grupos.agora.map((r) => <CartaoReserva key={r.id} r={r} hoje={hoje} destaque />)}</div>
                    </section>
                  )}
                  {grupos.hoje.length > 0 && (
                    <section className="grupo-reservas" aria-labelledby="grupo-hoje">
                      <h2 id="grupo-hoje">Hoje</h2>
                      <div className="reservas">{grupos.hoje.map((r) => <CartaoReserva key={r.id} r={r} hoje={hoje} aoCancelar={setCancelando} />)}</div>
                    </section>
                  )}
                  {grupos.proximos.length > 0 && (
                    <section className="grupo-reservas" aria-labelledby="grupo-proximos">
                      <h2 id="grupo-proximos">Próximos dias</h2>
                      <div className="reservas">{grupos.proximos.map((r) => <CartaoReserva key={r.id} r={r} hoje={hoje} aoCancelar={setCancelando} />)}</div>
                    </section>
                  )}
                  {grupos.agora.length + grupos.hoje.length + grupos.proximos.length === 0 && (
                    <div className="vazio">
                      Nenhuma lavagem marcada.{" "}
                      <button className="link" onClick={() => trocarSecao("servicos")}>Agendar uma lavagem</button>
                    </div>
                  )}
                  {grupos.historico.length > 0 && (
                    <details className="grupo-reservas historico">
                      <summary>
                        <h2>Lavagens anteriores</h2>
                        <span>Mostrar {grupos.historico.length}</span>
                      </summary>
                      <div className="reservas">{grupos.historico.map((r) => <CartaoReserva key={r.id} r={r} hoje={hoje} />)}</div>
                    </details>
                  )}
                </>
              )}
              {cancelando && (
                <div className="janela-fundo" onMouseDown={(e) => { if (e.target === e.currentTarget) fecharCancelamento(); }}>
                  <section className="janela" role="alertdialog" aria-modal="true" aria-labelledby="titulo-cancelar" aria-describedby="texto-cancelar"
                    onKeyDown={(e) => { if (e.key === "Escape") fecharCancelamento(); }}>
                    <h2 id="titulo-cancelar">Cancelar este agendamento?</h2>
                    <p id="texto-cancelar">
                      <strong>{cancelando.servico}</strong>
                      <br />
                      {diaPorExtenso(cancelando.data, hoje)}, das {cancelando.inicio} às {cancelando.fim}
                      <br />
                      {cancelando.modelo || cancelando.veiculo}{cancelando.placa ? ` · ${cancelando.placa}` : ""}
                    </p>
                    <label>
                      Quer contar o motivo? <span className="suave">(não é obrigatório)</span>
                      <textarea value={motivoCancelamento} maxLength={300} rows={3} onChange={(e) => setMotivoCancelamento(e.target.value)} placeholder="Ex.: não vou conseguir ir nesse dia" />
                    </label>
                    {erroCancelamento && <p role="alert" className="aviso-erro">{erroCancelamento}</p>}
                    <div className="janela-acoes">
                      <button type="button" className="botao secundario" autoFocus disabled={enviandoCancelamento} onClick={fecharCancelamento}>
                        Não, manter
                      </button>
                      <button type="button" className="botao perigo" disabled={enviandoCancelamento} onClick={confirmarCancelamento}>
                        {enviandoCancelamento ? "Cancelando…" : "Sim, cancelar"}
                      </button>
                    </div>
                  </section>
                </div>
              )}
              {(paginaHistorico > 1 || reservas.length > 50) && (
                <div className="paginacao">
                  <button className="botao secundario" disabled={paginaHistorico === 1} onClick={() => setPaginaHistorico((p) => p - 1)}>Anterior</button>
                  <span>Página {paginaHistorico}</span>
                  <button className="botao secundario" disabled={reservas.length <= 50} onClick={() => setPaginaHistorico((p) => p + 1)}>Próxima</button>
                </div>
              )}
            </>
          )}

          {secao === "conta" && (
            <>
              <header className="cabecalho">
                <h1>Minha conta</h1>
              </header>
              <section className="cartao conta">
                <div className="conta-topo">
                  <span className="inicial" aria-hidden="true">{perfil?.nome?.charAt(0).toUpperCase() || "C"}</span>
                  <div>
                    <strong>{perfil?.nome || "Cliente SpeedJato"}</strong>
                    <span className="suave">{perfil?.email}</span>
                  </div>
                </div>
                {carregandoPerfil ? (
                  <p role="status" className="suave">Carregando seus dados…</p>
                ) : erroPerfil ? (
                  <div>
                    <p className="aviso-erro" role="alert">{erroPerfil}</p>
                    <button className="botao secundario" onClick={() => setTentativaPerfil((n) => n + 1)}>Tentar novamente</button>
                  </div>
                ) : (
                  perfil && (
                    <dl className="conta-dados">
                      <div><dt>Nome</dt><dd>{perfil.nome}</dd></div>
                      <div><dt>E-mail</dt><dd>{perfil.email}</dd></div>
                      <div><dt>Veículos</dt><dd>{carros.length === 1 ? "1 cadastrado" : `${carros.length} cadastrados`}</dd></div>
                    </dl>
                  )
                )}
                <div className="conta-acoes">
                  <button className="botao secundario" onClick={() => trocarSecao("veiculos")}>Ver veículos</button>
                  <button className="botao secundario" onClick={sair}>Sair da conta</button>
                </div>
              </section>
            </>
          )}

          {secao === "avisos" && (
            <>
              <header className="cabecalho">
                <h1>Avisos</h1>
                <p>Confirmações, lembretes e andamento da lavagem.</p>
              </header>
              {push && push !== "indisponivel" && (
                <section className="cartao push-cartao">
                  <div>
                    <strong>Notificações no celular</strong>
                    <span>
                      {push === "ligado" && "Ligadas neste aparelho. Você recebe cada aviso mesmo com o site fechado."}
                      {push === "desligado" && "Receba no celular quando seu horário for confirmado e quando o carro estiver pronto."}
                      {push === "bloqueado" && "O navegador bloqueou as notificações deste site. Libere nas configurações do navegador."}
                      {push === "precisa-instalar" && "No iPhone, toque em Compartilhar e depois em Adicionar à Tela de Início. Abra o SpeedJato por lá e ative aqui."}
                    </span>
                  </div>
                  {push === "desligado" && (
                    <button className="botao primario" disabled={ativandoPush} onClick={ligarNotificacoes}>
                      {ativandoPush ? "Ativando…" : "Ativar notificações"}
                    </button>
                  )}
                  {push === "ligado" && (
                    <button className="botao secundario" disabled={ativandoPush} onClick={desligarNotificacoes}>
                      Desligar
                    </button>
                  )}
                </section>
              )}
              {(() => {
                const ontem = new Date(`${hoje}T12:00:00Z`);
                ontem.setUTCDate(ontem.getUTCDate() - 1);
                const iniciosSemana = new Date(`${hoje}T12:00:00Z`);
                iniciosSemana.setUTCDate(iniciosSemana.getUTCDate() - 6);
                const limite7 = iniciosSemana.toISOString().slice(0, 10);
                const diaDe = (a: Aviso) => a.criadoEm.slice(0, 10);
                const filtros = [
                  { id: "hoje", rotulo: "Hoje", lista: avisos.filter((a) => diaDe(a) === hoje) },
                  { id: "7dias", rotulo: "7 dias", lista: avisos.filter((a) => diaDe(a) >= limite7) },
                  { id: "todos", rotulo: "Todos", lista: avisos },
                ] as const;
                const atual = filtros.find((f) => f.id === periodoAvisos) ?? filtros[0];
                const grupos: { dia: string; itens: Aviso[] }[] = [];
                for (const a of atual.lista) {
                  const dia = diaDe(a);
                  const grupo = grupos.find((g) => g.dia === dia);
                  if (grupo) grupo.itens.push(a);
                  else grupos.push({ dia, itens: [a] });
                }
                const tituloDia = (dia: string) =>
                  dia === hoje ? "Hoje" : dia === ontem.toISOString().slice(0, 10) ? "Ontem" : (() => { const t = dataLonga(dia); return t.charAt(0).toUpperCase() + t.slice(1); })();
                return (
                  <>
                    <div className="filtro-avisos" role="tablist" aria-label="Período dos avisos">
                      {filtros.map((f) => (
                        <button key={f.id} type="button" role="tab" aria-selected={periodoAvisos === f.id} onClick={() => setPeriodoAvisos(f.id)}>
                          {f.rotulo}
                          <small>{f.lista.length}</small>
                        </button>
                      ))}
                    </div>
                    {grupos.length === 0 ? (
                      <div className="vazio avisos-vazio">
                        {avisos.length === 0
                          ? "Você verá aqui as atualizações dos seus agendamentos."
                          : periodoAvisos === "hoje"
                            ? "Nenhum aviso hoje."
                            : "Nenhum aviso nos últimos 7 dias."}
                        {avisos.length > 0 && periodoAvisos !== "todos" && (
                          <>
                            {" "}
                            <button className="link" onClick={() => setPeriodoAvisos("todos")}>Ver todos</button>
                          </>
                        )}
                      </div>
                    ) : (
                      grupos.map((g) => (
                        <section key={g.dia} className="avisos-dia" aria-labelledby={`dia-${g.dia}`}>
                          <h2 id={`dia-${g.dia}`}>{tituloDia(g.dia)}</h2>
                          <div className="cartao avisos">
                            {g.itens.map((a) => (
                              <article key={a.id} data-novo={avisosDestacados.includes(a.id) || undefined}>
                                <span className="ponto" aria-hidden="true" />
                                <div>
                                  <p>{a.mensagem.replace(/(\d{4})-(\d{2})-(\d{2})/g, "$3/$2/$1")}</p>
                                  <time dateTime={a.criadoEm.replace(" ", "T")}>{a.criadoEm.slice(11, 16)}</time>
                                </div>
                              </article>
                            ))}
                          </div>
                        </section>
                      ))
                    )}
                  </>
                );
              })()}
            </>
          )}
        </div>

        <footer className="rodape">
          <span>© {new Date().getFullYear()} SpeedJato</span>
          <span>
            Feito por{" "}
            <a href="https://chonnostech.com" target="_blank" rel="noopener noreferrer">Chonnos Tech</a>
          </span>
        </footer>
      </div>
    </main>
  );
}
