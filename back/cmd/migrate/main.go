package main

import (
	"context"
	"github.com/joho/godotenv"
	database "lava/external/db"
	"log/slog"
	"os"
	"time"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	if os.Getenv("APP_ENV") != "production" {
		if godotenv.Load() != nil {
			_ = godotenv.Load("../.env")
		}
	}
	db, err := database.ConnectDB()
	if err != nil {
		slog.Error("falha nas migrações", "err", err)
		os.Exit(1)
	}
	defer db.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	if err := database.Migrar(ctx, db); err != nil {
		slog.Error("falha nas migrações", "err", err)
		db.Close()
		os.Exit(1)
	}
	slog.Info("migrações aplicadas")
}
