"use client";
import { useEffect, useState } from "react";
import { acompanhar } from "../acompanhar";
import { Icone, contato, mensagem, reais, type Requisitar } from "./base";

type Cancelamento = {
  id: number;
  cliente: string;
  email: string;
  servico: string;
  data: string;
  inicio: string;
  fim: string;
  veiculo: string;
  placa: string;
  precoCentavos: number;
  canceladoPor: "cliente" | "admin";
  canceladoEm?: string;
  motivo: string;
};
type Resposta = {
  cancelamentos: Cancelamento[];
  clientes: { cliente: string; email: string; quantidade: number }[];
};

const quemOpcoes = [
  { id: "todos", rotulo: "Todos" },
  { id: "cliente", rotulo: "Pelo cliente" },
  { id: "admin", rotulo: "Pelo lava-jato" },
] as const;

const dataBr = (iso: string) => iso.split("-").reverse().join("/");
const momentoBr = (valor: string) => {
  const [dia, hora] = valor.split(" ");
  return `${dataBr(dia)} às ${hora}`;
};

export function Cancelados({ requisitar }: { requisitar: Requisitar }) {
  const [periodo, setPeriodo] = useState("30dias");
  const [quem, setQuem] = useState<(typeof quemOpcoes)[number]["id"]>("todos");
  const [dados, setDados] = useState<Resposta | null>(null);
  const [erro, setErro] = useState("");
  useEffect(() => {
    const params = new URLSearchParams({ periodo, quem });
    return acompanhar(
      (signal) => requisitar<Resposta>("cancelamentos?" + params, "GET", undefined, signal),
      (d) => { setDados(d); setErro(""); },
      (e) => setErro(mensagem(e)),
    );
  }, [periodo, quem, requisitar]);

  const lista = dados?.cancelamentos ?? [];
  const pelosClientes = lista.filter((c) => c.canceladoPor === "cliente");
  const valorPerdido = lista.reduce((total, c) => total + c.precoCentavos, 0);

  return (
    <section className="cancelados" id="cancelados">
      <div className="dash-cabecalho">
        <div>
          <p className="dash-etiqueta">CANCELAMENTOS</p>
          <h2>Quem desistiu do horário</h2>
        </div>
        <select aria-label="Período dos cancelamentos" value={periodo} onChange={(e) => { setDados(null); setPeriodo(e.target.value); }}>
          <option value="7dias">Últimos 7 dias</option>
          <option value="30dias">Últimos 30 dias</option>
          <option value="90dias">Últimos 90 dias</option>
        </select>
      </div>
      {erro && <p className="erro" role="alert">{erro}</p>}
      <div className="dash-cartoes cancelados-resumo">
        <article><span>Cancelamentos</span><strong>{dados ? lista.length : "—"}</strong></article>
        <article><span>Cancelados pelo cliente</span><strong>{dados ? pelosClientes.length : "—"}</strong></article>
        <article className="cancelados-valor"><span>Valor que deixou de entrar</span><strong>{dados ? reais(valorPerdido) : "—"}</strong></article>
      </div>

      {dados && dados.clientes.length > 0 && (
        <div className="quadro cancelados-clientes">
          <div className="quadro-topo"><h2>Clientes que mais cancelam</h2></div>
          <ul>
            {dados.clientes.map((c) => (
              <li key={c.email}>
                <div><strong>{c.cliente}</strong><span>{contato(c.email)}</span></div>
                <b>{c.quantidade} {c.quantidade === 1 ? "cancelamento" : "cancelamentos"}</b>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="quadro">
        <div className="quadro-topo">
          <h2>Agendamentos cancelados</h2>
          <span className="contagem">{lista.length}</span>
          <div className="filtro-tipo direita" role="group" aria-label="Quem cancelou">
            {quemOpcoes.map((q) => (
              <button key={q.id} type="button" aria-pressed={quem === q.id} onClick={() => setQuem(q.id)}>{q.rotulo}</button>
            ))}
          </div>
        </div>
        {!dados ? (
          <div className="vazio"><p>Carregando…</p></div>
        ) : lista.length === 0 ? (
          <div className="vazio">
            <div className="icone-bloco"><Icone nome="cancelado" /></div>
            <h3>Nenhum cancelamento</h3>
            <p>Não houve cancelamentos neste período.</p>
          </div>
        ) : (
          <div className="rolagem">
            <table className="tabela-cartoes">
              <thead>
                <tr><th>Cliente</th><th>Horário marcado</th><th>Serviço e veículo</th><th>Quem cancelou</th><th>Motivo</th></tr>
              </thead>
              <tbody>
                {lista.map((c) => (
                  <tr key={c.id}>
                    <td data-rotulo="Cliente"><strong>{c.cliente}</strong><br /><small className="suave-admin">{contato(c.email)}</small></td>
                    <td className="horario" data-rotulo="Horário">{dataBr(c.data)}<br /><small className="suave-admin">{c.inicio}–{c.fim}</small></td>
                    <td data-rotulo="Serviço">{c.servico} · {reais(c.precoCentavos)}<br /><small className="suave-admin">{c.veiculo}{c.placa ? ` · ${c.placa}` : ""}</small></td>
                    <td data-rotulo="Cancelou">
                      <span className={"quem-cancelou quem-" + c.canceladoPor}>{c.canceladoPor === "cliente" ? "Cliente" : "Lava-jato"}</span>
                      {c.canceladoEm && <><br /><small className="suave-admin">{momentoBr(c.canceladoEm)}</small></>}
                    </td>
                    <td className="motivo" data-rotulo="Motivo">{c.motivo || <span className="suave-admin">Não informado</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
