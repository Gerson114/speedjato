package agenda

import (
	"database/sql"
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"lava/internal/notificacao"
	"lava/internal/registro/auth"
)

// marcarAvisosLidos zera o contador do sino do cliente.
func (a api) marcarAvisosLidos(c *gin.Context) {
	_, err := a.db.ExecContext(c.Request.Context(), "UPDATE avisos_cliente SET lido=true WHERE cliente_id=$1 AND NOT lido", c.GetInt(auth.ContextUserID))
	if err != nil {
		falha(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// chavePush entrega a chave pública VAPID; vazia quando o envio está desligado.
func (a api) chavePush(c *gin.Context) {
	cfg, err := notificacao.Carregar(c.Request.Context(), a.db)
	if err != nil {
		falha(c, err)
		return
	}
	if !cfg.Ativa() {
		c.JSON(http.StatusOK, gin.H{"chave": ""})
		return
	}
	c.JSON(http.StatusOK, gin.H{"chave": cfg.Publica})
}

type pedidoPush struct {
	Endpoint string `json:"endpoint" binding:"required,max=1000"`
	Keys     struct {
		P256dh string `json:"p256dh" binding:"max=200"`
		Auth   string `json:"auth" binding:"max=100"`
	} `json:"keys"`
}

// inscreverPush guarda o aparelho do cliente para receber notificações.
func (a api) inscreverPush(c *gin.Context) {
	var p pedidoPush
	if c.ShouldBindJSON(&p) != nil || !notificacao.EndpointValido(p.Endpoint) || p.Keys.P256dh == "" || p.Keys.Auth == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Inscrição de notificação inválida"})
		return
	}
	cliente := c.GetInt(auth.ContextUserID)
	ctx := c.Request.Context()
	var total int
	if err := a.db.QueryRowContext(ctx, "SELECT count(*) FROM push_inscricoes WHERE cliente_id=$1 AND endpoint<>$2", cliente, p.Endpoint).Scan(&total); err != nil {
		falha(c, err)
		return
	}
	if total >= 10 {
		// Mantém só os aparelhos mais recentes.
		if _, err := a.db.ExecContext(ctx, `DELETE FROM push_inscricoes WHERE id IN
 (SELECT id FROM push_inscricoes WHERE cliente_id=$1 ORDER BY criado_em LIMIT $2)`, cliente, total-9); err != nil {
			falha(c, err)
			return
		}
	}
	_, err := a.db.ExecContext(ctx, `INSERT INTO push_inscricoes(cliente_id,endpoint,p256dh,auth) VALUES($1,$2,$3,$4)
 ON CONFLICT (endpoint) DO UPDATE SET cliente_id=EXCLUDED.cliente_id,p256dh=EXCLUDED.p256dh,auth=EXCLUDED.auth,criado_em=now()`,
		cliente, p.Endpoint, p.Keys.P256dh, p.Keys.Auth)
	if err != nil {
		falha(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// removerPush desliga as notificações neste aparelho.
func (a api) removerPush(c *gin.Context) {
	var p struct {
		Endpoint string `json:"endpoint" binding:"required,max=1000"`
	}
	if c.ShouldBindJSON(&p) != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Pedido inválido"})
		return
	}
	if _, err := a.db.ExecContext(c.Request.Context(), "DELETE FROM push_inscricoes WHERE cliente_id=$1 AND endpoint=$2", c.GetInt(auth.ContextUserID), p.Endpoint); err != nil {
		falha(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// ultimoAgendamento informa o agendamento mais recente para o alerta sonoro do painel.
func (a api) ultimoAgendamento(c *gin.Context) {
	var id int64
	var cliente, servico, data string
	var inicio int
	err := a.db.QueryRowContext(c.Request.Context(), `SELECT a.id,u.username,a.nome_servico,to_char(a.dia,'YYYY-MM-DD'),a.inicio
 FROM agendamentos a JOIN usuarios u ON u.id=a.cliente_id ORDER BY a.id DESC LIMIT 1`).Scan(&id, &cliente, &servico, &data, &inicio)
	if errors.Is(err, sql.ErrNoRows) {
		c.JSON(http.StatusOK, gin.H{"id": 0})
		return
	}
	if err != nil {
		falha(c, err)
		return
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{"id": id, "cliente": cliente, "servico": servico, "data": data, "inicio": relogio(inicio)})
}
