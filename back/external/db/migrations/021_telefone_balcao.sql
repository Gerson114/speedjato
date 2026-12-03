-- Clientes atendidos no balcão são identificados pelo telefone (só dígitos,
-- com DDD). Quem se cadastra pelo app continua entrando pelo e-mail.
ALTER TABLE usuarios ADD COLUMN telefone TEXT CHECK (telefone ~ '^[0-9]{10,11}$');
CREATE UNIQUE INDEX usuarios_telefone ON usuarios (telefone) WHERE telefone IS NOT NULL;
