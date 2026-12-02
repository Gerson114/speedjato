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
  criadaEm: string;
  ganhadores: Ganhador[];
};

const dataCurta = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

// Aba "Relâmpago": o administrador escolhe o serviço, o preço e quantas
// pessoas pagam esse preço. Só as primeiras reservas até esse número ganham.
export default function Promocoes({ requisitar }: { requisitar: Requisitar }) {
  const [promocoes, setPromocoes] = useState<Promocao[] | null>(null);
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [servicoId, setServicoId] = useState("");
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
  const ativas = promocoes?.filter((p) => p.ativa) ?? [];
  const encerradas = promocoes?.filter((p) => !p.ativa) ?? [];
  const substitui = ativas.some((p) => String(p.servicoId) === servicoId);

  async function criar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (enviando.current || !escolhido) return;
    const form = e.currentTarget;
    const dados = new FormData(form);
    const precoCentavos = Math.round(Number(dados.get("preco")) * 100);
    const vagas = Number(dados.get("vagas"));
    if (!(precoCentavos >= 0 && precoCentavos < precoAtual)) {
      setErro(`O preço relâmpago deve ser menor que ${reais(precoAtual)}.`);
      return;
    }
    enviando.current = true;
    setOcupado(true);
    setErro("");
    setAviso("");
    try {
      await requisitar("promocoes", "POST", { servicoId: escolhido.id, precoCentavos, vagas });
      form.reset();
      setServicoId("");
      setAviso(`Promoção relâmpago no ar: as ${vagas} primeiras pessoas que agendarem ${escolhido.nome} pagam ${reais(precoCentavos)}.`);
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
          <h1>Promoção relâmpago</h1>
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
            Preço relâmpago (R$)
            <input name="preco" type="number" min="0" step="0.01" required placeholder="Ex. 29,90" />
            {escolhido && <small>Preço atual: {reais(precoAtual)}</small>}
          </label>
          <label>
            Quantas pessoas
            <input name="vagas" type="number" min="1" max="1000" step="1" required placeholder="Ex. 10" />
            <small>As primeiras a agendar pagam o preço relâmpago.</small>
          </label>
        </div>
        {substitui && <p className="promocao-alerta">Este serviço já tem uma promoção ativa. Ela será encerrada e trocada por esta.</p>}
        <div className="funcionario-acoes">
          <button className="primario" disabled={ocupado || !escolhido}>{ocupado ? "Salvando…" : "Lançar promoção"}</button>
        </div>
      </form>

      {!promocoes ? (
        <div className="quadro vazio" role="status">Carregando…</div>
      ) : (
        <>
          <h2 className="promocao-secao">Ativas</h2>
          {ativas.length === 0 ? (
            <div className="quadro vazio-funcionarios"><p>Nenhuma promoção relâmpago no ar.</p></div>
          ) : (
            <div className="lista-promocoes">
              {ativas.map((p) => <CartaoPromocao key={p.id} p={p} ocupado={ocupado} encerrar={() => encerrar(p)} />)}
            </div>
          )}
          {encerradas.length > 0 && (
            <>
              <h2 className="promocao-secao">Encerradas</h2>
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
  return (
    <article className="quadro promocao" data-ativa={p.ativa}>
      <div className="funcionario-topo">
        <div>
          <h3>{p.servico}</h3>
          <span>
            <s>{reais(p.precoNormalCentavos)}</s> <b className="preco-promocao">{reais(p.precoCentavos)}</b> · criada em {dataCurta(p.criadaEm)}
          </span>
        </div>
        <span className="promocao-status">{!p.ativa ? "Encerrada" : restantes === 0 ? "Esgotada" : `${restantes} de ${p.vagas} vagas`}</span>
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
      {encerrar && (
        <div className="funcionario-acoes">
          <button type="button" className="secundario" disabled={ocupado} onClick={encerrar}>Encerrar promoção</button>
        </div>
      )}
    </article>
  );
}
