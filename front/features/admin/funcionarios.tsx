"use client";
import { useEffect, useState, type FormEvent } from "react";
import { acompanhar } from "../acompanhar";
import { mensagem, type Requisitar } from "./base";

export type AbaPainel = "agenda" | "historico" | "visao" | "servicos" | "config" | "estoque" | "promocoes";

// Nomes das abas como aparecem no menu.
export const abasLiberaveis: { id: AbaPainel; rotulo: string }[] = [
  { id: "agenda", rotulo: "Agenda do dia" },
  { id: "historico", rotulo: "Histórico" },
  { id: "visao", rotulo: "Visão geral" },
  { id: "servicos", rotulo: "Serviços" },
  { id: "config", rotulo: "Funcionamento" },
  { id: "estoque", rotulo: "Estoque" },
  { id: "promocoes", rotulo: "Promoção relâmpago" },
];

type Funcionario = { id: number; nome: string; email: string; abas: AbaPainel[]; ativo: boolean };

function EscolherAbas({ marcadas, mudar }: { marcadas: AbaPainel[]; mudar: (abas: AbaPainel[]) => void }) {
  return (
    <fieldset className="abas-funcionario">
      <legend>Abas que pode usar</legend>
      {abasLiberaveis.map((a) => (
        <label key={a.id}>
          <input
            type="checkbox"
            checked={marcadas.includes(a.id)}
            onChange={(e) => mudar(e.target.checked ? [...marcadas, a.id] : marcadas.filter((x) => x !== a.id))}
          />
          {a.rotulo}
        </label>
      ))}
    </fieldset>
  );
}

// Cartão de um funcionário: edita nome, abas, bloqueio e senha.
function CartaoFuncionario({ f, requisitar, salvo, removido }: {
  f: Funcionario;
  requisitar: Requisitar;
  salvo: (f: Funcionario) => void;
  removido: (id: number) => void;
}) {
  const [nome, setNome] = useState(f.nome);
  const [abas, setAbas] = useState<AbaPainel[]>(f.abas);
  const [ativo, setAtivo] = useState(f.ativo);
  const [senha, setSenha] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [confirmarRemocao, setConfirmarRemocao] = useState(false);
  const mudou = nome !== f.nome || ativo !== f.ativo || senha !== "" || [...abas].sort().join() !== [...f.abas].sort().join();

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setErro("");
    setOk("");
    try {
      const novo = await requisitar<Funcionario>("funcionarios/" + f.id, "PUT", { nome, abas, ativo, senha });
      setSenha("");
      setOk("Alterações salvas.");
      salvo(novo);
    } catch (e) {
      setErro(mensagem(e));
    } finally {
      setOcupado(false);
    }
  }
  async function remover() {
    setOcupado(true);
    setErro("");
    try {
      await requisitar("funcionarios/" + f.id, "DELETE");
      removido(f.id);
    } catch (e) {
      setErro(mensagem(e));
      setConfirmarRemocao(false);
    } finally {
      setOcupado(false);
    }
  }
  return (
    <form className="quadro funcionario" onSubmit={salvar}>
      <div className="funcionario-topo">
        <div>
          <strong>{f.nome}</strong>
          <span>{f.email}</span>
        </div>
        <span className={ativo ? "selo-ativo" : "selo-inativo"}>{ativo ? "Ativo" : "Desativado"}</span>
      </div>
      <div className="funcionario-campos">
        <label>Nome<input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={120} required /></label>
        <label>Nova senha<input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="Deixe vazio para manter" minLength={8} maxLength={72} autoComplete="new-password" /></label>
      </div>
      <EscolherAbas marcadas={abas} mudar={setAbas} />
      <label className="funcionario-ativo">
        <input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} />
        Conta ativa (desmarque para bloquear o acesso)
      </label>
      {erro && <p className="erro" role="alert">{erro}</p>}
      {ok && !mudou && <p className="sucesso" role="status">{ok}</p>}
      <div className="funcionario-acoes">
        {confirmarRemocao ? (
          <>
            <span>Remover {f.nome}?</span>
            <button type="button" className="secundario" disabled={ocupado} onClick={() => setConfirmarRemocao(false)}>Voltar</button>
            <button type="button" className="excluir-produto" disabled={ocupado} onClick={remover}>Sim, remover</button>
          </>
        ) : (
          <>
            <button type="button" className="texto" disabled={ocupado} onClick={() => setConfirmarRemocao(true)}>Remover conta</button>
            <button className="primario" disabled={ocupado || !mudou}>{ocupado ? "Salvando…" : "Salvar alterações"}</button>
          </>
        )}
      </div>
    </form>
  );
}

// Aba "Funcionários": só o administrador vê. Cria contas da equipe e escolhe
// as abas do painel que cada pessoa pode usar.
export default function Funcionarios({ requisitar }: { requisitar: Requisitar }) {
  const [lista, setLista] = useState<Funcionario[]>([]);
  const [erro, setErro] = useState("");
  const [criando, setCriando] = useState(false);
  const [abasNovo, setAbasNovo] = useState<AbaPainel[]>(["agenda"]);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => acompanhar((signal) => requisitar<Funcionario[]>("funcionarios", "GET", undefined, signal), setLista, (e) => setErro(mensagem(e))), [requisitar]);

  async function criar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const dados = new FormData(form);
    setOcupado(true);
    setErro("");
    try {
      const novo = await requisitar<Funcionario>("funcionarios", "POST", {
        nome: String(dados.get("nome")),
        email: String(dados.get("email")),
        senha: String(dados.get("senha")),
        abas: abasNovo,
      });
      setLista((atual) => [...atual, novo].sort((a, b) => a.nome.localeCompare(b.nome)));
      form.reset();
      setAbasNovo(["agenda"]);
      setCriando(false);
    } catch (e) {
      setErro(mensagem(e));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <section className="funcionarios">
      <div className="titulo">
        <div>
          <h1>Funcionários</h1>
          <p>Crie o acesso da equipe e escolha as abas que cada pessoa pode usar.</p>
        </div>
        {!criando && <button className="primario" onClick={() => { setErro(""); setCriando(true); }}>+ Novo funcionário</button>}
      </div>
      {erro && <p className="erro" role="alert">{erro}</p>}
      {criando && (
        <form className="quadro funcionario" onSubmit={criar}>
          <h2>Novo funcionário</h2>
          <div className="funcionario-campos">
            <label>Nome<input name="nome" maxLength={120} required autoFocus /></label>
            <label>E-mail de acesso<input name="email" type="email" maxLength={254} required autoComplete="off" /></label>
            <label>Senha inicial<input name="senha" type="password" minLength={8} maxLength={72} required autoComplete="new-password" placeholder="Pelo menos 8 caracteres" /></label>
          </div>
          <EscolherAbas marcadas={abasNovo} mudar={setAbasNovo} />
          <div className="funcionario-acoes">
            <button type="button" className="secundario" disabled={ocupado} onClick={() => setCriando(false)}>Cancelar</button>
            <button className="primario" disabled={ocupado}>{ocupado ? "Criando…" : "Criar conta"}</button>
          </div>
        </form>
      )}
      {lista.length === 0 && !criando ? (
        <div className="quadro vazio-funcionarios"><p>Nenhum funcionário cadastrado ainda.</p></div>
      ) : (
        <div className="lista-funcionarios">
          {lista.map((f) => (
            <CartaoFuncionario
              key={f.id}
              f={f}
              requisitar={requisitar}
              salvo={(novo) => setLista((atual) => atual.map((x) => (x.id === novo.id ? novo : x)))}
              removido={(id) => setLista((atual) => atual.filter((x) => x.id !== id))}
            />
          ))}
        </div>
      )}
    </section>
  );
}
