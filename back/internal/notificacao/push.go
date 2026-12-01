// Package notificacao envia os avisos do cliente para o celular por Web Push.
package notificacao

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
)

// Configuracao reúne as chaves VAPID. Sem elas o envio fica desligado.
type Configuracao struct {
	Publica, Privada, Assunto string
}

func DoAmbiente() Configuracao {
	assunto := strings.TrimSpace(os.Getenv("VAPID_SUBJECT"))
	if assunto == "" {
		assunto = strings.TrimSpace(os.Getenv("CLIENTE_ORIGIN"))
	}
	return Configuracao{
		Publica: strings.TrimSpace(os.Getenv("VAPID_PUBLIC_KEY")),
		Privada: strings.TrimSpace(os.Getenv("VAPID_PRIVATE_KEY")),
		Assunto: assunto,
	}
}

func (c Configuracao) Ativa() bool { return c.Publica != "" && c.Privada != "" && c.Assunto != "" }

var (
	travaChaves  sync.Mutex
	chavesSalvas *Configuracao
)

// Carregar usa as chaves do ambiente. Sem elas, gera um par uma única vez e
// guarda no banco, assim o push funciona sem configuração manual.
func Carregar(ctx context.Context, db *sql.DB) (Configuracao, error) {
	cfg := DoAmbiente()
	if cfg.Publica != "" && cfg.Privada != "" {
		return cfg, nil
	}
	travaChaves.Lock()
	defer travaChaves.Unlock()
	if chavesSalvas != nil {
		return *chavesSalvas, nil
	}
	privada, publica, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		return cfg, err
	}
	if _, err := db.ExecContext(ctx, "INSERT INTO push_chaves(id,publica,privada) VALUES(1,$1,$2) ON CONFLICT (id) DO NOTHING", publica, privada); err != nil {
		return cfg, err
	}
	if err := db.QueryRowContext(ctx, "SELECT publica, privada FROM push_chaves WHERE id=1").Scan(&cfg.Publica, &cfg.Privada); err != nil {
		return cfg, err
	}
	chavesSalvas = &cfg
	return cfg, nil
}

// Serviços de push dos navegadores. O servidor só envia para esses hosts,
// para que um endereço informado pelo navegador não vire acesso a outra rede.
var hostsPermitidos = []string{
	"fcm.googleapis.com", "android.googleapis.com",
	"updates.push.services.mozilla.com", "push.services.mozilla.com",
	".push.apple.com", ".notify.windows.com",
}

// EndpointValido aceita apenas HTTPS para um serviço de push conhecido.
func EndpointValido(bruto string) bool {
	if len(bruto) > 1000 {
		return false
	}
	u, err := url.Parse(bruto)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" {
		return false
	}
	host := strings.ToLower(u.Hostname())
	for _, h := range hostsPermitidos {
		if host == h || (strings.HasPrefix(h, ".") && strings.HasSuffix(host, h)) {
			return true
		}
	}
	return false
}

// Acompanhar envia os avisos pendentes a cada poucos segundos até ctx terminar.
// Cada aviso é reservado com SKIP LOCKED, então várias instâncias não duplicam.
func Acompanhar(ctx context.Context, db *sql.DB) {
	cliente := &http.Client{Timeout: 10 * time.Second}
	ticker := time.NewTicker(4 * time.Second)
	defer ticker.Stop()
	avisado := false
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			cfg, err := Carregar(ctx, db)
			if err != nil || !cfg.Ativa() {
				if !avisado && ctx.Err() == nil {
					slog.Error("notificações push desligadas: configure CLIENTE_ORIGIN ou VAPID_SUBJECT", "err", err)
					avisado = true
				}
				continue
			}
			if err := enviarPendentes(ctx, db, cfg, cliente); err != nil && ctx.Err() == nil {
				slog.Error("falha ao enviar notificações", "err", err)
			}
		}
	}
}

type pendente struct {
	cliente  int
	mensagem string
}

func enviarPendentes(ctx context.Context, db *sql.DB, cfg Configuracao, httpCliente *http.Client) error {
	prazo, cancelar := context.WithTimeout(ctx, 30*time.Second)
	defer cancelar()
	rows, err := db.QueryContext(prazo, `UPDATE avisos_cliente SET push_enviado=true
 WHERE id IN (SELECT id FROM avisos_cliente WHERE NOT push_enviado ORDER BY id LIMIT 50 FOR UPDATE SKIP LOCKED)
 RETURNING cliente_id, mensagem`)
	if err != nil {
		return err
	}
	var lista []pendente
	for rows.Next() {
		var p pendente
		if err := rows.Scan(&p.cliente, &p.mensagem); err != nil {
			rows.Close()
			return err
		}
		lista = append(lista, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, p := range lista {
		if err := enviarParaCliente(prazo, db, cfg, httpCliente, p); err != nil {
			slog.Warn("notificação não enviada", "cliente", p.cliente, "err", err)
		}
	}
	return nil
}

func enviarParaCliente(ctx context.Context, db *sql.DB, cfg Configuracao, httpCliente *http.Client, p pendente) error {
	rows, err := db.QueryContext(ctx, "SELECT id, endpoint, p256dh, auth FROM push_inscricoes WHERE cliente_id=$1", p.cliente)
	if err != nil {
		return err
	}
	type inscricao struct {
		id  int64
		sub webpush.Subscription
	}
	var destinos []inscricao
	for rows.Next() {
		var i inscricao
		if err := rows.Scan(&i.id, &i.sub.Endpoint, &i.sub.Keys.P256dh, &i.sub.Keys.Auth); err != nil {
			rows.Close()
			return err
		}
		destinos = append(destinos, i)
	}
	rows.Close()
	corpo, _ := json.Marshal(map[string]string{"titulo": "SpeedJato", "corpo": p.mensagem, "url": "/#avisos"})
	var falhas []error
	for _, d := range destinos {
		if !EndpointValido(d.sub.Endpoint) {
			continue
		}
		resp, err := webpush.SendNotificationWithContext(ctx, corpo, &d.sub, &webpush.Options{
			HTTPClient: httpCliente, Subscriber: cfg.Assunto,
			VAPIDPublicKey: cfg.Publica, VAPIDPrivateKey: cfg.Privada,
			TTL: 24 * 60 * 60, Urgency: webpush.UrgencyHigh,
		})
		if err != nil {
			falhas = append(falhas, err)
			continue
		}
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		resp.Body.Close()
		switch {
		case resp.StatusCode == http.StatusGone || resp.StatusCode == http.StatusNotFound:
			// O aparelho cancelou a inscrição ou ela expirou.
			_, _ = db.ExecContext(ctx, "DELETE FROM push_inscricoes WHERE id=$1", d.id)
		case resp.StatusCode >= 400:
			falhas = append(falhas, fmt.Errorf("serviço de push respondeu %d", resp.StatusCode))
		}
	}
	return errors.Join(falhas...)
}
