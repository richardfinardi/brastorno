BEGIN;
CREATE TABLE IF NOT EXISTS br_inv_posicao_link (
 id uuid PRIMARY KEY, cod_empresa integer NOT NULL CHECK (cod_empresa BETWEEN 1 AND 6),
 token_hash varchar(64) NOT NULL UNIQUE, criado_por text NOT NULL,
 criado_em timestamptz NOT NULL DEFAULT NOW(), expira_em timestamptz NOT NULL,
 revogado_em timestamptz, revogado_por text
);
CREATE TABLE IF NOT EXISTS br_inv_posicao_log (
 id bigserial PRIMARY KEY, link_id uuid NOT NULL REFERENCES br_inv_posicao_link(id),
 cod_empresa integer NOT NULL, cod_produto integer NOT NULL, usuario text NOT NULL,
 local_anterior text NOT NULL, local_novo text NOT NULL, criado_em timestamptz NOT NULL DEFAULT NOW()
);
ALTER TABLE br_inv_posicao_log ADD COLUMN IF NOT EXISTS u_local_anterior text;
ALTER TABLE br_inv_posicao_log ADD COLUMN IF NOT EXISTS u_local_novo text;
CREATE INDEX IF NOT EXISTS br_inv_posicao_log_prod ON br_inv_posicao_log(cod_empresa,cod_produto,criado_em);
COMMIT;
