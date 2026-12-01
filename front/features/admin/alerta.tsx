"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { acompanhar } from "../acompanhar";
import type { Requisitar } from "./base";

type Ultimo = { id: number; cliente?: string; servico?: string; data?: string; inicio?: string };
const CHAVE_SOM = "lava-admin-som";

// Toca dois tons curtos. O navegador só libera áudio depois de um toque na página.
function tocar(contexto: AudioContext) {
  const agora = contexto.currentTime;
  [880, 1320].forEach((freq, i) => {
    const osc = contexto.createOscillator();
    const ganho = contexto.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    const inicio = agora + i * 0.22;
    ganho.gain.setValueAtTime(0.0001, inicio);
    ganho.gain.exponentialRampToValueAtTime(0.35, inicio + 0.02);
    ganho.gain.exponentialRampToValueAtTime(0.0001, inicio + 0.5);
    osc.connect(ganho).connect(contexto.destination);
    osc.start(inicio);
    osc.stop(inicio + 0.55);
  });
}

// Avisa com som e um cartão na tela quando entra um agendamento novo.
export function useAlertaAgendamentos(requisitar: Requisitar) {
  const [novo, setNovo] = useState<Ultimo | null>(null);
  const [somLigado, setSomLigado] = useState(true);
  const ultimoVisto = useRef<number | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const som = useRef(true);

  useEffect(() => {
    try {
      const salvo = localStorage.getItem(CHAVE_SOM) !== "0";
      som.current = salvo;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- preferência lida só no navegador
      setSomLigado(salvo);
    } catch {}
    const liberar = () => {
      try {
        audio.current ??= new AudioContext();
        void audio.current.resume();
      } catch {}
    };
    window.addEventListener("pointerdown", liberar);
    window.addEventListener("keydown", liberar);
    return () => {
      window.removeEventListener("pointerdown", liberar);
      window.removeEventListener("keydown", liberar);
    };
  }, []);

  useEffect(
    () =>
      acompanhar(
        (signal) => requisitar<Ultimo>("agendamentos/ultimo", "GET", undefined, signal),
        (u) => {
          const anterior = ultimoVisto.current;
          ultimoVisto.current = Math.max(anterior ?? 0, u.id);
          if (anterior === null || u.id <= anterior) return;
          setNovo(u);
          if (som.current && audio.current) {
            try {
              tocar(audio.current);
            } catch {}
          }
        },
        () => undefined,
      ),
    [requisitar],
  );

  const alternarSom = useCallback(() => {
    som.current = !som.current;
    setSomLigado(som.current);
    try {
      localStorage.setItem(CHAVE_SOM, som.current ? "1" : "0");
    } catch {}
    if (som.current && audio.current) tocar(audio.current);
  }, []);

  return { novo, fechar: () => setNovo(null), somLigado, alternarSom };
}

const dataCurta = (iso?: string) => (iso ? iso.split("-").reverse().slice(0, 2).join("/") : "");

// Botão de som na barra e cartão de "novo agendamento" no canto da tela.
export function AlertaNovos({ requisitar, verAgenda }: { requisitar: Requisitar; verAgenda: () => void }) {
  const { novo, fechar, somLigado, alternarSom } = useAlertaAgendamentos(requisitar);
  return (
    <>
      <button type="button" className="som-alerta" aria-pressed={somLigado} onClick={alternarSom}
        title={somLigado ? "Desligar som de novos agendamentos" : "Ligar som de novos agendamentos"}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16Zm4 4h4" />
          {!somLigado && <path d="M4 4l16 16" />}
        </svg>
        <span>{somLigado ? "Som ligado" : "Som desligado"}</span>
      </button>
      {novo && (
        <div className="alerta-novo" role="status" aria-live="assertive">
          <div>
            <strong>Novo agendamento</strong>
            <span>{novo.cliente} · {novo.servico}</span>
            <span>{dataCurta(novo.data)} às {novo.inicio}</span>
          </div>
          <div className="alerta-acoes">
            <button type="button" className="primario" onClick={() => { verAgenda(); fechar(); }}>Ver na agenda</button>
            <button type="button" className="texto" onClick={fechar}>Fechar</button>
          </div>
        </div>
      )}
    </>
  );
}
