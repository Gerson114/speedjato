"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { acompanhar } from "../acompanhar";
import { mensagem, reais, tiposVeiculo, type Requisitar, type Servico } from "./base";

type Ganhador = { reservaId: number; cliente: string; data: string; inicio: string; status: "pendente" | "confirmado" | "cancelado" };
type Promocao = {
  id: number;
  servicoId: number;
  servico: string;
  precoNormalCentavos: number;
  precoCentavos: number;
  vagas: number;
  usadas: number;
  ativa: boolean;
  situacao: "agendada" | "ativa" | "expirada" | "encerrada";
  criadaEm: string;
  iniciaEm: string;
  terminaEm: string | null;
  ganhadores: Ganhador[];
};

const dataCurta = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

// "AAAA-MM-DDTHH:MM" no horário do lava-jato, o formato do <input type="datetime-local">.
function campoHorario(d: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(d).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
// Fim do dia de hoje no lava-jato (23:59).
const fimDoDia = () => campoHorario(new Date()).slice(0, 10) + "T23:59";

// "03/12 10:00 até 18:00" ou "03/12 10:00 até 04/12 09:00".
function janela(p: Promocao) {
  const [diaInicio, horaInicio] = p.iniciaEm.split(" ");
  const inicio = `${dataCurta(diaInicio).slice(0, 5)} ${horaInicio}`;
  if (!p.terminaEm) return `Desde ${inicio} · sem horário para acabar`;
  const [diaFim, horaFim] = p.terminaEm.split(" ");
  return `${inicio} até ${diaFim === diaInicio ? horaFim : `${dataCurta(diaFim).slice(0, 5)} ${horaFim}`}`;
}

// Aba "Relâmpago": o administrador escolhe o serviço, o preço e quantas
// pessoas pagam esse preço. Só as primeiras reservas até esse número ganham.
export default function Promocoes({ requisitar }: { requisitar: Requisitar }) {
  const [promocoes, setPromocoes] = useState<Promocao[] | null>(null);
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [servicoId, setServicoId] = useState("");
  const [comecaAgora, setComecaAgora] = useState(true);
  const [iniciaEm, setIniciaEm] = useState("");
  const [terminaEm, setTerminaEm] = useState("");
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [ocupado, setOcupado] = useState(false);
  // O estado só muda no próximo render; o ref barra o segundo clique na hora.
  const enviando = useRef(false);
  const [versao, setVersao] = useState(0);

  useEffect(
    () => acompanhar((signal) => requisitar<Promocao[]>("promocoes", "GET", undefined, signal), setPromocoes, (e) => setErro(mensagem(e))),
    [requisitar, versao],
  );
  useEffect(
    () => acompanhar((signal) => requisitar<Servico[]>("servicos", "GET", undefined, signal), setServicos, (e) => setErro(mensagem(e))),
    [requisitar],
  );

  const escolhido = servicos.find((s) => String(s.id) === servicoId);
  const precoAtual = escolhido ? escolhido.precoPromocionalCentavos ?? escolhido.precoCentavos : 0;
  const ativas = promocoes?.filter((p) => p.situacao === "ativa" || p.situacao === "agendada") ?? [];
  const encerradas = promocoes?.filter((p) => p.situacao === "expirada" || p.situacao === "encerrada") ?? [];
  // Atalhos do término, contados a partir do início escolhido.
  function terminarEm(horas: number) {
    const base = !comecaAgora && iniciaEm ? new Date(`${iniciaEm}:00-03:00`) : new Date();
    setTerminaEm(campoHorario(new Date(base.getTime() + horas * 3600_000)));
  }
  const substitui = ativas.some((p) => String(p.servicoId) === servicoId);

  async function criar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (enviando.current || !escolhido) return;
    const form = e.currentTarget;
    const dados = new FormData(form);
    const precoCentavos = Math.round(Number(dados.get("preco")) * 100);
    const vagas = Number(dados.get("vagas"));
    if (!(precoCentavos >= 0 && precoCentavos < precoAtual)) {
      setErro(`O preço promocional deve ser menor que ${reais(precoAtual)}.`);
      return;
    }
    const inicio = comecaAgora ? "" : iniciaEm;
    if (!comecaAgora && !inicio) {
      setErro("Escolha quando a promoção começa.");
      return;
    }
    if (terminaEm && terminaEm <= (inicio || campoHorario(new Date()))) {
      setErro("O término deve ser depois do início.");
      return;
    }
    enviando.current = true;
    setOcupado(true);
    setErro("");
    setAviso("");
    try {
      await requisitar("promocoes", "POST", { servicoId: escolhido.id, precoCentavos, vagas, iniciaEm: inicio, terminaEm });
      form.reset();
      setServicoId("");
      setComecaAgora(true);
      setIniciaEm("");
      setTerminaEm("");
      const quando = inicio ? `Começa em ${dataCurta(inicio)} às ${inicio.slice(11)}` : "Já está no ar";
      const ate = terminaEm ? ` e termina em ${dataCurta(terminaEm)} às ${terminaEm.slice(11)}` : "";
      setAviso(`${quando}${ate}: as ${vagas} primeiras pessoas que agendarem ${escolhido.nome} pagam ${reais(precoCentavos)}.`);
      setVersao((v) => v + 1);
    } catch (e) {
      setErro(mensagem(e));
    } finally {
      enviando.current = false;
      setOcupado(false);
    }
  }

  async function encerrar(p: Promocao) {
    if (enviando.current) return;
    enviando.current = true;
    setOcupado(true);
    setErro("");
    setAviso("");
    try {
      await requisitar(`promocoes/${p.id}/encerrar`, "POST", {});
      setAviso(`Promoção de ${p.servico} encerrada. Quem já agendou mantém o preço.`);
      setVersao((v) => v + 1);
    } catch (e) {
      setErro(mensagem(e));
    } finally {
      enviando.current = false;
      setOcupado(false);
    }
  }

  return (
    <section className="promocoes">
      <div className="titulo">
        <div>
          <h1>Promoção</h1>
          <p>Escolha o serviço, o preço e quantas pessoas pagam esse valor. Só as primeiras que agendarem ganham a promoção.</p>
        </div>
      </div>
      {erro && <p className="erro" role="alert">{erro}</p>}
      {aviso && <p className="aviso-confirmado" role="status">{aviso}</p>}

      <form className="quadro promocao-form" onSubmit={criar}>
        <h2>Nova promoção</h2>
        <div className="promocao-campos">
          <label>
            Serviço
            <select value={servicoId} onChange={(e) => setServicoId(e.target.value)} required>
              <option value="">Escolha o serviço</option>
              {tiposVeiculo.map((t) => {
                const lista = servicos.filter((s) => (s.tipoVeiculo || "carro") === t.id);
                return lista.length ? (
                  <optgroup key={t.id} label={t.rotulo}>
                    {lista.map((s) => (
                      <option key={s.id} value={s.id}>{s.nome} · {reais(s.precoPromocionalCentavos ?? s.precoCentavos)}</option>
                    ))}
                  </optgroup>
                ) : null;
              })}
            </select>
          </label>
          <label>
            Preço promocional (R$)
            <input name="preco" type="number" min="0" step="0.01" required placeholder="Ex. 29,90" />
            {escolhido && <small>Preço atual: {reais(precoAtual)}</small>}
          </label>
          <label>
            Quantas pessoas
            <input name="vagas" type="number" min="1" max="1000" step="1" required placeholder="Ex. 10" />
            <small>As primeiras a agendar pagam o preço promocional.</small>
          </label>
        </div>
        <div className="promocao-campos promocao-horario">
          <fieldset>
            <legend>Começa</legend>
            <label className="promocao-opcao">
              <input type="radio" name="comeca" checked={comecaAgora} onChange={() => setComecaAgora(true)} />
              Agora
            </label>
            <label className="promocao-opcao">
              <input type="radio" name="comeca" checked={!comecaAgora} onChange={() => { setComecaAgora(false); if (!iniciaEm) setIniciaEm(campoHorario(new Date(Date.now() + 3600_000))); }} />
              Em outro horário
            </label>
            {!comecaAgora && (
              <input type="datetime-local" aria-label="Início da promoção" value={iniciaEm} min={campoHorario(new Date())} onChange={(e) => setIniciaEm(e.target.value)} required />
            )}
          </fieldset>
          <fieldset>
            <legend>Termina</legend>
            <input type="datetime-local" aria-label="Fim da promoção" value={terminaEm} min={iniciaEm && !comecaAgora ? iniciaEm : campoHorario(new Date())} onChange={(e) => setTerminaEm(e.target.value)} />
            <div className="promocao-atalhos">
              <button type="button" onClick={() => terminarEm(1)}>+1 h</button>
              <button type="button" onClick={() => terminarEm(2)}>+2 h</button>
              <button type="button" onClick={() => terminarEm(4)}>+4 h</button>
              <button type="button" onClick={() => setTerminaEm(fimDoDia())}>Fim do dia</button>
              {terminaEm && <button type="button" onClick={() => setTerminaEm("")}>Sem fim</button>}
            </div>
            <small>{terminaEm ? `Expira em ${dataCurta(terminaEm)} às ${terminaEm.slice(11)}.` : "Vazio: vale até acabarem as vagas ou você encerrar."}</small>
          </fieldset>
        </div>
        {substitui && (
          <p className="promocao-alerta">
            {comecaAgora
              ? "Este serviço já tem promoção no ar ou agendada. A que estiver no ar será encerrada agora e trocada por esta."
              : "Este serviço já tem promoção. A que estiver no ar vai até o início desta; uma agendada no mesmo horário será trocada por esta."}
          </p>
        )}
        <div className="funcionario-acoes">
          <button className="primario" disabled={ocupado || !escolhido}>{ocupado ? "Salvando…" : "Lançar promoção"}</button>
        </div>
      </form>

      {!promocoes ? (
        <div className="quadro vazio" role="status">Carregando…</div>
      ) : (
        <>
          <h2 className="promocao-secao">Ativas e agendadas</h2>
          {ativas.length === 0 ? (
            <div className="quadro vazio-funcionarios"><p>Nenhuma promoção no ar.</p></div>
          ) : (
            <div className="lista-promocoes">
              {ativas.map((p) => <CartaoPromocao key={p.id} p={p} ocupado={ocupado} encerrar={() => encerrar(p)} />)}
            </div>
          )}
          {encerradas.length > 0 && (
            <>
              <h2 className="promocao-secao">Encerradas e expiradas</h2>
              <div className="lista-promocoes">
                {encerradas.map((p) => <CartaoPromocao key={p.id} p={p} ocupado={ocupado} />)}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

function CartaoPromocao({ p, ocupado, encerrar }: { p: Promocao; ocupado: boolean; encerrar?: () => void }) {
  const restantes = Math.max(0, p.vagas - p.usadas);
  const ganhadores = p.ganhadores.filter((g) => g.status !== "cancelado");
  const aberta = p.situacao === "ativa" || p.situacao === "agendada";
  const status =
    p.situacao === "encerrada" ? "Encerrada"
    : p.situacao === "expirada" ? "Expirada"
    : p.situacao === "agendada" ? "Agendada"
    : restantes === 0 ? "Esgotada"
    : `${restantes} de ${p.vagas} vagas`;
  return (
    <article className="quadro promocao" data-ativa={aberta} data-situacao={p.situacao}>
      <div className="funcionario-topo">
        <div>
          <h3>{p.servico}</h3>
          <span>
            <s>{reais(p.precoNormalCentavos)}</s> <b className="preco-promocao">{reais(p.precoCentavos)}</b>
          </span>
          <span className="promocao-janela">{janela(p)}</span>
        </div>
        <span className="promocao-status">{status}</span>
      </div>
      <div className="promocao-barra" role="progressbar" aria-valuemin={0} aria-valuemax={p.vagas} aria-valuenow={p.usadas} aria-label="Vagas usadas">
        <span style={{ width: `${Math.min(100, (p.usadas / p.vagas) * 100)}%` }} />
      </div>
      <p className="promocao-contagem">{p.usadas} de {p.vagas} pessoas garantiram o preço</p>
      {ganhadores.length > 0 && (
        <ol className="promocao-ganhadores">
          {ganhadores.map((g) => (
            <li key={g.reservaId}>
              <strong>{g.cliente}</strong>
              <span>{dataCurta(g.data)} às {g.inicio}{g.status === "pendente" ? " · aguardando confirmação" : ""}</span>
            </li>
          ))}
        </ol>
      )}
      {encerrar && aberta && (
        <div className="funcionario-acoes">
          <button type="button" className="secundario" disabled={ocupado} onClick={encerrar}>Encerrar promoção</button>
        </div>
      )}
    </article>
  );
}
