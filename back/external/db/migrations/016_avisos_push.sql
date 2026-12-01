-- Avisos que já existiam não são enviados como notificação.
ALTER TABLE avisos_cliente ADD COLUMN push_enviado BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE avisos_cliente ALTER COLUMN push_enviado SET DEFAULT false;
CREATE INDEX avisos_cliente_push_pendente ON avisos_cliente (id) WHERE NOT push_enviado;

-- Aparelhos do cliente que aceitaram receber notificações (Web Push).
CREATE TABLE push_inscricoes (
    id BIGSERIAL PRIMARY KEY,
    cliente_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX push_inscricoes_cliente ON push_inscricoes (cliente_id);
