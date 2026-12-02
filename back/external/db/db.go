package database

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"
	"os"
	"time"

	"lava/internal/config"

	_ "github.com/lib/pq" // driver "postgres" para database/sql
)

// ConnectDB abre uma conexão *sql.DB com o PostgreSQL.
// É essa conexão que os handlers e services usam (todos esperam *sql.DB).
func ConnectDB() (*sql.DB, error) {
	db, err := sql.Open("postgres", os.Getenv("DATABASE_URL"))
	if err != nil {
		return nil, fmt.Errorf("erro ao abrir conexão: %w", err)
	}

	limite := config.LimiteConexoesBanco()
	db.SetMaxOpenConns(limite)
	db.SetMaxIdleConns(min(config.ConexoesBancoOciosas, limite))
	db.SetConnMaxLifetime(time.Hour)

	// Ao religar a máquina o banco costuma subir depois da API. Espera até
	// 60 s em vez de derrubar o processo e encher o log de reinícios.
	prazo := time.Now().Add(60 * time.Second)
	for tentativa := 1; ; tentativa++ {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		err = db.PingContext(ctx)
		cancel()
		if err == nil {
			return db, nil
		}
		if time.Now().After(prazo) {
			_ = db.Close()
			return nil, fmt.Errorf("erro ao conectar ao banco: %w", err)
		}
		if tentativa == 1 {
			slog.Warn("banco ainda indisponível, tentando de novo", "err", err)
		}
		time.Sleep(2 * time.Second)
	}
}
