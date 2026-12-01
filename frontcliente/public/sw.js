// Recebe os avisos do SpeedJato e mostra a notificação no aparelho.
self.addEventListener("push", (evento) => {
  let dados = {};
  try {
    dados = evento.data ? evento.data.json() : {};
  } catch {
    dados = { corpo: evento.data ? evento.data.text() : "" };
  }
  const titulo = dados.titulo || "SpeedJato";
  evento.waitUntil(
    self.registration.showNotification(titulo, {
      body: dados.corpo || "Você tem um novo aviso.",
      icon: "/icone-192.png",
      badge: "/icone-192.png",
      tag: "speedjato-aviso",
      renotify: true,
      // Toca o som de notificação do aparelho e vibra, mesmo com a tela apagada.
      silent: false,
      vibrate: [300, 150, 300, 150, 300],
      requireInteraction: true,
      data: { url: dados.url || "/#avisos" },
    }),
  );
});

self.addEventListener("notificationclick", (evento) => {
  evento.notification.close();
  const destino = new URL(evento.notification.data?.url || "/#avisos", self.location.origin).href;
  evento.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((janelas) => {
      for (const janela of janelas) {
        if (new URL(janela.url).origin === self.location.origin) {
          janela.navigate(destino);
          return janela.focus();
        }
      }
      return self.clients.openWindow(destino);
    }),
  );
});
