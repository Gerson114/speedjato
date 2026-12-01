ALTER TABLE agenda_servicos ADD COLUMN tipo_veiculo TEXT NOT NULL DEFAULT 'carro'
    CHECK (tipo_veiculo IN ('carro', 'moto'));
ALTER TABLE agenda_servicos ADD COLUMN preco_promocional_centavos BIGINT
    CHECK (preco_promocional_centavos IS NULL
        OR (preco_promocional_centavos >= 0 AND preco_promocional_centavos < preco_centavos));
