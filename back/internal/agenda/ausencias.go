package agenda

import (
	"context"
	"database/sql"
	"errors"

	"lava/internal/service"
)

// ProcessarAusencias cancela uma ausência e antecipa um cliente presente quando há capacidade.
func ProcessarAusencias(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	// O mesmo bloqueio é usado na criação de reservas, preservando a capacidade.
	cfg, err := lerConfig(ctx, tx, true)
	if err != nil {
		return err
	}

	var id int64
	err = tx.QueryRowContext(ctx, `
		SELECT id FROM agendamentos
		WHERE status='confirmado' AND NOT chegou AND lavagem_status='aguardando'
		  AND dia = (now() AT TIME ZONE 'America/Fortaleza')::date
		  AND dia + inicio * interval '1 minute' + $1 * interval '1 minute'
		      < (now() AT TIME ZONE 'America/Fortaleza')
		ORDER BY inicio,id LIMIT 1 FOR UPDATE`, cfg.Tolerancia).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		// Sem ausência agora, mas a fila é conferida a cada rodada: cobre
		// qualquer horário liberado que não passou pelas ações do painel.
		if err := service.AnteciparChegados(ctx, tx); err != nil {
			return err
		}
		return tx.Commit()
	}
	if err != nil {
		return err
	}

	result, err := tx.ExecContext(ctx, `UPDATE agendamentos SET status='cancelado', cancelado_por='admin', cancelado_em=now(),
		motivo_cancelamento='Não compareceu dentro da tolerância'
		WHERE id=$1 AND status='confirmado' AND NOT chegou AND lavagem_status='aguardando'`, id)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil || n == 0 {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO avisos_cliente(cliente_id,agendamento_id,tipo,mensagem)
		SELECT cliente_id,id,'ausencia','Seu agendamento foi cancelado porque a chegada não foi registrada dentro do prazo.'
		FROM agendamentos WHERE id=$1 ON CONFLICT (agendamento_id,tipo) DO NOTHING`, id)
	if err != nil {
		return err
	}

	// A vaga do ausente fica livre: os carros que já chegaram sobem na fila.
	if err := service.AnteciparChegados(ctx, tx); err != nil {
		return err
	}
	return tx.Commit()
}
