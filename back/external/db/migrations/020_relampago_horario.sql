-- Janela da promoção relâmpago: só vale de inicia_em até termina_em.
-- termina_em vazio = vale até acabarem as vagas ou ser encerrada.
ALTER TABLE promocoes_relampago ADD COLUMN inicia_em TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE promocoes_relampago ADD COLUMN termina_em TIMESTAMPTZ;
UPDATE promocoes_relampago SET inicia_em = criada_em;
ALTER TABLE promocoes_relampago ADD CONSTRAINT promocoes_relampago_janela
    CHECK (termina_em IS NULL OR termina_em > inicia_em);
-- Agora um serviço pode ter uma promoção no ar e outra agendada para depois.
-- A criação garante que os horários não se sobrepõem.
DROP INDEX promocoes_relampago_ativa;
CREATE INDEX promocoes_relampago_servico_ativa ON promocoes_relampago (servico_id, inicia_em) WHERE ativa;
