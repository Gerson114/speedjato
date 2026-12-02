-- Promoção relâmpago: as primeiras N reservas de um serviço pagam um preço
-- especial. Cada reserva que ganhou a promoção guarda o id dela; reservas
-- canceladas devolvem a vaga.
CREATE TABLE promocoes_relampago (
    id BIGSERIAL PRIMARY KEY,
    servico_id INTEGER NOT NULL REFERENCES agenda_servicos(id),
    preco_centavos BIGINT NOT NULL CHECK (preco_centavos >= 0),
    vagas INTEGER NOT NULL CHECK (vagas BETWEEN 1 AND 1000),
    ativa BOOLEAN NOT NULL DEFAULT TRUE,
    criada_em TIMESTAMPTZ NOT NULL DEFAULT now(),
    encerrada_em TIMESTAMPTZ
);
-- No máximo uma promoção relâmpago ativa por serviço.
CREATE UNIQUE INDEX promocoes_relampago_ativa ON promocoes_relampago (servico_id) WHERE ativa;

ALTER TABLE agendamentos ADD COLUMN promocao_relampago_id BIGINT REFERENCES promocoes_relampago(id);
CREATE INDEX agendamentos_promocao_relampago ON agendamentos (promocao_relampago_id)
    WHERE promocao_relampago_id IS NOT NULL;

-- Nova aba do painel que pode ser liberada para funcionários.
ALTER TABLE usuarios DROP CONSTRAINT usuarios_abas_check;
ALTER TABLE usuarios ADD CONSTRAINT usuarios_abas_check CHECK (
    abas <@ ARRAY['agenda', 'historico', 'visao', 'servicos', 'config', 'estoque', 'promocoes']::text[]
);
