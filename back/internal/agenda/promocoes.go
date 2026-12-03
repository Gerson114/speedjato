package agenda

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
)

// vagaRelampago devolve a promoção relâmpago ativa do serviço quando ela está
// dentro do horário (início e fim), ainda há vaga e o preço dela é menor que o preço cobrado. O chamador já segura o
// lock da configuração, que serializa as reservas, então a contagem não muda
// até o commit. FOR SHARE impede que a promoção seja encerrada no meio.
func vagaRelampago(ctx context.Context, tx *sql.Tx, servicoID int, precoAtual int64) (sql.NullInt64, int64, error) {
	var id sql.NullInt64
	var preco int64
	var vagas, usadas int
	err := tx.QueryRowContext(ctx, `SELECT pr.id, pr.preco_centavos, pr.vagas FROM promocoes_relampago pr
		WHERE pr.servico_id=$1 AND pr.ativa AND pr.inicia_em <= now() AND (pr.termina_em IS NULL OR pr.termina_em > now())
		ORDER BY pr.inicia_em DESC, pr.id DESC LIMIT 1 FOR SHARE`, servicoID).Scan(&id, &preco, &vagas)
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
	ID            int64  `json:"id"`
	ServicoID     int    `json:"servicoId"`
	Servico       string `json:"servico"`
	PrecoNormal   int64  `json:"precoNormalCentavos"`
	PrecoCentavos int64  `json:"precoCentavos"`
	Vagas         int    `json:"vagas"`
	Usadas        int    `json:"usadas"`
	Ativa         bool   `json:"ativa"`
	// Situacao: "agendada", "ativa", "expirada" ou "encerrada".
	Situacao   string              `json:"situacao"`
	CriadaEm   string              `json:"criadaEm"`
	IniciaEm   string              `json:"iniciaEm"`
	TerminaEm  *string             `json:"terminaEm"`
	Ganhadores []ganhadorRelampago `json:"ganhadores"`
}

// promocoes lista as promoções ativas e as últimas encerradas, com quem
// garantiu o preço em cada uma.
func (a api) promocoes(c *gin.Context) {
	rows, err := a.db.QueryContext(c.Request.Context(), `SELECT pr.id, pr.servico_id, s.nome,
		COALESCE(s.preco_promocional_centavos, s.preco_centavos), pr.preco_centavos, pr.vagas, pr.ativa,
		to_char(pr.criada_em AT TIME ZONE $1, 'YYYY-MM-DD HH24:MI'),
		to_char(pr.inicia_em AT TIME ZONE $1, 'YYYY-MM-DD HH24:MI'),
		to_char(pr.termina_em AT TIME ZONE $1, 'YYYY-MM-DD HH24:MI'),
		CASE WHEN NOT pr.ativa THEN 'encerrada'
		     WHEN pr.termina_em IS NOT NULL AND pr.termina_em <= now() THEN 'expirada'
		     WHEN pr.inicia_em > now() THEN 'agendada'
		     ELSE 'ativa' END,
		COALESCE((SELECT json_agg(json_build_object('reservaId', ag.id, 'cliente', u.username,
			'data', to_char(ag.dia, 'YYYY-MM-DD'),
			'inicio', lpad((ag.inicio / 60)::text, 2, '0') || ':' || lpad((ag.inicio % 60)::text, 2, '0'),
			'status', ag.status) ORDER BY ag.id)
			FROM agendamentos ag JOIN usuarios u ON u.id = ag.cliente_id
			WHERE ag.promocao_relampago_id = pr.id), '[]'::json)
		FROM promocoes_relampago pr JOIN agenda_servicos s ON s.id = pr.servico_id
		ORDER BY pr.ativa AND (pr.termina_em IS NULL OR pr.termina_em > now()) DESC, pr.criada_em DESC LIMIT 30`, a.local.String())
	if err != nil {
		falha(c, err)
		return
	}
	defer rows.Close()
	lista := []promocaoRelampago{}
	for rows.Next() {
		var p promocaoRelampago
		var ganhadores []byte
		if err := rows.Scan(&p.ID, &p.ServicoID, &p.Servico, &p.PrecoNormal, &p.PrecoCentavos, &p.Vagas, &p.Ativa, &p.CriadaEm, &p.IniciaEm, &p.TerminaEm, &p.Situacao, &ganhadores); err != nil {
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

// criarPromocao abre uma promoção relâmpago para o serviço. Se a nova começa
// agora, a que estiver no ar é encerrada; se é agendada, a atual vai até o
// início dela.
func (a api) criarPromocao(c *gin.Context) {
	var p struct {
		ServicoID     int   `json:"servicoId"`
		PrecoCentavos int64 `json:"precoCentavos"`
		Vagas         int   `json:"vagas"`
		// "AAAA-MM-DDTHH:MM" no horário do lava-jato. Início vazio = agora;
		// fim vazio = vale até acabarem as vagas.
		IniciaEm  string `json:"iniciaEm"`
		TerminaEm string `json:"terminaEm"`
	}
	if err := c.ShouldBindJSON(&p); err != nil || p.ServicoID < 1 {
		c.JSON(400, gin.H{"error": "Escolha o serviço da promoção"})
		return
	}
	agora := time.Now()
	inicio, termino, msg := a.janelaPromocao(p.IniciaEm, p.TerminaEm, agora)
	if msg != "" {
		c.JSON(400, gin.H{"error": msg})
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
		c.JSON(400, gin.H{"error": "O preço promocional deve ser menor que o preço atual do serviço"})
		return
	}
	// Serializa a criação de promoções do mesmo serviço.
	if _, err = tx.ExecContext(ctx, "SELECT 1 FROM agenda_servicos WHERE id=$1 FOR UPDATE", s.ID); err != nil {
		falha(c, err)
		return
	}
	// Nunca ficam duas promoções valendo ao mesmo tempo no serviço:
	// 1. a que começa antes de uma promoção agendada vai só até o início dela;
	// 2. as que se sobrepõem ao horário da nova (ou todas as que estão no ar,
	//    se a nova começa agora) são encerradas.
	imediata := !inicio.After(agora)
	if _, err = tx.ExecContext(ctx, `UPDATE promocoes_relampago SET termina_em=$2
		WHERE servico_id=$1 AND ativa AND NOT $3::bool AND inicia_em < $2 AND (termina_em IS NULL OR termina_em > $2)`,
		s.ID, inicio, imediata); err != nil {
		falha(c, err)
		return
	}
	if _, err = tx.ExecContext(ctx, `UPDATE promocoes_relampago SET ativa=false, encerrada_em=now()
		WHERE servico_id=$1 AND ativa AND (termina_em IS NULL OR termina_em > now())
		  AND ($3::timestamptz IS NULL OR inicia_em < $3::timestamptz)
		  AND ($4::bool OR inicia_em >= $2)`,
		s.ID, inicio, termino, imediata); err != nil {
		falha(c, err)
		return
	}
	var id int64
	if err = tx.QueryRowContext(ctx, "INSERT INTO promocoes_relampago(servico_id,preco_centavos,vagas,inicia_em,termina_em) VALUES($1,$2,$3,$4,$5) RETURNING id",
		s.ID, p.PrecoCentavos, p.Vagas, inicio, termino).Scan(&id); err != nil {
		falha(c, err)
		return
	}
	if err = tx.Commit(); err != nil {
		falha(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"id": id})
}

// janelaPromocao valida o início e o fim escolhidos no painel. Um início no
// passado (ou vazio) vira "agora".
func (a api) janelaPromocao(iniciaEm, terminaEm string, agora time.Time) (time.Time, *time.Time, string) {
	const formato = "2006-01-02T15:04"
	inicio := agora
	if iniciaEm != "" {
		t, err := time.ParseInLocation(formato, iniciaEm, a.local)
		if err != nil {
			return inicio, nil, "Informe o início no formato dia e hora"
		}
		if t.After(agora) {
			inicio = t
		}
	}
	if inicio.After(agora.AddDate(0, 0, 90)) {
		return inicio, nil, "O início deve ser nos próximos 90 dias"
	}
	if terminaEm == "" {
		return inicio, nil, ""
	}
	fim, err := time.ParseInLocation(formato, terminaEm, a.local)
	if err != nil {
		return inicio, nil, "Informe o término no formato dia e hora"
	}
	if !fim.After(inicio) {
		return inicio, nil, "O término deve ser depois do início"
	}
	return inicio, &fim, ""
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
