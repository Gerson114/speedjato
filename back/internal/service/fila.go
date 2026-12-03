package service

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"sort"
	"time"
)

// reservaFila é uma reserva ativa do dia, usada para calcular a ocupação.
type reservaFila struct {
	id          int64
	inicio, fim int
	podeSubir   bool
}

// BloquearAgenda trava a configuração da agenda. É o mesmo bloqueio usado na
// criação de reservas e no processamento de ausências, então a fila nunca é
// reorganizada ao mesmo tempo que uma reserva nova ocupa um horário.
// Deve ser a primeira trava da transação, para não criar deadlock.
func BloquearAgenda(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, "SELECT 1 FROM agenda_config WHERE id = 1 FOR UPDATE")
	return err
}

// expedienteDeHoje marca os minutos em que o lava-jato está aberto no dia da
// semana informado (ISO: segunda = 1, domingo = 7).
func expedienteDeHoje(horarios []byte, diaSemana int) (aberto [1440]bool, err error) {
	var lista []struct {
		DiaSemana int    `json:"diaSemana"`
		Abre      string `json:"abre"`
		Fecha     string `json:"fecha"`
	}
	if err = json.Unmarshal(horarios, &lista); err != nil {
		return aberto, err
	}
	minuto := func(h string) (int, bool) {
		if h == "24:00" {
			return 1440, true
		}
		t, err := time.Parse("15:04", h)
		return t.Hour()*60 + t.Minute(), err == nil
	}
	for _, h := range lista {
		ini, ok1 := minuto(h.Abre)
		fim, ok2 := minuto(h.Fecha)
		if h.DiaSemana != diaSemana || !ok1 || !ok2 {
			continue
		}
		for m := max(ini, 0); m < min(fim, 1440); m++ {
			aberto[m] = true
		}
	}
	return aberto, nil
}

// AnteciparChegados puxa para mais cedo os carros que já chegaram e aguardam,
// quando um horário de hoje fica livre (lavagem que acabou antes do previsto,
// cliente que faltou ou carro que chegou com o box vazio).
//
// Cada carro, na ordem do horário marcado, vai para o primeiro minuto livre a
// partir de agora, mantendo a duração do serviço e respeitando a capacidade.
// Carros que ainda não chegaram mantêm o horário deles e continuam ocupando a
// vaga, então ninguém é empurrado para depois. Chame dentro de uma transação
// que já fez BloquearAgenda. Ninguém é movido para fora do expediente.
func AnteciparChegados(ctx context.Context, tx *sql.Tx) error {
	var capacidade, agora, diaSemana int
	var horarios []byte
	var dia string
	if err := tx.QueryRowContext(ctx, `SELECT capacidade, horarios,
 to_char(now() AT TIME ZONE 'America/Fortaleza','YYYY-MM-DD'),
 EXTRACT(ISODOW FROM now() AT TIME ZONE 'America/Fortaleza')::int,
 EXTRACT(HOUR FROM now() AT TIME ZONE 'America/Fortaleza')::int * 60 +
 EXTRACT(MINUTE FROM now() AT TIME ZONE 'America/Fortaleza')::int
 FROM agenda_config WHERE id = 1 FOR UPDATE`).Scan(&capacidade, &horarios, &dia, &diaSemana, &agora); err != nil {
		return err
	}
	if capacidade < 1 {
		return nil
	}
	aberto, err := expedienteDeHoje(horarios, diaSemana)
	if err != nil {
		return err
	}

	rows, err := tx.QueryContext(ctx, `SELECT id, inicio, fim,
 status='confirmado' AND chegou AND lavagem_status IN ('aguardando','proximo')
 FROM agendamentos WHERE dia=$1::date AND status<>'cancelado'
 ORDER BY inicio, id FOR UPDATE`, dia)
	if err != nil {
		return err
	}
	var reservas []reservaFila
	for rows.Next() {
		var r reservaFila
		if err := rows.Scan(&r.id, &r.inicio, &r.fim, &r.podeSubir); err != nil {
			rows.Close()
			return err
		}
		reservas = append(reservas, r)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	if err := rows.Close(); err != nil {
		return err
	}

	for _, m := range planejarAntecipacao(reservas, agora, capacidade, aberto) {
		if _, err := tx.ExecContext(ctx, `UPDATE agendamentos SET inicio=$2, fim=$3 WHERE id=$1`, m.id, m.inicio, m.fim); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO avisos_cliente(cliente_id,agendamento_id,tipo,mensagem)
 SELECT cliente_id,id,'horario_antecipado',$2 FROM agendamentos WHERE id=$1
 ON CONFLICT (agendamento_id,tipo) DO UPDATE SET mensagem=EXCLUDED.mensagem, criado_em=now(), lido=false, push_enviado=false`,
			m.id, fmt.Sprintf("Seu atendimento foi antecipado para hoje às %02d:%02d.", m.inicio/60, m.inicio%60)); err != nil {
			return err
		}
	}
	return nil
}

// planejarAntecipacao devolve as reservas que mudam de horário, já com o novo
// início e fim. Função pura para facilitar o teste.
func planejarAntecipacao(reservas []reservaFila, agora, capacidade int, aberto [1440]bool) []reservaFila {
	var ocupacao [1441]int
	marcar := func(r reservaFila, delta int) {
		for m := max(r.inicio, 0); m < min(r.fim, 1440); m++ {
			ocupacao[m] += delta
		}
	}
	for _, r := range reservas {
		marcar(r, 1)
	}

	ordem := make([]reservaFila, len(reservas))
	copy(ordem, reservas)
	sort.SliceStable(ordem, func(i, j int) bool { return ordem[i].inicio < ordem[j].inicio })

	var mudancas []reservaFila
	for _, r := range ordem {
		if !r.podeSubir || r.inicio <= agora {
			continue
		}
		duracao := r.fim - r.inicio
		marcar(r, -1)
		novo := r
		for s := agora; s < r.inicio; s++ {
			livre := true
			for m := s; m < s+duracao; m++ {
				if !aberto[m] || ocupacao[m] >= capacidade {
					livre = false
					s = m // o próximo início possível é depois deste minuto cheio ou fechado
					break
				}
			}
			if livre {
				novo.inicio, novo.fim = s, s+duracao
				break
			}
		}
		marcar(novo, 1)
		if novo.inicio != r.inicio {
			mudancas = append(mudancas, novo)
		}
	}
	return mudancas
}
