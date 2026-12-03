package service

import (
	"reflect"
	"testing"
)

const h = 60

// aberto o dia inteiro, para os testes que não tratam de expediente.
var aberto = func() (a [1440]bool) {
	for i := range a {
		a[i] = true
	}
	return
}()

func TestLavagemQueAcabaCedoPuxaOsChegados(t *testing.T) {
	// A: 13h–14h, terminou às 13h30 (fim já cortado para a hora real).
	// B e C chegaram; D ainda não chegou e mantém o horário.
	reservas := []reservaFila{
		{id: 1, inicio: 13 * h, fim: 13*h + 30},
		{id: 2, inicio: 14 * h, fim: 15 * h, podeSubir: true},
		{id: 3, inicio: 15 * h, fim: 16 * h, podeSubir: true},
		{id: 4, inicio: 16 * h, fim: 17 * h},
	}
	got := planejarAntecipacao(reservas, 13*h+30, 1, aberto)
	want := []reservaFila{
		{id: 2, inicio: 13*h + 30, fim: 14*h + 30, podeSubir: true},
		{id: 3, inicio: 14*h + 30, fim: 15*h + 30, podeSubir: true},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestChegadoNaoPassaPorCimaDeQuemNaoChegou(t *testing.T) {
	// B não chegou e segura 14h–15h. C (1 h) chegou, mas só cabe 13h30–14h se
	// durar 30 min; como dura 1 h, fica onde está.
	reservas := []reservaFila{
		{id: 2, inicio: 14 * h, fim: 15 * h},
		{id: 3, inicio: 15 * h, fim: 16 * h, podeSubir: true},
	}
	if got := planejarAntecipacao(reservas, 13*h+30, 1, aberto); len(got) != 0 {
		t.Fatalf("não devia mover: %+v", got)
	}
	// Com 30 min de serviço, C cabe na folga antes de B.
	reservas[1].fim = 15*h + 30
	got := planejarAntecipacao(reservas, 13*h+30, 1, aberto)
	if len(got) != 1 || got[0].inicio != 13*h+30 || got[0].fim != 14*h {
		t.Fatalf("got %+v", got)
	}
}

func TestRespeitaCapacidade(t *testing.T) {
	// Dois boxes: um ocupado até 15h, o outro livre agora.
	reservas := []reservaFila{
		{id: 1, inicio: 13 * h, fim: 15 * h},
		{id: 2, inicio: 15 * h, fim: 16 * h, podeSubir: true},
		{id: 3, inicio: 15 * h, fim: 16 * h, podeSubir: true},
	}
	got := planejarAntecipacao(reservas, 14*h, 2, aberto)
	want := []reservaFila{
		{id: 2, inicio: 14 * h, fim: 15 * h, podeSubir: true},
		{id: 3, inicio: 15 * h, fim: 16 * h, podeSubir: true},
	}
	if len(got) != 1 || got[0] != want[0] {
		t.Fatalf("got %+v", got)
	}
}

func TestNaoMexeEmQuemJaEstaNoHorario(t *testing.T) {
	reservas := []reservaFila{{id: 2, inicio: 13 * h, fim: 14 * h, podeSubir: true}}
	if got := planejarAntecipacao(reservas, 13*h+10, 1, aberto); len(got) != 0 {
		t.Fatalf("got %+v", got)
	}
}

func TestNaoAntecipaParaDentroDaPausa(t *testing.T) {
	// Aberto 08h–12h e 13h–18h. Carro chegou às 11h30 para as 14h (1 h):
	// não cabe antes do almoço, então vai para 13h, quando reabre.
	var expediente [1440]bool
	for m := 8 * h; m < 12*h; m++ {
		expediente[m] = true
	}
	for m := 13 * h; m < 18*h; m++ {
		expediente[m] = true
	}
	reservas := []reservaFila{{id: 1, inicio: 14 * h, fim: 15 * h, podeSubir: true}}
	got := planejarAntecipacao(reservas, 11*h+30, 1, expediente)
	if len(got) != 1 || got[0].inicio != 13*h || got[0].fim != 14*h {
		t.Fatalf("got %+v", got)
	}
}

func TestExpedienteDeHoje(t *testing.T) {
	cfg := []byte(`[{"diaSemana":4,"abre":"08:00","fecha":"12:00"},{"diaSemana":5,"abre":"00:00","fecha":"24:00"}]`)
	a, err := expedienteDeHoje(cfg, 4)
	if err != nil || !a[8*h] || !a[12*h-1] || a[12*h] || a[7*h+59] {
		t.Fatalf("quinta errada: %v", err)
	}
	b, _ := expedienteDeHoje(cfg, 5)
	if !b[0] || !b[1439] {
		t.Fatal("sexta devia estar aberta o dia todo")
	}
}
