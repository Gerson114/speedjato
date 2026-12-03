package auth

import (
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
)

func TestRenovarSessao(t *testing.T) {
	t.Setenv("JWT_SECRET", "segredo-de-teste")
	gin.SetMode(gin.TestMode)
	claims := func(emitido time.Duration, duracao time.Duration) *Claims {
		ini := time.Now().Add(-emitido)
		return &Claims{UserID: 7, Email: "a@b.c", Role: "user", SessaoVersao: 3, RegisteredClaims: jwt.RegisteredClaims{
			IssuedAt: jwt.NewNumericDate(ini), ExpiresAt: jwt.NewNumericDate(ini.Add(duracao)),
		}}
	}
	rodar := func(caminho, auth string, cl *Claims) string {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest("GET", caminho, nil)
		if auth != "" {
			c.Request.Header.Set("Authorization", auth)
		}
		renovarSessao(c, cl)
		return w.Header().Get("Set-Cookie")
	}
	casos := []struct {
		nome    string
		caminho string
		auth    string
		cl      *Claims
		renova  bool
	}{
		{"manter conectado, usado depois de 1 dia", "/usuario/agendamentos", "", claims(24*time.Hour, rememberedTokenDuration), true},
		{"manter conectado, recém emitido", "/usuario/agendamentos", "", claims(time.Hour, rememberedTokenDuration), false},
		{"sessão curta não renova", "/usuario/agendamentos", "", claims(20*time.Hour, tokenDuration), false},
		{"header Authorization não renova", "/usuario/agendamentos", "Bearer x", claims(24*time.Hour, rememberedTokenDuration), false},
		{"admin não renova", "/admin/agenda", "", claims(24*time.Hour, rememberedTokenDuration), false},
	}
	for _, c := range casos {
		cookie := rodar(c.caminho, c.auth, c.cl)
		if (cookie != "") != c.renova {
			t.Errorf("%s: renovou=%v", c.nome, cookie != "")
			continue
		}
		if !c.renova {
			continue
		}
		valor := strings.TrimPrefix(strings.SplitN(cookie, ";", 2)[0], "token=")
		novo, err := ValidarToken(valor)
		if err != nil {
			t.Fatalf("%s: token novo inválido: %v", c.nome, err)
		}
		if novo.UserID != 7 || novo.SessaoVersao != 3 || time.Until(novo.ExpiresAt.Time) < 29*24*time.Hour {
			t.Errorf("%s: token novo errado: %+v", c.nome, novo)
		}
		if !strings.Contains(cookie, "HttpOnly") || !strings.Contains(cookie, "SameSite=Strict") {
			t.Errorf("%s: cookie sem proteção: %s", c.nome, cookie)
		}
	}
}
