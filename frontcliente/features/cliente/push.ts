// Notificações no celular por Web Push. O navegador guarda a inscrição e o
// servidor envia cada aviso novo para ela, mesmo com o site fechado.

export type EstadoPush = "indisponivel" | "precisa-instalar" | "bloqueado" | "desligado" | "ligado";

type Api = <T>(path: string, method?: string, body?: unknown) => Promise<T>;

function suportado() {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

// No iPhone o push só existe com o site adicionado à tela de início.
function iphoneSemInstalar() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const instalado = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  return ios && !instalado;
}

export async function registrarServiceWorker() {
  if (!("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register("/sw.js");
  } catch {
    return null;
  }
}

export async function estadoPush(): Promise<EstadoPush> {
  if (typeof window === "undefined") return "indisponivel";
  if (!suportado()) return iphoneSemInstalar() ? "precisa-instalar" : "indisponivel";
  if (Notification.permission === "denied") return "bloqueado";
  const registro = await navigator.serviceWorker.getRegistration();
  const inscricao = await registro?.pushManager.getSubscription();
  return inscricao && Notification.permission === "granted" ? "ligado" : "desligado";
}

function chaveParaBytes(base64: string) {
  const padrao = "=".repeat((4 - (base64.length % 4)) % 4);
  const bruto = atob((base64 + padrao).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bruto, (c) => c.charCodeAt(0));
}

// Pede permissão (precisa vir de um toque do usuário) e registra o aparelho.
export async function ativarPush(api: Api): Promise<EstadoPush> {
  if (!suportado()) return iphoneSemInstalar() ? "precisa-instalar" : "indisponivel";
  const { chave } = await api<{ chave: string }>("push/chave");
  if (!chave) throw new Error("As notificações ainda não foram configuradas no servidor.");
  const permissao = await Notification.requestPermission();
  if (permissao !== "granted") return permissao === "denied" ? "bloqueado" : "desligado";
  const registro = (await registrarServiceWorker()) ?? (await navigator.serviceWorker.ready);
  await navigator.serviceWorker.ready;
  let inscricao = await registro.pushManager.getSubscription();
  if (!inscricao) {
    inscricao = await registro.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveParaBytes(chave) });
  }
  const json = inscricao.toJSON();
  await api("push", "POST", { endpoint: json.endpoint, keys: json.keys });
  return "ligado";
}

// Remove a inscrição deste aparelho (ao desligar ou ao sair da conta).
export async function desativarPush(api: Api) {
  if (!suportado()) return;
  const registro = await navigator.serviceWorker.getRegistration();
  const inscricao = await registro?.pushManager.getSubscription();
  if (!inscricao) return;
  try {
    await api("push/remover", "POST", { endpoint: inscricao.endpoint });
  } finally {
    await inscricao.unsubscribe();
  }
}
