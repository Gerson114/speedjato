package agenda

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
)

// vagaRelampago devolve a promoção relâmpago ativa do serviço quando ainda
// há vaga e o preço dela é menor que o preço cobrado. O chamador já segura o
// lock da configuração, que serializa as reservas, então a contagem não muda
// até o commit. FOR SHARE impede que a promoção seja encerrada no meio.
func vagaRelampago(ctx context.Context, tx *sql.Tx, servicoID int, precoAtual int64) (sql.NullInt64, int64, error) {
	var id sql.NullInt64
	var preco int64
	var vagas, usadas int
	err := tx.QueryRowContext(ctx, `SELECT pr.id, pr.preco_centavos, pr.vagas FROM promocoes_relampago pr
		WHERE pr.servico_id=$1 AND pr.ativa FOR SHARE`, servicoID).Scan(&id, &preco, &vagas)
	if errors.Is(err, sql.ErrNoRows) {
		return sql.NullInt64{}, 0, nil
	}
	if err != nil {
		return sql.NullInt64{}, 0, err
	}
	if preco >= precoAtual {
		return sql.NullInt64{}, 0, nil
	}
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM agendamentos
		WHERE promocao_relampago_id=$1 AND status <> 'cancelado'`, id.Int64).Scan(&usadas); err != nil {
		return sql.NullInt64{}, 0, err
	}
	if usadas >= vagas {
		return sql.NullInt64{}, 0, nil
	}
	return id, preco, nil
}

type ganhadorRelampago struct {
	ReservaID int64  `json:"reservaId"`
	Cliente   string `json:"cliente"`
	Data      string `json:"data"`
	Inicio    string `json:"inicio"`
	Status    string `json:"status"`
}

type promocaoRelampago struct {
	ID            int64               `json:"id"`
	ServicoID     int                 `json:"servicoId"`
	Servico       string              `json:"servico"`
	PrecoNormal   int64               `json:"precoNormalCentavos"`
	PrecoCentavos int64               `json:"precoCentavos"`
	Vagas         int                 `json:"vagas"`
	Usadas        int                 `json:"usadas"`
	Ativa         bool                `json:"ativa"`
	CriadaEm      string              `json:"criadaEm"`
	Ganhadores    []ganhadorRelampago `json:"ganhadores"`
}

// promocoes lista as promoções ativas e as últimas encerradas, com quem
// garantiu o preço em cada uma.
func (a api) promocoes(c *gin.Context) {
	rows, err := a.db.QueryContext(c.Request.Context(), `SELECT pr.id, pr.servico_id, s.nome,
		COALESCE(s.preco_promocional_centavos, s.preco_centavos), pr.preco_centavos, pr.vagas, pr.ativa,
		to_char(pr.criada_em AT TIME ZONE $1, 'YYYY-MM-DD HH24:MI'),
		COALESCE((SELECT json_agg(json_build_object('reservaId', ag.id, 'cliente', u.username,
			'data', to_char(ag.dia, 'YYYY-MM-DD'),
			'inicio', lpad((ag.inicio / 60)::text, 2, '0') || ':' || lpad((ag.inicio % 60)::text, 2, '0'),
			'status', ag.status) ORDER BY ag.id)
			FROM agendamentos ag JOIN usuarios u ON u.id = ag.cliente_id
			WHERE ag.promocao_relampago_id = pr.id), '[]'::json)
		FROM promocoes_relampago pr JOIN agenda_servicos s ON s.id = pr.servico_id
		ORDER BY pr.ativa DESC, pr.criada_em DESC LIMIT 30`, a.local.String())
	if err != nil {
		falha(c, err)
		return
	}
	defer rows.Close()
	lista := []promocaoRelampago{}
	for rows.Next() {
		var p promocaoRelampago
		var ganhadores []byte
		if err := rows.Scan(&p.ID, &p.ServicoID, &p.Servico, &p.PrecoNormal, &p.PrecoCentavos, &p.Vagas, &p.Ativa, &p.CriadaEm, &ganhadores); err != nil {
			falha(c, err)
			return
		}
		if err := json.Unmarshal(ganhadores, &p.Ganhadores); err != nil {
			falha(c, err)
			return
		}
		for _, g := range p.Ganhadores {
			if g.Status != "cancelado" {
				p.Usadas++
			}
		}
		lista = append(lista, p)
	}
	if err := rows.Err(); err != nil {
		falha(c, err)
		return
	}
	c.JSON(http.StatusOK, lista)
}

// criarPromocao abre uma promoção relâmpago para o serviço. Se já houver
// uma ativa nele, ela é encerrada e substituída.
func (a api) criarPromocao(c *gin.Context) {
	var p struct {
		ServicoID     int   `json:"servicoId"`
		PrecoCentavos int64 `json:"precoCentavos"`
		Vagas         int   `json:"vagas"`
	}
	if err := c.ShouldBindJSON(&p); err != nil || p.ServicoID < 1 {
		c.JSON(400, gin.H{"error": "Escolha o serviço da promoção"})
		return
	}
	if p.Vagas < 1 || p.Vagas > 1000 {
		c.JSON(400, gin.H{"error": "A quantidade de pessoas deve ficar entre 1 e 1000"})
		return
	}
	ctx := c.Request.Context()
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		falha(c, err)
		return
	}
	defer tx.Rollback()
	s, err := lerServico(ctx, tx, p.ServicoID, true)
	if err != nil {
		falha(c, err)
		return
	}
	if p.PrecoCentavos < 0 || p.PrecoCentavos >= s.PrecoCobrado() {
		c.JSON(400, gin.H{"error": "O preço relâmpago deve ser menor que o preço atual do serviço"})
		return
	}
	if _, err = tx.ExecContext(ctx, "UPDATE promocoes_relampago SET ativa=false, encerrada_em=now() WHERE servico_id=$1 AND ativa", s.ID); err != nil {
		falha(c, err)
		return
	}
	var id int64
	if err = tx.QueryRowContext(ctx, "INSERT INTO promocoes_relampago(servico_id,preco_centavos,vagas) VALUES($1,$2,$3) RETURNING id",
		s.ID, p.PrecoCentavos, p.Vagas).Scan(&id); err != nil {
		falha(c, err)
		return
	}
	if err = tx.Commit(); err != nil {
		falha(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"id": id})
}

// encerrarPromocao fecha a promoção. Quem já reservou mantém o preço.
func (a api) encerrarPromocao(c *gin.Context) {
	id, ok := idPositivo(c.Param("id"))
	if !ok {
		c.JSON(400, gin.H{"error": "Promoção inválida"})
		return
	}
	var encerrada int64
	err := a.db.QueryRowContext(c.Request.Context(), "UPDATE promocoes_relampago SET ativa=false, encerrada_em=now() WHERE id=$1 AND ativa RETURNING id", id).Scan(&encerrada)
	if err != nil {
		falha(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}
