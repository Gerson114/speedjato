-- Contas de funcionário: criadas pelo administrador, com as abas do painel
-- que cada um pode usar.
ALTER TABLE usuarios ADD COLUMN abas TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE usuarios ADD CONSTRAINT usuarios_role_check CHECK (role IN ('user', 'admin', 'funcionario'));
ALTER TABLE usuarios ADD CONSTRAINT usuarios_abas_check CHECK (
    abas <@ ARRAY['agenda', 'historico', 'visao', 'servicos', 'config', 'estoque']::text[]
);
-- Mudar as abas encerra as sessões abertas do funcionário.
CREATE OR REPLACE FUNCTION invalidar_sessoes_usuario() RETURNS TRIGGER AS $$
BEGIN
    IF NEW.password IS DISTINCT FROM OLD.password
       OR NEW.role IS DISTINCT FROM OLD.role
       OR NEW.liberado IS DISTINCT FROM OLD.liberado
       OR NEW.abas IS DISTINCT FROM OLD.abas THEN
        NEW.sessao_versao := OLD.sessao_versao + 1;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE OR REPLACE TRIGGER usuarios_invalidar_sessoes
BEFORE UPDATE OF password, role, liberado, abas ON usuarios
FOR EACH ROW EXECUTE FUNCTION invalidar_sessoes_usuario();
