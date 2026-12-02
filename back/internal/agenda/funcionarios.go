package agenda

import (
	"database/sql"
	"errors"
	"net/http"
	"net/mail"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/lib/pq"
	"golang.org/x/crypto/bcrypt"
	"lava/internal/registro/auth"
)

// Abas do painel administrativo que podem ser liberadas para funcionários.
const (
	abaAgenda    = "agenda"
	abaHistorico = "historico"
	abaVisao     = "visao"
	abaServicos  = "servicos"
	abaConfig    = "config"
	abaEstoque   = "estoque"
	abaPromocoes = "promocoes"
)

var abasDoPainel = []string{abaAgenda, abaHistorico, abaVisao, abaServicos, abaConfig, abaEstoque, abaPromocoes}

func exigirEquipe() gin.HandlerFunc {
	return func(c *gin.Context) {
		if !auth.EhEquipe(c.GetString(auth.ContextRole)) {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "Acesso não permitido a este painel"})
			return
		}
		c.Next()
	}
}

// temAba diz se a conta pode usar a aba: o administrador pode todas.
func temAba(c *gin.Context, aba string) bool {
	if c.GetString(auth.ContextRole) == auth.RoleAdmin {
		return true
	}
	abas, _ := c.Get(auth.ContextAbas)
	lista, _ := abas.([]string)
	return slices.Contains(lista, aba)
}

func negarAba(c *gin.Context) {
	c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "Sua conta não tem acesso a esta parte do painel"})
}

// exigirAba libera a rota para quem tem pelo menos uma das abas.
func exigirAba(abas ...string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if slices.ContainsFunc(abas, func(aba string) bool { return temAba(c, aba) }) {
			c.Next()
			return
		}
		negarAba(c)
	}
}

// eu informa ao painel quem entrou e quais abas mostrar.
func (a api) eu(c *gin.Context) {
	var nome string
	if err := a.db.QueryRowContext(c.Request.Context(), "SELECT username FROM usuarios WHERE id=$1", c.GetInt(auth.ContextUserID)).Scan(&nome); err != nil {
		falha(c, err)
		return
	}
	role := c.GetString(auth.ContextRole)
	abas := slices.DeleteFunc(slices.Clone(abasDoPainel), func(aba string) bool { return !temAba(c, aba) })
	c.JSON(http.StatusOK, gin.H{"nome": nome, "role": role, "abas": abas})
}

type funcionario struct {
	ID       int      `json:"id"`
	Nome     string   `json:"nome"`
	Email    string   `json:"email"`
	Abas     []string `json:"abas"`
	Liberado bool     `json:"ativo"`
}

func (a api) funcionarios(c *gin.Context) {
	rows, err := a.db.QueryContext(c.Request.Context(), "SELECT id,username,email,abas,liberado FROM usuarios WHERE role='funcionario' ORDER BY username,id")
	if err != nil {
		falha(c, err)
		return
	}
	defer rows.Close()
	lista := []funcionario{}
	for rows.Next() {
		var f funcionario
		if err := rows.Scan(&f.ID, &f.Nome, &f.Email, pq.Array(&f.Abas), &f.Liberado); err != nil {
			falha(c, err)
			return
		}
		if f.Abas == nil {
			f.Abas = []string{}
		}
		lista = append(lista, f)
	}
	if err := rows.Err(); err != nil {
		falha(c, err)
		return
	}
	c.JSON(http.StatusOK, lista)
}

// abasValidas tira repetidas e recusa nomes que não existem no painel.
func abasValidas(abas []string) ([]string, bool) {
	limpas := []string{}
	for _, aba := range abas {
		if !slices.Contains(abasDoPainel, aba) {
			return nil, false
		}
		if !slices.Contains(limpas, aba) {
			limpas = append(limpas, aba)
		}
	}
	return limpas, true
}

func senhaValida(senha string) bool {
	return utf8.RuneCountInString(senha) >= 8 && len(senha) <= 72
}

func (a api) criarFuncionario(c *gin.Context) {
	var p struct {
		Nome  string   `json:"nome"`
		Email string   `json:"email"`
		Senha string   `json:"senha"`
		Abas  []string `json:"abas"`
	}
	if c.ShouldBindJSON(&p) != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Dados do funcionário inválidos"})
		return
	}
	p.Nome = strings.TrimSpace(p.Nome)
	p.Email = strings.ToLower(strings.TrimSpace(p.Email))
	endereco, errEmail := mail.ParseAddress(p.Email)
	if p.Nome == "" || utf8.RuneCountInString(p.Nome) > 120 || errEmail != nil || endereco.Address != p.Email || len(p.Email) > 254 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Informe nome e e-mail válidos"})
		return
	}
	if !senhaValida(p.Senha) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "A senha precisa ter de 8 a 72 caracteres"})
		return
	}
	abas, ok := abasValidas(p.Abas)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Aba inválida"})
		return
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(p.Senha), bcrypt.DefaultCost)
	if err != nil {
		falha(c, err)
		return
	}
	var f funcionario
	err = a.db.QueryRowContext(c.Request.Context(), `INSERT INTO usuarios(username,email,password,role,liberado,abas)
 VALUES($1,$2,$3,'funcionario',true,$4) RETURNING id,username,email,abas,liberado`,
		p.Nome, p.Email, string(hash), pq.Array(abas)).Scan(&f.ID, &f.Nome, &f.Email, pq.Array(&f.Abas), &f.Liberado)
	var pgErr *pq.Error
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		c.JSON(http.StatusConflict, gin.H{"error": "Este e-mail já tem cadastro"})
		return
	}
	if err != nil {
		falha(c, err)
		return
	}
	if f.Abas == nil {
		f.Abas = []string{}
	}
	c.JSON(http.StatusCreated, f)
}

// editarFuncionario muda nome, abas, bloqueio e, se informada, a senha.
// Qualquer mudança de abas, bloqueio ou senha encerra as sessões abertas.
func (a api) editarFuncionario(c *gin.Context) {
	id, ok := idPositivo(c.Param("id"))
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Funcionário inválido"})
		return
	}
	var p struct {
		Nome  string   `json:"nome"`
		Abas  []string `json:"abas"`
		Ativo *bool    `json:"ativo"`
		Senha string   `json:"senha"`
	}
	if c.ShouldBindJSON(&p) != nil || p.Ativo == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Dados do funcionário inválidos"})
		return
	}
	p.Nome = strings.TrimSpace(p.Nome)
	if p.Nome == "" || utf8.RuneCountInString(p.Nome) > 120 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Informe o nome do funcionário"})
		return
	}
	abas, ok := abasValidas(p.Abas)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Aba inválida"})
		return
	}
	senha := sql.NullString{}
	if p.Senha != "" {
		if !senhaValida(p.Senha) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "A senha precisa ter de 8 a 72 caracteres"})
			return
		}
		hash, err := bcrypt.GenerateFromPassword([]byte(p.Senha), bcrypt.DefaultCost)
		if err != nil {
			falha(c, err)
			return
		}
		senha = sql.NullString{String: string(hash), Valid: true}
	}
	var f funcionario
	err := a.db.QueryRowContext(c.Request.Context(), `UPDATE usuarios SET username=$2, abas=$3, liberado=$4, password=COALESCE($5,password)
 WHERE id=$1 AND role='funcionario' RETURNING id,username,email,abas,liberado`,
		id, p.Nome, pq.Array(abas), *p.Ativo, senha).Scan(&f.ID, &f.Nome, &f.Email, pq.Array(&f.Abas), &f.Liberado)
	if err != nil {
		falha(c, err)
		return
	}
	if f.Abas == nil {
		f.Abas = []string{}
	}
	c.JSON(http.StatusOK, f)
}

func (a api) removerFuncionario(c *gin.Context) {
	id, ok := idPositivo(c.Param("id"))
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Funcionário inválido"})
		return
	}
	res, err := a.db.ExecContext(c.Request.Context(), "DELETE FROM usuarios WHERE id=$1 AND role='funcionario'", id)
	var pgErr *pq.Error
	if errors.As(err, &pgErr) && pgErr.Code == "23503" {
		c.JSON(http.StatusConflict, gin.H{"error": "Este funcionário tem registros ligados à conta. Desative a conta em vez de remover."})
		return
	}
	if err != nil {
		falha(c, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "Funcionário não encontrado"})
		return
	}
	c.Status(http.StatusNoContent)
}
