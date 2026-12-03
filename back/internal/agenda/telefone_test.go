package agenda

import (
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

func TestNormalizarTelefone(t *testing.T) {
	validos := map[string]string{
		"(85) 99999-1234":   "85999991234",
		"85 3333-4444":      "8533334444",
		"+55 85 99999-1234": "85999991234",
		"5585999991234":     "85999991234",
	}
	for entrada, esperado := range validos {
		if got, ok := normalizarTelefone(entrada); !ok || got != esperado {
			t.Errorf("%q = %q,%v; esperado %q", entrada, got, ok, esperado)
		}
	}
	for _, entrada := range []string{"", "99999-1234", "(85) 89999-1234", "085999991234", "1234567890123456"} {
		if got, ok := normalizarTelefone(entrada); ok {
			t.Errorf("%q devia ser recusado, veio %q", entrada, got)
		}
	}
}

// Com banco: o mesmo telefone no balcão cai sempre no mesmo cliente, e o
// e-mail interno não aparece na agenda.
func TestBancoBalcaoPorTelefone(t *testing.T) {
	db := bancoDeTeste(t)
	ctx := t.Context()
	local, _ := time.LoadLocation("America/Fortaleza")
	a := api{db: db, local: local}
	if _, err := db.ExecContext(ctx, `UPDATE agenda_config SET capacidade=10, horarios=(
		SELECT jsonb_agg(jsonb_build_object('diaSemana', d, 'abre', '00:00', 'fecha', '24:00')) FROM generate_series(1, 7) d) WHERE id=1`); err != nil {
		t.Fatal(err)
	}
	var servico int
	if err := db.QueryRowContext(ctx, `INSERT INTO agenda_servicos(nome,duracao,preco_centavos) VALUES($1,30,5000) RETURNING id`,
		"Teste balcão "+time.Now().Format(time.RFC3339Nano)).Scan(&servico); err != nil {
		t.Fatal(err)
	}
	telefone := fmt.Sprintf("859%08d", time.Now().UnixNano()%100000000)
	t.Cleanup(func() {
		db.Exec("DELETE FROM agendamentos WHERE servico_id=$1", servico)
		db.Exec("DELETE FROM veiculos WHERE cliente_id IN (SELECT id FROM usuarios WHERE telefone=$1)", telefone)
		db.Exec("DELETE FROM usuarios WHERE telefone=$1", telefone)
		db.Exec("DELETE FROM agenda_servicos WHERE id=$1", servico)
	})
	gin.SetMode(gin.TestMode)
	amanha := time.Now().In(local).AddDate(0, 0, 1).Format("2006-01-02")
	agendar := func(fone, inicio, placa string) int {
		t.Helper()
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		corpo := fmt.Sprintf(`{"nome":"Cliente Balcão","telefone":%q,"modelo":"Gol","placa":%q,"cor":"","servicoId":%d,"data":%q,"inicio":%q}`, fone, placa, servico, amanha, inicio)
		c.Request = httptest.NewRequest("POST", "/", strings.NewReader(corpo)).WithContext(ctx)
		a.agendarBalcao(c)
		return w.Code
	}
	if code := agendar(fmt.Sprintf("(%s) %s-%s", telefone[:2], telefone[2:7], telefone[7:]), "10:00", "AAA1A11"); code != 201 {
		t.Fatalf("primeiro agendamento: %d", code)
	}
	if code := agendar("+55 "+telefone, "11:00", "BBB2B22"); code != 201 {
		t.Fatalf("segundo agendamento (mesmo telefone com +55): %d", code)
	}
	if code := agendar("99999-1234", "12:00", "CCC3C33"); code != 400 {
		t.Fatalf("telefone sem DDD devia ser recusado, veio %d", code)
	}
	var clientes int
	db.QueryRowContext(ctx, "SELECT count(DISTINCT cliente_id) FROM agendamentos WHERE servico_id=$1", servico).Scan(&clientes)
	if clientes != 1 {
		t.Fatalf("o mesmo telefone devia ser um cliente só, vieram %d", clientes)
	}
	var email string
	db.QueryRowContext(ctx, "SELECT email FROM usuarios WHERE telefone=$1", telefone).Scan(&email)
	if !strings.HasSuffix(email, dominioBalcao) {
		t.Fatalf("e-mail interno inesperado: %q", email)
	}
}
