// Bipe tocado quando chega um aviso com o painel aberto.
// O navegador só libera áudio depois de um toque na página, por isso o
// contexto de áudio é criado no primeiro toque.
let contexto: AudioContext | null = null;

export function liberarSom() {
  const liberar = () => {
    try {
      contexto ??= new AudioContext();
      void contexto.resume();
    } catch {}
  };
  window.addEventListener("pointerdown", liberar);
  window.addEventListener("keydown", liberar);
  return () => {
    window.removeEventListener("pointerdown", liberar);
    window.removeEventListener("keydown", liberar);
  };
}

export function tocarAviso() {
  if (!contexto) return;
  try {
    const agora = contexto.currentTime;
    [880, 1320, 880, 1320].forEach((freq, i) => {
      const osc = contexto!.createOscillator();
      const ganho = contexto!.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const inicio = agora + i * 0.22;
      ganho.gain.setValueAtTime(0.0001, inicio);
      ganho.gain.exponentialRampToValueAtTime(0.4, inicio + 0.02);
      ganho.gain.exponentialRampToValueAtTime(0.0001, inicio + 0.5);
      osc.connect(ganho).connect(contexto!.destination);
      osc.start(inicio);
      osc.stop(inicio + 0.55);
    });
  } catch {}
  try {
    navigator.vibrate?.([300, 150, 300]);
  } catch {}
}
