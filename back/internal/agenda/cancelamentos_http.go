package agenda

import (
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"lava/internal/registro/auth"
	"lava/internal/service"
)

// cancelarReserva permite ao cliente desistir de um horário que ainda não começou.
func (a api) cancelarReserva(c *gin.Context) {
	id, ok := idPositivo(c.Param("id"))
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Agendamento inválido"})
		return
	}
	var pedido struct {
		Motivo string `json:"motivo"`
	}
	if c.ShouldBindJSON(&pedido) != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Pedido inválido"})
		return
	}
	motivo := strings.TrimSpace(pedido.Motivo)
	if utf8.RuneCountInString(motivo) > 300 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "O motivo pode ter até 300 caracteres"})
		return
	}
	servico := service.Agendamentos{DB: a.db}
	err := servico.CancelarPeloCliente(c.Request.Context(), c.GetInt(auth.ContextUserID), id, motivo)
	if errors.Is(err, service.ErrIndisponivel) {
		c.JSON(http.StatusConflict, gin.H{"error": "Este agendamento não pode mais ser cancelado. Ligue para o lava-jato."})
		return
	}
	if err != nil {
		falha(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"id": id, "status": "cancelado"})
}

type cancelamento struct {
	ID            int64  `json:"id"`
	Cliente       string `json:"cliente"`
	Email         string `json:"email"`
	Servico       string `json:"servico"`
	Data          string `json:"data"`
	Inicio        string `json:"inicio"`
	Fim           string `json:"fim"`
	Veiculo       string `json:"veiculo"`
	Placa         string `json:"placa"`
	PrecoCentavos int64  `json:"precoCentavos"`
	CanceladoPor  string `json:"canceladoPor"`
	CanceladoEm   string `json:"canceladoEm,omitempty"`
	Motivo        string `json:"motivo"`
}

type clienteCancelador struct {
	Cliente    string `json:"cliente"`
	Email      string `json:"email"`
	Quantidade int    `json:"quantidade"`
}

// cancelamentos lista as reservas canceladas no período e os clientes que mais cancelam.
func (a api) cancelamentos(c *gin.Context) {
	dias := map[string]int{"7dias": 7, "30dias": 30, "90dias": 90}[c.DefaultQuery("periodo", "30dias")]
	if dias == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Período inválido"})
		return
	}
	quem := c.DefaultQuery("quem", "todos")
	if quem != "todos" && quem != "cliente" && quem != "admin" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Filtro inválido"})
		return
	}
	ctx := c.Request.Context()
	// Cancelamentos antigos não têm data registrada; usa-se o dia da reserva.
	const quando = "COALESCE(a.cancelado_em, a.dia::timestamptz)"
	filtro := " WHERE a.status='cancelado' AND " + quando + " >= now() - make_interval(days => $1) AND ($2 = 'todos' OR a.cancelado_por = $2)"
	rows, err := a.db.QueryContext(ctx, `SELECT a.id,u.username,CASE WHEN u.email LIKE '%@balcao.invalid' THEN COALESCE(u.telefone,'') ELSE u.email END,a.nome_servico,to_char(a.dia,'YYYY-MM-DD'),a.inicio,a.fim,
 COALESCE(NULLIF(v.modelo,''),a.veiculo),COALESCE(v.placa,''),a.preco_centavos,COALESCE(a.cancelado_por,'admin'),a.cancelado_em,a.motivo_cancelamento
 FROM agendamentos a JOIN usuarios u ON u.id=a.cliente_id LEFT JOIN veiculos v ON v.id=a.veiculo_id`+filtro+
		" ORDER BY "+quando+" DESC, a.id DESC LIMIT 200", dias, quem)
	if err != nil {
		falha(c, err)
		return
	}
	defer rows.Close()
	lista := []cancelamento{}
	for rows.Next() {
		var item cancelamento
		var inicio, fim int
		var em *time.Time
		if err := rows.Scan(&item.ID, &item.Cliente, &item.Email, &item.Servico, &item.Data, &inicio, &fim,
			&item.Veiculo, &item.Placa, &item.PrecoCentavos, &item.CanceladoPor, &em, &item.Motivo); err != nil {
			falha(c, err)
			return
		}
		item.Inicio, item.Fim = relogio(inicio), relogio(fim)
		if em != nil {
			item.CanceladoEm = em.In(a.local).Format("2006-01-02 15:04")
		}
		lista = append(lista, item)
	}
	if err := rows.Err(); err != nil {
		falha(c, err)
		return
	}
	clientes := []clienteCancelador{}
	rows, err = a.db.QueryContext(ctx, `SELECT u.username,CASE WHEN u.email LIKE '%@balcao.invalid' THEN COALESCE(u.telefone,'') ELSE u.email END,COUNT(*) FROM agendamentos a JOIN usuarios u ON u.id=a.cliente_id`+filtro+
		" AND a.cancelado_por='cliente' GROUP BY u.id,u.username,u.email ORDER BY COUNT(*) DESC,u.username LIMIT 10", dias, quem)
	if err != nil {
		falha(c, err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var item clienteCancelador
		if err := rows.Scan(&item.Cliente, &item.Email, &item.Quantidade); err != nil {
			falha(c, err)
			return
		}
		clientes = append(clientes, item)
	}
	if err := rows.Err(); err != nil {
		falha(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"cancelamentos": lista, "clientes": clientes})
}
