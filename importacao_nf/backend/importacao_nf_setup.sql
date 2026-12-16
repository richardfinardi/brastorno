CREATE TABLE IF NOT EXISTS public.br_imp_nf_log (
 lote_hash varchar(64) PRIMARY KEY,
 cod_empresa integer NOT NULL,
 modelo varchar(3) NOT NULL,
 serie varchar(5) NOT NULL,
 sub_serie varchar(5) NOT NULL,
 numero integer NOT NULL,
 usuario text NOT NULL,
 criado_em timestamptz NOT NULL DEFAULT now(),
 qtde_itens integer NOT NULL,
 valor_total numeric(24,2) NOT NULL,
 aut_inicio integer NOT NULL,
 aut_fim integer NOT NULL,
 itens jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS br_imp_nf_log_nota_idx ON public.br_imp_nf_log(cod_empresa,modelo,serie,sub_serie,numero,criado_em);

CREATE TABLE IF NOT EXISTS public.br_imp_nf_estoque_log (
 id bigserial PRIMARY KEY,
 cod_empresa integer NOT NULL,
 modelo varchar(3) NOT NULL,
 serie varchar(5) NOT NULL,
 sub_serie varchar(5) NOT NULL,
 numero integer NOT NULL,
 usuario text NOT NULL,
 operacao varchar(7) NOT NULL,
 alterados integer NOT NULL,
 criado_em timestamptz NOT NULL DEFAULT now(),
 antes jsonb NOT NULL,
 depois jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS public.br_inv_nf_lote (
 id varchar(32) PRIMARY KEY, cod_empresa integer NOT NULL,
 operacao varchar(7) NOT NULL CHECK(operacao IN ('ENTRADA','SAIDA')),
 usuario text NOT NULL, criado_em timestamptz NOT NULL DEFAULT now(),
 inicio date NOT NULL, fim date NOT NULL, qtde_itens integer NOT NULL CHECK(qtde_itens BETWEEN 1 AND 100),
 valor_total numeric(24,2) NOT NULL,
 modelo varchar(3), serie varchar(5), sub_serie varchar(5), numero integer,
 UNIQUE(cod_empresa,modelo,serie,sub_serie,numero)
);
CREATE TABLE IF NOT EXISTS public.br_inv_nf_item (
 lote_id varchar(32) NOT NULL REFERENCES public.br_inv_nf_lote(id),
 cod_empresa integer NOT NULL, cod_deposito integer NOT NULL,
 referencia text NOT NULL, cod_produto integer NOT NULL, dados jsonb NOT NULL,
 PRIMARY KEY(cod_empresa,cod_deposito,referencia,cod_produto)
);
CREATE INDEX IF NOT EXISTS br_inv_nf_item_lote ON public.br_inv_nf_item(lote_id);
