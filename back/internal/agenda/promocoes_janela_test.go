package agenda

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

func TestJanelaPromocao(t *testing.T) {
	local, err := time.LoadLocation("America/Fortaleza")
	if err != nil {
		t.Fatal(err)
	}
	a := api{local: local}
	agora := time.Date(2026, 12, 3, 10, 0, 0, 0, local)

	// Vazio: começa agora, sem fim.
	ini, fim, msg := a.janelaPromocao("", "", agora)
	if msg != "" || !ini.Equal(agora) || fim != nil {
		t.Fatalf("vazio: %v %v %q", ini, fim, msg)
	}
	// Agora até as 18h.
	ini, fim, msg = a.janelaPromocao("", "2026-12-03T18:00", agora)
	if msg != "" || !ini.Equal(agora) || fim == nil || !fim.Equal(time.Date(2026, 12, 3, 18, 0, 0, 0, local)) {
		t.Fatalf("até 18h: %v %v %q", ini, fim, msg)
	}
	// Início no passado vira agora.
	if ini, _, msg = a.janelaPromocao("2026-12-03T08:00", "", agora); msg != "" || !ini.Equal(agora) {
		t.Fatalf("passado: %v %q", ini, msg)
	}
	// Agendada para mais tarde.
	if ini, _, msg = a.janelaPromocao("2026-12-03T14:00", "2026-12-03T16:00", agora); msg != "" || ini.Hour() != 14 {
		t.Fatalf("agendada: %v %q", ini, msg)
	}
	// Fim antes do início, fim no passado e formato ruim são recusados.
	for _, c := range [][2]string{{"2026-12-03T14:00", "2026-12-03T13:00"}, {"", "2026-12-03T09:00"}, {"", "18h"}, {"amanhã", ""}} {
		if _, _, msg = a.janelaPromocao(c[0], c[1], agora); msg == "" {
			t.Errorf("devia recusar %v", c)
		}
	}
}

// Com banco: promoção agendada ou expirada não dá o preço; dentro da janela dá.
func TestBancoRelampagoRespeitaHorario(t *testing.T) {
	db := bancoDeTeste(t)
	ctx := t.Context()
	var servico int
	if err := db.QueryRowContext(ctx, `INSERT INTO agenda_servicos(nome,duracao,preco_centavos) VALUES($1,30,5000) RETURNING id`,
		"Teste janela "+time.Now().Format(time.RFC3339Nano)).Scan(&servico); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		db.Exec("DELETE FROM promocoes_relampago WHERE servico_id=$1", servico)
		db.Exec("DELETE FROM agenda_servicos WHERE id=$1", servico)
	})
	casos := []struct {
		nome           string
		inicio, fim    string
		esperaPromocao bool
	}{
		{"agendada", "now() + interval '1 hour'", "now() + interval '2 hours'", false},
		{"expirada", "now() - interval '2 hours'", "now() - interval '1 hour'", false},
		{"no ar com fim", "now() - interval '1 hour'", "now() + interval '1 hour'", true},
		{"no ar sem fim", "now() - interval '1 hour'", "NULL", true},
	}
	for _, c := range casos {
		if _, err := db.ExecContext(ctx, "UPDATE promocoes_relampago SET ativa=false WHERE servico_id=$1", servico); err != nil {
			t.Fatal(err)
		}
		if _, err := db.ExecContext(ctx, `INSERT INTO promocoes_relampago(servico_id,preco_centavos,vagas,inicia_em,termina_em)
			VALUES($1,1000,5,`+c.inicio+`,`+c.fim+`)`, servico); err != nil {
			t.Fatal(c.nome, err)
		}
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		id, _, err := vagaRelampago(ctx, tx, servico, 5000)
		tx.Rollback()
		if err != nil {
			t.Fatal(c.nome, err)
		}
		if id.Valid != c.esperaPromocao {
			t.Errorf("%s: promoção valendo = %v, esperado %v", c.nome, id.Valid, c.esperaPromocao)
		}
		var s Servico
		row := db.QueryRowContext(ctx, consultaServicos+" WHERE s.id=$1", servico)
		if s, err = lerServicoDoCatalogo(row); err != nil {
			t.Fatal(c.nome, err)
		}
		if (s.Relampago != nil) != c.esperaPromocao {
			t.Errorf("%s: catálogo mostra promoção = %v", c.nome, s.Relampago != nil)
		}
		if c.nome == "no ar com fim" && (s.Relampago == nil || s.Relampago.TerminaEm == nil) {
			t.Errorf("catálogo devia trazer terminaEm")
		}
	}
}

// Com banco: agendar uma promoção não derruba a que está no ar antes da hora.
func TestBancoAgendarPromocaoNaoDerrubaAtual(t *testing.T) {
	db := bancoDeTeste(t)
	ctx := t.Context()
	local, _ := time.LoadLocation("America/Fortaleza")
	a := api{db: db, local: local}
	var servico int
	if err := db.QueryRowContext(ctx, `INSERT INTO agenda_servicos(nome,duracao,preco_centavos) VALUES($1,30,5000) RETURNING id`,
		"Teste agendar "+time.Now().Format(time.RFC3339Nano)).Scan(&servico); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		db.Exec("DELETE FROM promocoes_relampago WHERE servico_id=$1", servico)
		db.Exec("DELETE FROM agenda_servicos WHERE id=$1", servico)
	})
	gin.SetMode(gin.TestMode)
	criar := func(corpo string) int64 {
		t.Helper()
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest("POST", "/", strings.NewReader(corpo)).WithContext(ctx)
		a.criarPromocao(c)
		if w.Code != 201 {
			t.Fatalf("%s: %d %s", corpo, w.Code, w.Body)
		}
		var r struct{ ID int64 }
		json.Unmarshal(w.Body.Bytes(), &r)
		return r.ID
	}
	campo := func(d time.Duration) string { return time.Now().In(local).Add(d).Format("2006-01-02T15:04") }
	estado := func(id int64) (ativa bool, termina *time.Time) {
		t.Helper()
		if err := db.QueryRowContext(ctx, "SELECT ativa, termina_em FROM promocoes_relampago WHERE id=$1", id).Scan(&ativa, &termina); err != nil {
			t.Fatal(err)
		}
		return
	}
	vigente := func() int64 {
		t.Helper()
		tx, _ := db.BeginTx(ctx, nil)
		defer tx.Rollback()
		id, _, err := vagaRelampago(ctx, tx, servico, 5000)
		if err != nil {
			t.Fatal(err)
		}
		return id.Int64
	}

	// 1. Começa agora, sem fim.
	atual := criar(fmt.Sprintf(`{"servicoId":%d,"precoCentavos":2000,"vagas":5}`, servico))
	// 2. Outra agendada para daqui a 2 h, até 4 h.
	agendada := criar(fmt.Sprintf(`{"servicoId":%d,"precoCentavos":1500,"vagas":5,"iniciaEm":%q,"terminaEm":%q}`, servico, campo(2*time.Hour), campo(4*time.Hour)))
	if ativa, termina := estado(atual); !ativa || termina == nil {
		t.Fatalf("a atual devia continuar no ar até o início da agendada: ativa=%v termina=%v", ativa, termina)
	}
	if v := vigente(); v != atual {
		t.Fatalf("agora devia valer a atual (%d), vale %d", atual, v)
	}
	// 3. Outra agendada no mesmo horário substitui a agendada.
	troca := criar(fmt.Sprintf(`{"servicoId":%d,"precoCentavos":1000,"vagas":5,"iniciaEm":%q,"terminaEm":%q}`, servico, campo(3*time.Hour), campo(5*time.Hour)))
	// A agendada (2h–4h) começa antes da nova (3h–5h): fica só 2h–3h.
	if ativa, termina := estado(agendada); !ativa || termina == nil || termina.Sub(time.Now()) > 3*time.Hour+time.Minute {
		t.Fatalf("a agendada devia ser encurtada até o início da nova: ativa=%v termina=%v", ativa, termina)
	}
	// Uma terceira no mesmo início da troca a substitui.
	mesmoInicio := criar(fmt.Sprintf(`{"servicoId":%d,"precoCentavos":900,"vagas":5,"iniciaEm":%q}`, servico, campo(3*time.Hour)))
	if ativa, _ := estado(troca); ativa {
		t.Fatal("a promoção com o mesmo início devia ser trocada")
	}
	// 4. Uma imediata encerra a atual e a agendada que se sobrepõe; sem fim, se sobrepõe a tudo.
	imediata := criar(fmt.Sprintf(`{"servicoId":%d,"precoCentavos":500,"vagas":5}`, servico))
	for _, id := range []int64{atual, agendada, mesmoInicio} {
		if ativa, _ := estado(id); ativa {
			t.Fatalf("promoção %d devia ter sido encerrada pela imediata", id)
		}
	}
	if v := vigente(); v != imediata {
		t.Fatalf("devia valer a imediata (%d), vale %d", imediata, v)
	}
	// Nunca duas promoções valendo ao mesmo tempo.
	var sobrepostas int
	db.QueryRowContext(ctx, `SELECT count(*) FROM promocoes_relampago a JOIN promocoes_relampago b
		ON a.servico_id=b.servico_id AND a.id<b.id AND a.ativa AND b.ativa
		AND a.inicia_em < COALESCE(b.termina_em,'infinity') AND b.inicia_em < COALESCE(a.termina_em,'infinity')
		WHERE a.servico_id=$1`, servico).Scan(&sobrepostas)
	if sobrepostas != 0 {
		t.Fatalf("%d pares de promoções sobrepostas", sobrepostas)
	}
}
