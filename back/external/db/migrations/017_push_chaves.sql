-- Chaves VAPID geradas pelo servidor quando VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY
-- não estão configuradas. Ficam no banco para não mudar a cada reinício.
CREATE TABLE push_chaves (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    publica TEXT NOT NULL,
    privada TEXT NOT NULL,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
