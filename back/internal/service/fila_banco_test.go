package service

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"testing"
	"time"

	_ "github.com/lib/pq"

	database "lava/external/db"
)

// Teste do fluxo completo da fila num PostgreSQL descartável (cria e apaga dados):
//
//	TEST_DATABASE_URL=postgres://... go test -p 1 ./internal/service -run Banco -v
//
// Use -p 1 ao rodar junto com ./internal/agenda: os dois mexem em agenda_config.
func TestBancoLavagemConcluidaCedoAntecipaFila(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("defina TEST_DATABASE_URL com um banco descartável para rodar este teste")
	}
	db, err := sql.Open("postgres", url)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := context.Background()
	if err := database.Migrar(ctx, db); err != nil {
		t.Fatal(err)
	}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.ExecContext(ctx, q, args...); err != nil {
			t.Fatal(q, err)
		}
	}

	var agora int
	if err := db.QueryRowContext(ctx, `SELECT EXTRACT(HOUR FROM now() AT TIME ZONE 'America/Fortaleza')::int*60 +
 EXTRACT(MINUTE FROM now() AT TIME ZONE 'America/Fortaleza')::int`).Scan(&agora); err != nil {
		t.Fatal(err)
	}
	if agora < 40 || agora > 1440-220 {
		t.Skip("perto da meia-noite: a fila de teste não cabe no dia")
	}

	// Um box, aberto o dia todo.
	exec(`UPDATE agenda_config SET capacidade=1, horarios=(
 SELECT jsonb_agg(jsonb_build_object('diaSemana', d, 'abre', '00:00', 'fecha', '24:00')) FROM generate_series(1, 7) d) WHERE id=1`)
	exec(`DELETE FROM agendamentos WHERE dia=(now() AT TIME ZONE 'America/Fortaleza')::date`)

	sufixo := fmt.Sprint(time.Now().UnixNano())
	var servico int
	if err := db.QueryRowContext(ctx, `INSERT INTO agenda_servicos(nome,duracao,preco_centavos) VALUES($1,60,5000) RETURNING id`,
		"Teste fila "+sufixo).Scan(&servico); err != nil {
		t.Fatal(err)
	}
	reserva := func(nome string, inicio int, chegou bool, etapa string) int {
		t.Helper()
		var cliente int
		var veiculo int64
		if err := db.QueryRowContext(ctx, `INSERT INTO usuarios(username,email,password,liberado) VALUES($1,$2,'x',true) RETURNING id`,
			nome, nome+sufixo+"@teste.local").Scan(&cliente); err != nil {
			t.Fatal(err)
		}
		if err := db.QueryRowContext(ctx, `INSERT INTO veiculos(cliente_id,apelido,modelo,placa,cor) VALUES($1,'Carro','Carro',$2,'') RETURNING id`,
			cliente, fmt.Sprint("T", cliente)).Scan(&veiculo); err != nil {
			t.Fatal(err)
		}
		var id int
		if err := db.QueryRowContext(ctx, `INSERT INTO agendamentos(cliente_id,servico_id,veiculo_id,nome_servico,dia,inicio,fim,status,lavagem_status,chegou)
 VALUES($1,$2,$3,'Teste',(now() AT TIME ZONE 'America/Fortaleza')::date,$4,$4+60,'confirmado',$5,$6) RETURNING id`,
			cliente, servico, veiculo, inicio, etapa, chegou).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	horario := func(id int) (int, int) {
		t.Helper()
		var i, f int
		if err := db.QueryRowContext(ctx, `SELECT inicio,fim FROM agendamentos WHERE id=$1`, id).Scan(&i, &f); err != nil {
			t.Fatal(err)
		}
		return i, f
	}

	// A começou há 30 min e dura 1 h. B e C já chegaram; D ainda não.
	a := reserva("A", agora-30, true, "em_andamento")
	b := reserva("B", agora+30, true, "aguardando")
	c := reserva("C", agora+90, true, "aguardando")
	d := reserva("D", agora+150, false, "aguardando")
	t.Cleanup(func() {
		db.Exec(`DELETE FROM agendamentos WHERE id IN ($1,$2,$3,$4)`, a, b, c, d)
		db.Exec(`DELETE FROM usuarios WHERE email LIKE '%' || $1 || '@teste.local'`, sufixo)
		db.Exec(`DELETE FROM agenda_servicos WHERE id=$1`, servico)
	})

	// A termina agora, 30 min antes do previsto.
	if err := (Agendamentos{DB: db}).AtualizarLavagem(ctx, a, "concluida"); err != nil {
		t.Fatal(err)
	}
	// Tolera a virada de minuto entre a leitura de "agora" e a atualização.
	perto := func(nome string, got, want int) {
		t.Helper()
		if got < want || got > want+1 {
			t.Errorf("%s = %d, esperado %d", nome, got, want)
		}
	}
	_, fimA := horario(a)
	perto("fim de A", fimA, agora)
	ib, fb := horario(b)
	perto("início de B", ib, agora)
	perto("fim de B", fb, agora+60)
	ic, _ := horario(c)
	perto("início de C", ic, agora+60)
	if id, fd := horario(d); id != agora+150 || fd != agora+210 {
		t.Errorf("D não chegou e não devia mudar: %d–%d", id, fd)
	}
	var avisos int
	db.QueryRow(`SELECT count(*) FROM avisos_cliente WHERE agendamento_id IN ($1,$2) AND tipo='horario_antecipado' AND NOT push_enviado`, b, c).Scan(&avisos)
	if avisos != 2 {
		t.Errorf("esperado aviso de antecipação para B e C, veio %d", avisos)
	}
}
