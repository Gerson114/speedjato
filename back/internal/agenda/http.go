package agenda

import (
	"database/sql"
	"encoding/json"
	"errors"
	"github.com/gin-gonic/gin"
	"github.com/lib/pq"
	"lava/internal/registro/auth"
	"log/slog"
	"net/http"
	"strings"
	"time"
)

// Registrar compartilha a agenda do estabelecimento entre os dois painéis.
func Registrar(r *gin.Engine, db *sql.DB, local *time.Location) {
	a := api{db: db, local: local}
	// Equipe = administrador e funcionários. Cada rota exige a aba do painel
	// que a usa; o administrador passa em todas.
	admin := r.Group("/admin", auth.Middleware(db), exigirEquipe())
	admin.GET("/eu", a.eu)
	admin.POST("/sair", a.sair)
	admin.GET("/servicos", a.servicos)
	admin.GET("/agenda/configuracao", exigirAba(abaConfig), a.configuracao)
	admin.PUT("/agenda/configuracao", exigirAba(abaConfig), a.salvarConfiguracao)
	admin.GET("/estoque", exigirAba(abaEstoque, abaServicos), a.listarEstoque)
	admin.POST("/estoque", exigirAba(abaEstoque), a.salvarEstoque)
	admin.DELETE("/estoque/:id", exigirAba(abaEstoque), a.excluirProduto)
	admin.POST("/estoque/:id/consumo", exigirAba(abaEstoque), a.consumirEstoque)
	admin.POST("/servicos", exigirAba(abaServicos), a.salvarServico)
	admin.PUT("/servicos/:id", exigirAba(abaServicos), a.salvarServico)
	admin.DELETE("/servicos/:id", exigirAba(abaServicos), a.excluirServico)
	admin.GET("/agendamentos/novidades", exigirAba(abaAgenda, abaHistorico), a.aguardarPedido)
	// A mesma rota lista a agenda e o histórico; o handler confere a aba certa.
	admin.GET("/agendamentos", exigirAba(abaAgenda, abaHistorico), a.reservasDoDia)
	admin.GET("/horarios", exigirAba(abaAgenda), a.horarios)
	admin.POST("/agendamentos/balcao", exigirAba(abaAgenda), a.agendarBalcao)
	admin.PUT("/agendamentos/:id/chegada", exigirAba(abaAgenda), a.registrarChegada)
	admin.PUT("/agendamentos/:id/status", exigirAba(abaAgenda), a.atualizarStatus)
	admin.PUT("/agendamentos/:id/lavagem", exigirAba(abaAgenda), a.atualizarLavagem)
	admin.GET("/agendamentos/ultimo", exigirAba(abaAgenda), a.ultimoAgendamento)
	admin.GET("/promocoes", exigirAba(abaPromocoes), a.promocoes)
	admin.POST("/promocoes", exigirAba(abaPromocoes), a.criarPromocao)
	admin.POST("/promocoes/:id/encerrar", exigirAba(abaPromocoes), a.encerrarPromocao)
	admin.GET("/resumo", exigirAba(abaVisao), a.resumo)
	admin.GET("/relatorios", exigirAba(abaVisao), a.relatorios)
	admin.GET("/cancelamentos", exigirAba(abaVisao), a.cancelamentos)
	somenteAdmin := admin.Group("", exigirPapel(auth.RoleAdmin))
	somenteAdmin.GET("/funcionarios", a.funcionarios)
	somenteAdmin.POST("/funcionarios", a.criarFuncionario)
	somenteAdmin.PUT("/funcionarios/:id", a.editarFuncionario)
	somenteAdmin.DELETE("/funcionarios/:id", a.removerFuncionario)
	cliente := r.Group("/usuario", auth.Middleware(db), exigirPapel("user"))
	r.GET("/usuario/servicos", a.servicos)
	cliente.GET("/perfil", a.perfil)
	cliente.GET("/veiculos", a.veiculos)
	cliente.POST("/veiculos", a.adicionarVeiculo)
	cliente.GET("/horarios", a.horarios)
	cliente.GET("/disponibilidade", a.disponibilidade)
	cliente.POST("/agendamentos", a.agendar)
	cliente.GET("/agendamentos", a.minhasReservas)
	cliente.POST("/agendamentos/:id/cancelar", a.cancelarReserva)
	cliente.GET("/avisos", a.avisos)
	cliente.POST("/avisos/lidos", a.marcarAvisosLidos)
	cliente.GET("/push/chave", a.chavePush)
	cliente.POST("/push", a.inscreverPush)
	cliente.POST("/push/remover", a.removerPush)
	cliente.POST("/sair", a.sair)
}

func exigirPapel(papel string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.GetString(auth.ContextRole) != papel {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "Acesso não permitido a este painel"})
			return
		}
		c.Next()
	}
}

func falha(c *gin.Context, err error) {
	switch {
	case errors.Is(err, sql.ErrNoRows):
		c.JSON(http.StatusNotFound, gin.H{"error": "Registro não encontrado"})
	case errors.Is(err, errOcupado), errors.Is(err, errVeiculoOcupado), errors.Is(err, errLimiteReservas):
		c.JSON(http.StatusConflict, gin.H{"error": err.Error()})
	default:
		slog.Error("falha na agenda", "rota", c.FullPath(), "err", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Erro ao acessar a agenda"})
	}
}

func (a api) configuracao(c *gin.Context) {
	cfg, err := lerConfig(c.Request.Context(), a.db, false)
	if err != nil {
		falha(c, err)
		return
	}
	c.JSON(http.StatusOK, cfg)
}

func (a api) salvarConfiguracao(c *gin.Context) {
	var cfg Configuracao
	if err := c.ShouldBindJSON(&cfg); err != nil {
		c.JSON(400, gin.H{"error": "Configuração inválida"})
		return
	}
	if err := cfg.validar(); err != nil {
		c.JSON(400, gin.H{"error": err.Error()})
		return
	}
	horarios, err := json.Marshal(cfg.Horarios)
	if err != nil {
		falha(c, err)
		return
	}
	_, err = a.db.ExecContext(c.Request.Context(), "UPDATE agenda_config SET capacidade=$1, intervalo=$2, horarios=$3, tolerancia_minutos=$4 WHERE id=1", cfg.Capacidade, cfg.Intervalo, string(horarios), cfg.Tolerancia)
	if err != nil {
		falha(c, err)
		return
	}
	c.JSON(http.StatusOK, cfg)
}

const consultaServicos = `SELECT s.id,s.nome,s.duracao,s.preco_centavos,s.tipo_veiculo,s.preco_promocional_centavos,s.descricao,s.itens,
 COALESCE((SELECT json_agg(json_build_object('id',p.id,'nome',p.nome) ORDER BY p.nome,p.id) FROM servico_produtos sp JOIN estoque_produtos p ON p.id=sp.produto_id WHERE sp.servico_id=s.id),'[]'::json),
 (SELECT json_build_object('id',pr.id,'precoCentavos',pr.preco_centavos,'vagas',pr.vagas,
   'usadas',(SELECT count(*) FROM agendamentos ag WHERE ag.promocao_relampago_id=pr.id AND ag.status <> 'cancelado'),
   'terminaEm',pr.termina_em)
   FROM promocoes_relampago pr WHERE pr.servico_id=s.id AND pr.ativa AND pr.inicia_em <= now() AND (pr.termina_em IS NULL OR pr.termina_em > now())
   ORDER BY pr.inicia_em DESC, pr.id DESC LIMIT 1)
 FROM agenda_servicos s`

func lerServicoDoCatalogo(row interface{ Scan(...any) error }) (Servico, error) {
	var s Servico
	var produtos, relampago []byte
	if err := row.Scan(&s.ID, &s.Nome, &s.Duracao, &s.PrecoCentavos, &s.TipoVeiculo, &s.PrecoPromocionalCentavos, &s.Descricao, pq.Array(&s.Itens), &produtos, &relampago); err != nil {
		return s, err
	}
	if relampago != nil {
		if err := json.Unmarshal(relampago, &s.Relampago); err != nil {
			return s, err
		}
	}
	if err := json.Unmarshal(produtos, &s.Produtos); err != nil {
		return s, err
	}
	s.ProdutoIDs = make([]int64, 0, len(s.Produtos))
	for _, p := range s.Produtos {
		s.ProdutoIDs = append(s.ProdutoIDs, p.ID)
	}
	return s, nil
}

func (a api) servicos(c *gin.Context) {
	rows, err := a.db.QueryContext(c.Request.Context(), consultaServicos+" WHERE NOT s.excluido ORDER BY s.nome,s.id")
	if err != nil {
		falha(c, err)
		return
	}
	defer rows.Close()
	lista := []Servico{}
	for rows.Next() {
		s, err := lerServicoDoCatalogo(rows)
		if err != nil {
			falha(c, err)
			return
		}
		lista = append(lista, s)
	}
	if err := rows.Err(); err != nil {
		falha(c, err)
		return
	}
	c.JSON(http.StatusOK, lista)
}

func (a api) excluirServico(c *gin.Context) {
	id, ok := idPositivo(c.Param("id"))
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Serviço inválido"})
		return
	}
	ctx := c.Request.Context()
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		falha(c, err)
		return
	}
	defer tx.Rollback()
	var removido int
	if err = tx.QueryRowContext(ctx, "UPDATE agenda_servicos SET excluido=true WHERE id=$1 RETURNING id", id).Scan(&removido); err != nil {
		falha(c, err)
		return
	}
	if _, err = tx.ExecContext(ctx, "DELETE FROM servico_produtos WHERE servico_id=$1", id); err != nil {
		falha(c, err)
		return
	}
	if _, err = tx.ExecContext(ctx, "UPDATE promocoes_relampago SET ativa=false, encerrada_em=now() WHERE servico_id=$1 AND ativa", id); err != nil {
		falha(c, err)
		return
	}
	if err = tx.Commit(); err != nil {
		falha(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

func (a api) salvarServico(c *gin.Context) {
	var s struct {
		Servico
		ChaveCriacao string `json:"chaveCriacao" binding:"max=64"`
	}
	if err := c.ShouldBindJSON(&s); err != nil || strings.TrimSpace(s.Nome) == "" || len(s.Nome) > 200 || s.Duracao < 1 || s.Duracao > 1440 || s.PrecoCentavos < 0 {
		c.JSON(400, gin.H{"error": "Informe o nome, duração e preço válido do serviço"})
		return
	}
	if s.TipoVeiculo == "" {
		s.TipoVeiculo = "carro"
	}
	if s.TipoVeiculo != "carro" && s.TipoVeiculo != "moto" {
		c.JSON(400, gin.H{"error": "Escolha se o serviço é para carro ou moto"})
		return
	}
	if p := s.PrecoPromocionalCentavos; p != nil && (*p < 0 || *p >= s.PrecoCentavos) {
		c.JSON(400, gin.H{"error": "O preço promocional deve ser menor que o preço normal"})
		return
	}
	s.Nome = strings.TrimSpace(s.Nome)
	s.Descricao = strings.TrimSpace(s.Descricao)
	if len(s.Descricao) > 1000 || len(s.Itens) > 20 {
		c.JSON(400, gin.H{"error": "Descrição ou lista de itens excede o limite"})
		return
	}
	for i, item := range s.Itens {
		s.Itens[i] = strings.TrimSpace(item)
		if s.Itens[i] == "" || len(s.Itens[i]) > 200 {
			c.JSON(400, gin.H{"error": "Cada item deve ter entre 1 e 200 caracteres"})
			return
		}
	}
	if s.Itens == nil {
		s.Itens = []string{}
	}
	ctx := c.Request.Context()
	if len(s.ProdutoIDs) > 100 {
		c.JSON(400, gin.H{"error": "Muitos produtos"})
		return
	}
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		falha(c, err)
		return
	}
	defer tx.Rollback()
	status := http.StatusCreated
	if c.Request.Method == http.MethodPost {
		// Formulários reabertos têm chaves diferentes. Serialize a comparação
		// para que dois cadastros simultâneos do mesmo serviço vejam o mesmo ID.
		if _, err = tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(28011, hashtext(lower(trim($1))))", s.Nome); err != nil {
			falha(c, err)
			return
		}
		const mesmoServico = ` WHERE NOT s.excluido AND lower(trim(s.nome))=lower(trim($1))
			AND s.duracao=$2 AND s.preco_centavos=$3 AND s.descricao=$4 AND s.itens=$5
			AND s.tipo_veiculo=$7 AND s.preco_promocional_centavos IS NOT DISTINCT FROM $8
			AND ARRAY(SELECT produto_id::bigint FROM servico_produtos WHERE servico_id=s.id ORDER BY produto_id)
			  = ARRAY(SELECT DISTINCT id FROM unnest($6::bigint[]) AS ids(id) ORDER BY id)
			ORDER BY s.id LIMIT 1`
		existente, buscaErr := lerServicoDoCatalogo(tx.QueryRowContext(ctx, consultaServicos+mesmoServico,
			s.Nome, s.Duracao, s.PrecoCentavos, s.Descricao, pq.Array(s.Itens), pq.Array(s.ProdutoIDs), s.TipoVeiculo, s.PrecoPromocionalCentavos))
		if buscaErr == nil {
			c.JSON(http.StatusOK, existente)
			return
		}
		if !errors.Is(buscaErr, sql.ErrNoRows) {
			falha(c, buscaErr)
			return
		}
		err = tx.QueryRowContext(ctx, `INSERT INTO agenda_servicos (nome,duracao,preco_centavos,descricao,itens,chave_criacao,tipo_veiculo,preco_promocional_centavos)
 VALUES ($1,$2,$3,$4,$5,NULLIF($6,''),$7,$8) ON CONFLICT (chave_criacao) DO NOTHING RETURNING id`, s.Nome, s.Duracao, s.PrecoCentavos, s.Descricao, pq.Array(s.Itens), s.ChaveCriacao, s.TipoVeiculo, s.PrecoPromocionalCentavos).Scan(&s.ID)
		if errors.Is(err, sql.ErrNoRows) {
			anterior, err := lerServicoDoCatalogo(tx.QueryRowContext(ctx, consultaServicos+" WHERE s.chave_criacao=$1 AND NOT s.excluido", s.ChaveCriacao))
			if err != nil {
				falha(c, err)
				return
			}
			c.JSON(http.StatusOK, anterior)
			return
		}
	} else {
		id, ok := idPositivo(c.Param("id"))
		if !ok {
			c.JSON(400, gin.H{"error": "Serviço inválido"})
			return
		}
		err = tx.QueryRowContext(ctx, "UPDATE agenda_servicos SET nome=$1,duracao=$2,preco_centavos=$3,descricao=$4,itens=$5,tipo_veiculo=$7,preco_promocional_centavos=$8 WHERE id=$6 AND NOT excluido RETURNING id", s.Nome, s.Duracao, s.PrecoCentavos, s.Descricao, pq.Array(s.Itens), id, s.TipoVeiculo, s.PrecoPromocionalCentavos).Scan(&s.ID)
		status = http.StatusOK
	}
	if err != nil {
		falha(c, err)
		return
	}
	if _, err = tx.ExecContext(ctx, "DELETE FROM servico_produtos WHERE servico_id=$1", s.ID); err != nil {
		falha(c, err)
		return
	}
	vistos := map[int64]bool{}
	for _, id := range s.ProdutoIDs {
		if id < 1 || vistos[id] {
			c.JSON(400, gin.H{"error": "Produto inválido ou duplicado"})
			return
		}
		vistos[id] = true
		var nome string
		if err = tx.QueryRowContext(ctx, "SELECT nome FROM estoque_produtos WHERE id=$1", id).Scan(&nome); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				c.JSON(400, gin.H{"error": "Produto não encontrado"})
				return
			}
			falha(c, err)
			return
		}
		if _, err = tx.ExecContext(ctx, "INSERT INTO servico_produtos(servico_id,produto_id) VALUES($1,$2)", s.ID, id); err != nil {
			falha(c, err)
			return
		}
		s.Produtos = append(s.Produtos, ProdutoServico{ID: id, Nome: nome})
	}
	if s.Produtos == nil {
		s.Produtos = []ProdutoServico{}
	}
	if s.ProdutoIDs == nil {
		s.ProdutoIDs = []int64{}
	}
	if err = tx.Commit(); err != nil {
		falha(c, err)
		return
	}
	c.JSON(status, s.Servico)
}

func (a api) data(valor string) (time.Time, bool) {
	dia, err := time.ParseInLocation(time.DateOnly, valor, a.local)
	return dia, err == nil && dia.Year() > 0
}

func (a api) horarios(c *gin.Context) {
	id, ok := idPositivo(c.Query("servicoId"))
	dia, dataValida := a.data(c.Query("data"))
	if !ok || !dataValida {
		c.JSON(400, gin.H{"error": "Informe servicoId e data (AAAA-MM-DD)"})
		return
	}
	ctx := c.Request.Context()
	tx, err := a.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	if err != nil {
		falha(c, err)
		return
	}
	defer tx.Rollback()
	cfg, err := lerConfig(ctx, tx, false)
	if err != nil {
		falha(c, err)
		return
	}
	s, err := lerServico(ctx, tx, id, false)
	if err != nil {
		falha(c, err)
		return
	}
	vagas, err := vagasDoDia(ctx, tx, cfg, dia, s)
	if err != nil {
		falha(c, err)
		return
	}
	c.JSON(http.StatusOK, vagas)
}

func (a api) disponibilidade(c *gin.Context) {
	id, ok := idPositivo(c.Query("servicoId"))
	dia, dataValida := a.data(c.Query("data"))
	if !ok || !dataValida {
		c.JSON(400, gin.H{"error": "Informe serviço e data"})
		return
	}
	ctx := c.Request.Context()
	tx, err := a.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	if err != nil {
		falha(c, err)
		return
	}
	defer tx.Rollback()
	cfg, err := lerConfig(ctx, tx, false)
	if err != nil {
		falha(c, err)
		return
	}
	s, err := lerServico(ctx, tx, id, false)
	if err != nil {
		falha(c, err)
		return
	}
	reservas, err := reservasDoDia(ctx, tx, dia)
	if err != nil {
		falha(c, err)
		return
	}
	agora := time.Now().In(a.local)
	todos := cfg.horarios(dia, s.Duracao, agora)
	vagas := cfg.vagas(dia, s.Duracao, reservas, agora)
	livres := make(map[string]bool, len(vagas))
	for _, vaga := range vagas {
		livres[vaga] = true
	}
	ocupados := []string{}
	for _, horario := range todos {
		if !livres[horario] {
			ocupados = append(ocupados, horario)
		}
	}
	c.JSON(200, gin.H{"horarios": todos, "disponiveis": vagas, "ocupados": ocupados})
}

func (a api) avisos(c *gin.Context) {
	ctx := c.Request.Context()
	cliente := c.GetInt(auth.ContextUserID)
	agora := time.Now().In(a.local)
	_, err := a.db.ExecContext(ctx, `INSERT INTO avisos_cliente(cliente_id,agendamento_id,tipo,mensagem)
		SELECT $1, a.id, 'lembrete_24h', 'Lembrete: sua lavagem está marcada para ' ||
		       to_char(a.dia,'YYYY-MM-DD') || ' às ' || lpad((a.inicio / 60)::text,2,'0') || ':' || lpad((a.inicio % 60)::text,2,'0') || '.'
		FROM agendamentos a
		WHERE a.cliente_id=$1 AND a.status='confirmado' AND a.lavagem_status<>'concluida'
		  AND a.dia BETWEEN $2::date AND $3::date
		  AND (a.dia + a.inicio * interval '1 minute') AT TIME ZONE $4 > $5::timestamptz
		  AND (a.dia + a.inicio * interval '1 minute') AT TIME ZONE $4 <= $5::timestamptz + interval '24 hours'
		  AND NOT EXISTS (SELECT 1 FROM avisos_cliente aviso WHERE aviso.agendamento_id=a.id AND aviso.tipo='lembrete_24h')
		ON CONFLICT (agendamento_id,tipo) DO NOTHING`, cliente, agora.Format(time.DateOnly), agora.Add(24*time.Hour).Format(time.DateOnly), a.local.String(), agora)
	if err != nil {
		falha(c, err)
		return
	}
	rows, err := a.db.QueryContext(ctx, `SELECT id,mensagem,to_char(criado_em AT TIME ZONE $2,'YYYY-MM-DD HH24:MI'),lido FROM avisos_cliente WHERE cliente_id=$1 ORDER BY criado_em DESC LIMIT 100`, cliente, a.local.String())
	if err != nil {
		falha(c, err)
		return
	}
	defer rows.Close()
	avisos := []gin.H{}
	for rows.Next() {
		var id int64
		var mensagem, data string
		var lido bool
		if err = rows.Scan(&id, &mensagem, &data, &lido); err != nil {
			falha(c, err)
			return
		}
		avisos = append(avisos, gin.H{"id": id, "mensagem": mensagem, "criadoEm": data, "lido": lido})
	}
	if err = rows.Err(); err != nil {
		falha(c, err)
		return
	}
	c.JSON(200, avisos)
}

func (a api) sair(c *gin.Context) {
	_, err := a.db.ExecContext(c.Request.Context(), "UPDATE usuarios SET sessao_versao=sessao_versao+1 WHERE id=$1", c.GetInt(auth.ContextUserID))
	if err != nil {
		falha(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
