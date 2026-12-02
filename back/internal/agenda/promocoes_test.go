package agenda

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"sync"
	"testing"
	"time"

	_ "github.com/lib/pq"

	database "lava/external/db"
)

// Teste de concorrência da promoção relâmpago. Precisa de um banco
// PostgreSQL descartável, porque cria e apaga dados:
//
//	TEST_DATABASE_URL=postgres://... go test ./internal/agenda -run Relampago -v
func bancoDeTeste(t *testing.T) *sql.DB {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("defina TEST_DATABASE_URL com um banco descartável para rodar este teste")
	}
	db, err := sql.Open("postgres", url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	// Abaixo do max_connections padrão (100) do PostgreSQL.
	db.SetMaxOpenConns(40)
	ctx, cancelar := context.WithTimeout(context.Background(), time.Minute)
	defer cancelar()
	if err := database.Migrar(ctx, db); err != nil {
		t.Fatal(err)
	}
	return db
}

// 100 pessoas confirmam ao mesmo tempo um serviço com 5 vagas relâmpago:
// exatamente 5 podem sair com o preço da promoção.
func TestRelampagoConcorrenciaNaoPassaDasVagas(t *testing.T) {
	const pessoas, vagas = 100, 5
	const precoNormal, precoRelampago = 5000, 1990
	db := bancoDeTeste(t)
	ctx := context.Background()
	local, err := time.LoadLocation("America/Fortaleza")
	if err != nil {
		t.Fatal(err)
	}
	a := api{db: db, local: local}

	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.ExecContext(ctx, q, args...); err != nil {
			t.Fatal(q, err)
		}
	}
	// Agenda aberta o dia todo e com capacidade para todo mundo no mesmo
	// horário: assim só a promoção limita quem ganha o preço.
	exec(`UPDATE agenda_config SET capacidade=$1, horarios=(
		SELECT jsonb_agg(jsonb_build_object('diaSemana', d, 'abre', '00:00', 'fecha', '23:00')) FROM generate_series(0, 6) d) WHERE id=1`, pessoas)
	sufixo := fmt.Sprint(time.Now().UnixNano())
	var servico int
	if err := db.QueryRowContext(ctx, `INSERT INTO agenda_servicos(nome,duracao,preco_centavos) VALUES($1,30,$2) RETURNING id`,
		"Teste relâmpago "+sufixo, precoNormal).Scan(&servico); err != nil {
		t.Fatal(err)
	}
	var promocao int64
	if err := db.QueryRowContext(ctx, `INSERT INTO promocoes_relampago(servico_id,preco_centavos,vagas) VALUES($1,$2,$3) RETURNING id`,
		servico, precoRelampago, vagas).Scan(&promocao); err != nil {
		t.Fatal(err)
	}
	clientes := make([]int, pessoas)
	veiculos := make([]int64, pessoas)
	for i := range pessoas {
		if err := db.QueryRowContext(ctx, `INSERT INTO usuarios(username,email,password,liberado) VALUES($1,$2,'x',true) RETURNING id`,
			fmt.Sprint("Cliente ", i), fmt.Sprintf("relampago-%s-%d@teste.local", sufixo, i)).Scan(&clientes[i]); err != nil {
			t.Fatal(err)
		}
		if err := db.QueryRowContext(ctx, `INSERT INTO veiculos(cliente_id,apelido,modelo,placa,cor) VALUES($1,'Carro','Carro',$2,'') RETURNING id`,
			clientes[i], fmt.Sprintf("T%06d", i)).Scan(&veiculos[i]); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		limpar := context.Background()
		db.ExecContext(limpar, "DELETE FROM agendamentos WHERE servico_id=$1", servico)
		db.ExecContext(limpar, "DELETE FROM promocoes_relampago WHERE servico_id=$1", servico)
		db.ExecContext(limpar, "DELETE FROM agenda_servicos WHERE id=$1", servico)
		for _, c := range clientes {
			db.ExecContext(limpar, "DELETE FROM veiculos WHERE cliente_id=$1", c)
			db.ExecContext(limpar, "DELETE FROM usuarios WHERE id=$1", c)
		}
	})

	amanha := time.Now().In(local).AddDate(0, 0, 1)
	dia := time.Date(amanha.Year(), amanha.Month(), amanha.Day(), 0, 0, 0, 0, local)
	largada := make(chan struct{})
	var wg sync.WaitGroup
	reservas := make([]Reserva, pessoas)
	erros := make([]error, pessoas)
	for i := range pessoas {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-largada
			// Cada pessoa ainda clica duas vezes no botão.
			for range 2 {
				reservas[i], _, erros[i] = a.confirmar(ctx, clientes[i], servico, veiculos[i], dia, "12:00")
			}
		}()
	}
	close(largada)
	wg.Wait()

	ganharam := 0
	for i := range pessoas {
		if erros[i] != nil {
			t.Fatalf("pessoa %d: %v", i, erros[i])
		}
		r := reservas[i]
		switch {
		case r.Relampago && r.PrecoCentavos == precoRelampago:
			ganharam++
		case !r.Relampago && r.PrecoCentavos == precoNormal:
		default:
			t.Fatalf("pessoa %d: preço %d com relampago=%v", i, r.PrecoCentavos, r.Relampago)
		}
	}
	var noBanco, total int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FILTER (WHERE promocao_relampago_id=$1 AND preco_centavos=$2), count(*)
		FROM agendamentos WHERE servico_id=$3 AND status <> 'cancelado'`, promocao, precoRelampago, servico).Scan(&noBanco, &total); err != nil {
		t.Fatal(err)
	}
	if ganharam != vagas || noBanco != vagas {
		t.Fatalf("esperava %d com preço relâmpago, respostas=%d banco=%d", vagas, ganharam, noBanco)
	}
	// O segundo clique de cada pessoa não cria reserva nova.
	if total != pessoas {
		t.Fatalf("esperava %d reservas, banco tem %d", pessoas, total)
	}
	t.Logf("%d pessoas ao mesmo tempo (2 cliques cada): %d ganharam a promoção, %d pagaram o preço normal", pessoas, ganharam, pessoas-ganharam)

	// Cancelar uma reserva da promoção devolve a vaga para a próxima pessoa.
	exec(`UPDATE agendamentos SET status='cancelado' WHERE id=(SELECT min(id) FROM agendamentos WHERE promocao_relampago_id=$1)`, promocao)
	var extra, veiculoExtra int64
	var clienteExtra int
	if err := db.QueryRowContext(ctx, `INSERT INTO usuarios(username,email,password,liberado) VALUES('Extra',$1,'x',true) RETURNING id`,
		"relampago-"+sufixo+"-extra@teste.local").Scan(&clienteExtra); err != nil {
		t.Fatal(err)
	}
	clientes = append(clientes, clienteExtra)
	if err := db.QueryRowContext(ctx, `INSERT INTO veiculos(cliente_id,apelido,modelo,placa,cor) VALUES($1,'Carro','Carro','TEXTRA','') RETURNING id`,
		clienteExtra).Scan(&veiculoExtra); err != nil {
		t.Fatal(err)
	}
	r, _, err := a.confirmar(ctx, clienteExtra, servico, veiculoExtra, dia, "12:30")
	if err != nil {
		t.Fatal(err)
	}
	extra = r.PrecoCentavos
	if !r.Relampago || extra != precoRelampago {
		t.Fatalf("vaga devolvida pelo cancelamento não foi usada: preço %d", extra)
	}
}

// Cada cliente lava 1 carro ou 1 moto por vez: com dois veículos e dois
// pedidos ao mesmo tempo, só um vira reserva. Depois de cancelar, pode marcar.
func TestUmAgendamentoAbertoPorCliente(t *testing.T) {
	db := bancoDeTeste(t)
	ctx := context.Background()
	local, err := time.LoadLocation("America/Fortaleza")
	if err != nil {
		t.Fatal(err)
	}
	a := api{db: db, local: local}
	if _, err := db.ExecContext(ctx, `UPDATE agenda_config SET capacidade=10, horarios=(
		SELECT jsonb_agg(jsonb_build_object('diaSemana', d, 'abre', '00:00', 'fecha', '23:00')) FROM generate_series(0, 6) d) WHERE id=1`); err != nil {
		t.Fatal(err)
	}
	sufixo := fmt.Sprint(time.Now().UnixNano())
	var servico, cliente int
	var carro, moto int64
	if err := db.QueryRowContext(ctx, `INSERT INTO agenda_servicos(nome,duracao,preco_centavos) VALUES($1,30,5000) RETURNING id`, "Teste limite "+sufixo).Scan(&servico); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRowContext(ctx, `INSERT INTO usuarios(username,email,password,liberado) VALUES('Limite',$1,'x',true) RETURNING id`, "limite-"+sufixo+"@teste.local").Scan(&cliente); err != nil {
		t.Fatal(err)
	}
	for i, destino := range []*int64{&carro, &moto} {
		if err := db.QueryRowContext(ctx, `INSERT INTO veiculos(cliente_id,apelido,modelo,placa,cor) VALUES($1,'V','V',$2,'') RETURNING id`, cliente, fmt.Sprint("LIM", i)).Scan(destino); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		limpar := context.Background()
		db.ExecContext(limpar, "DELETE FROM agendamentos WHERE cliente_id=$1", cliente)
		db.ExecContext(limpar, "DELETE FROM agenda_servicos WHERE id=$1", servico)
		db.ExecContext(limpar, "DELETE FROM veiculos WHERE cliente_id=$1", cliente)
		db.ExecContext(limpar, "DELETE FROM usuarios WHERE id=$1", cliente)
	})
	amanha := time.Now().In(local).AddDate(0, 0, 1)
	dia := time.Date(amanha.Year(), amanha.Month(), amanha.Day(), 0, 0, 0, 0, local)

	largada := make(chan struct{})
	var wg sync.WaitGroup
	erros := make([]error, 2)
	for i, pedido := range []struct {
		veiculo int64
		hora    string
	}{{carro, "09:00"}, {moto, "15:00"}} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-largada
			_, _, erros[i] = a.confirmar(ctx, cliente, servico, pedido.veiculo, dia, pedido.hora)
		}()
	}
	close(largada)
	wg.Wait()
	ok, recusados := 0, 0
	for _, err := range erros {
		switch {
		case err == nil:
			ok++
		case errors.Is(err, errLimiteReservas):
			recusados++
		default:
			t.Fatal(err)
		}
	}
	if ok != 1 || recusados != 1 {
		t.Fatalf("esperava 1 reserva e 1 recusa, veio %d e %d", ok, recusados)
	}
	if _, err := db.ExecContext(ctx, "UPDATE agendamentos SET status='cancelado' WHERE cliente_id=$1", cliente); err != nil {
		t.Fatal(err)
	}
	if _, _, err := a.confirmar(ctx, cliente, servico, moto, dia, "17:00"); err != nil {
		t.Fatalf("depois de cancelar deveria poder marcar: %v", err)
	}
}
