package agenda

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"time"
)

type ProdutoServico struct {
	ID   int64  `json:"id"`
	Nome string `json:"nome"`
}

type Servico struct {
	ID            int              `json:"id"`
	Nome          string           `json:"nome"`
	Produtos      []ProdutoServico `json:"produtos"`
	ProdutoIDs    []int64          `json:"produtoIds"`
	Descricao     string           `json:"descricao"`
	Itens         []string         `json:"itens"`
	Duracao       int              `json:"duracaoMinutos"`
	PrecoCentavos int64            `json:"precoCentavos"`
	// TipoVeiculo é "carro" ou "moto".
	TipoVeiculo string `json:"tipoVeiculo"`
	// PrecoPromocionalCentavos, quando presente, substitui o preço na reserva.
	PrecoPromocionalCentavos *int64 `json:"precoPromocionalCentavos"`
	// Relampago é a promoção relâmpago ativa do serviço, se houver.
	Relampago *Relampago `json:"relampago"`
}

// Relampago resume uma promoção relâmpago para o catálogo.
type Relampago struct {
	ID            int64 `json:"id"`
	PrecoCentavos int64 `json:"precoCentavos"`
	Vagas         int   `json:"vagas"`
	Usadas        int   `json:"usadas"`
	// TerminaEm é quando a promoção expira; nulo = até acabarem as vagas.
	TerminaEm *time.Time `json:"terminaEm"`
}

// PrecoCobrado retorna o preço promocional, se houver, ou o preço normal.
func (s Servico) PrecoCobrado() int64 {
	if s.PrecoPromocionalCentavos != nil {
		return *s.PrecoPromocionalCentavos
	}
	return s.PrecoCentavos
}

type Reserva struct {
	Chegou        bool   `json:"chegou"`
	ID            int64  `json:"id"`
	ServicoID     int    `json:"servicoId"`
	Servico       string `json:"servico"`
	Data          string `json:"data"`
	Inicio        string `json:"inicio"`
	Fim           string `json:"fim"`
	Cliente       string `json:"cliente,omitempty"`
	Veiculo       string `json:"veiculo"`
	PrecoCentavos int64  `json:"precoCentavos"`
	Status        string `json:"status"`
	LavagemStatus string `json:"lavagemStatus"`
	Email         string `json:"email,omitempty"`
	Telefone      string `json:"telefone,omitempty"`
	Modelo        string `json:"modelo,omitempty"`
	Placa         string `json:"placa,omitempty"`
	Cor           string `json:"cor,omitempty"`
	// CanceladoPor é "cliente" ou "admin" quando a reserva foi cancelada.
	CanceladoPor       string `json:"canceladoPor,omitempty"`
	MotivoCancelamento string `json:"motivoCancelamento,omitempty"`
	// Relampago indica que a reserva ganhou o preço da promoção relâmpago.
	Relampago bool `json:"relampago,omitempty"`
}

type api struct {
	db    *sql.DB
	local *time.Location
}

type leitor interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func lerConfig(ctx context.Context, q leitor, bloquear bool) (Configuracao, error) {
	query := "SELECT capacidade, intervalo, horarios, tolerancia_minutos FROM agenda_config WHERE id = 1"
	if bloquear {
		query += " FOR UPDATE"
	}
	var c Configuracao
	var raw []byte
	if err := q.QueryRowContext(ctx, query).Scan(&c.Capacidade, &c.Intervalo, &raw, &c.Tolerancia); err != nil {
		return c, err
	}
	err := json.Unmarshal(raw, &c.Horarios)
	return c, err
}

func lerServico(ctx context.Context, tx *sql.Tx, id int, bloquear bool) (Servico, error) {
	query := "SELECT id, nome, duracao, preco_centavos, tipo_veiculo, preco_promocional_centavos FROM agenda_servicos WHERE id = $1 AND NOT excluido"
	if bloquear {
		query += " FOR SHARE"
	}
	var s Servico
	err := tx.QueryRowContext(ctx, query, id).Scan(&s.ID, &s.Nome, &s.Duracao, &s.PrecoCentavos, &s.TipoVeiculo, &s.PrecoPromocionalCentavos)
	return s, err
}

func vagasDoDia(ctx context.Context, tx *sql.Tx, cfg Configuracao, dia time.Time, servico Servico) ([]string, error) {
	reservas, err := reservasDoDia(ctx, tx, dia)
	if err != nil {
		return nil, err
	}
	return cfg.vagas(dia, servico.Duracao, reservas, time.Now()), nil
}

func reservasDoDia(ctx context.Context, tx *sql.Tx, dia time.Time) ([]periodo, error) {
	rows, err := tx.QueryContext(ctx, "SELECT inicio, fim FROM agendamentos WHERE dia = $1 AND status <> 'cancelado'", dia.Format(time.DateOnly))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var reservas []periodo
	for rows.Next() {
		var p periodo
		if err := rows.Scan(&p.inicio, &p.fim); err != nil {
			return nil, err
		}
		reservas = append(reservas, p)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return reservas, nil
}

var (
	errOcupado        = errors.New("Horário indisponível")
	errVeiculoOcupado = errors.New("Este veículo já tem um agendamento nesse horário")
	errLimiteReservas = errors.New("Você já tem um agendamento em aberto. Cada cliente lava 1 carro ou 1 moto por vez: cancele o atual ou aguarde a lavagem terminar para marcar outro.")
	errDataDistante   = errors.New("Escolha uma data entre hoje e os próximos 90 dias")
)

const (
	// diasAntecedencia limita até quando a agenda aceita reservas.
	diasAntecedencia = 90
	// reservasAbertasPorCliente: cada cliente lava 1 carro ou 1 moto por vez.
	// O agendamento pelo balcão (feito pela equipe) não tem esse limite.
	reservasAbertasPorCliente = 1
)

func (a api) confirmar(ctx context.Context, cliente, servicoID int, veiculoID int64, dia time.Time, hora string) (Reserva, bool, error) {
	var r Reserva
	tx, err := a.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return r, false, err
	}
	defer tx.Rollback()
	return a.finalizarReserva(ctx, tx, cliente, servicoID, veiculoID, dia, hora, true)
}

// dataPermitida recusa datas passadas e datas além do limite de antecedência.
func (a api) dataPermitida(dia time.Time) bool {
	hoje := time.Now().In(a.local)
	inicioHoje := time.Date(hoje.Year(), hoje.Month(), hoje.Day(), 0, 0, 0, 0, a.local)
	return !dia.Before(inicioHoje) && !dia.After(inicioHoje.AddDate(0, 0, diasAntecedencia))
}

// finalizarReserva confirma a transação recebida somente após validar a vaga
// e gravar a reserva e seu aviso. O chamador cuida do rollback em caso de erro.
// limitarCliente aplica o teto de reservas abertas (não vale para o balcão).
func (a api) finalizarReserva(ctx context.Context, tx *sql.Tx, cliente, servicoID int, veiculoID int64, dia time.Time, hora string, limitarCliente bool) (Reserva, bool, error) {
	var r Reserva
	// A configuração é compartilhada por todos os serviços do lava-jato. Depois
	// de obter o lock, a consulta de ocupação já vê a última reserva confirmada.
	cfg, err := lerConfig(ctx, tx, true)
	if err != nil {
		return r, false, err
	}
	s, err := lerServico(ctx, tx, servicoID, true)
	if err != nil {
		return r, false, err
	}
	var veiculo string
	if err := tx.QueryRowContext(ctx, "SELECT apelido FROM veiculos WHERE id=$1 AND cliente_id=$2", veiculoID, cliente).Scan(&veiculo); err != nil {
		return r, false, err
	}
	r.Veiculo = veiculo

	data := dia.Format(time.DateOnly)
	inicio, _ := minuto(hora)
	r = Reserva{ServicoID: s.ID, Data: data, Inicio: hora, Veiculo: veiculo, PrecoCentavos: s.PrecoCobrado()}
	var fim int
	var status string
	err = tx.QueryRowContext(ctx, `SELECT id, nome_servico, fim, status, lavagem_status, preco_centavos, promocao_relampago_id IS NOT NULL FROM agendamentos
		WHERE cliente_id=$1 AND servico_id=$2 AND veiculo_id=$3 AND dia=$4 AND inicio=$5 AND status <> 'cancelado'`,
		cliente, s.ID, veiculoID, data, inicio).Scan(&r.ID, &r.Servico, &fim, &status, &r.LavagemStatus, &r.PrecoCentavos, &r.Relampago)
	if err == nil {
		r.Fim = relogio(fim)
		r.Veiculo = veiculo
		if status != "cancelado" {
			r.Status = status
			return r, false, tx.Commit()
		}
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return r, false, err
	}
	vagas, err := vagasDoDia(ctx, tx, cfg, dia, s)
	if err != nil {
		return r, false, err
	}
	if !slices.Contains(vagas, hora) {
		return r, false, errOcupado
	}
	fim = inicio + s.Duracao
	// O lock da configuração acima serializa as reservas, então estas
	// contagens não mudam até o commit.
	var sobreposto bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM agendamentos WHERE veiculo_id=$1 AND dia=$2
		AND status <> 'cancelado' AND lavagem_status <> 'concluida' AND inicio < $4 AND fim > $3)`,
		veiculoID, data, inicio, fim).Scan(&sobreposto); err != nil {
		return r, false, err
	}
	if sobreposto {
		return r, false, errVeiculoOcupado
	}
	if limitarCliente {
		var abertas int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM agendamentos WHERE cliente_id=$1
			AND status <> 'cancelado' AND lavagem_status <> 'concluida' AND dia >= $2::date`,
			cliente, time.Now().In(a.local).Format(time.DateOnly)).Scan(&abertas); err != nil {
			return r, false, err
		}
		if abertas >= reservasAbertasPorCliente {
			return r, false, errLimiteReservas
		}
	}
	r.Servico, r.Fim = s.Nome, relogio(fim)
	preco := s.PrecoCobrado()
	promocao, precoRelampago, err := vagaRelampago(ctx, tx, s.ID, preco)
	if err != nil {
		return r, false, err
	}
	if promocao.Valid {
		preco = precoRelampago
		r.Relampago = true
	}
	err = tx.QueryRowContext(ctx, `INSERT INTO agendamentos
 (cliente_id,servico_id,veiculo_id,veiculo,preco_centavos,nome_servico,dia,inicio,fim,status,lavagem_status,promocao_relampago_id)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pendente','aguardando',$10) RETURNING id`,
		cliente, s.ID, veiculoID, veiculo, preco, s.Nome, data, inicio, fim, promocao).Scan(&r.ID)
	r.Status = "pendente"
	r.LavagemStatus = "aguardando"
	r.PrecoCentavos = preco
	if err != nil {
		return r, false, err
	}
	aviso := "Recebemos seu pedido de agendamento para " + data + " às " + hora + ". Ele aguarda confirmação do lava-jato."
	if r.Relampago {
		aviso += " Você garantiu a promoção!"
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO avisos_cliente(cliente_id,agendamento_id,tipo,mensagem) VALUES($1,$2,'agendamento_recebido',$3) ON CONFLICT DO NOTHING`, cliente, r.ID, aviso)
	if err != nil {
		return r, false, err
	}
	if err := tx.Commit(); err != nil {
		return r, false, err
	}
	return r, true, nil
}
