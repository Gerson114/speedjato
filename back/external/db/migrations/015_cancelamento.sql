-- Registra quem cancelou, quando e por quê.
ALTER TABLE agendamentos ADD COLUMN cancelado_por TEXT CHECK (cancelado_por IN ('cliente', 'admin'));
ALTER TABLE agendamentos ADD COLUMN cancelado_em TIMESTAMPTZ;
ALTER TABLE agendamentos ADD COLUMN motivo_cancelamento TEXT NOT NULL DEFAULT '';
-- Até esta versão só o lava-jato podia cancelar.
UPDATE agendamentos SET cancelado_por = 'admin' WHERE status = 'cancelado';
CREATE INDEX agendamentos_cancelados ON agendamentos (cancelado_em DESC) WHERE status = 'cancelado';
