# Posicoes de estoque - instalacao

Modulo independente. Nao substitua api.py nem os routers existentes.

Opcao automatica: execute INSTALAR_POSICOES_BRASTORNO.bat no CMD do servidor. O instalador usa C:\api-dados\api.py, faz backup, atualiza o modulo e executa a migracao idempotente. Reinicie a API pelo BAT habitual apos a instalacao.

1. Verifique o schema PostgreSQL: TPRODUTO.COD_EMPRESA, CODIGO, CODIGO_INTERNO, NOME, INATIVO, U_LOCALIZACAO, LOCALIZACAO_ESTOQUE; CSENHA.NOME, COD_EMPRESA, INATIVO, U_INVENT e U_INVENT_GESTOR. A referencia de autenticacao existente usa CSENHA.COD_EMPRESA=1.
2. Execute posicoes_setup.sql no banco CPS (cria exclusivamente duas tabelas auxiliares e um indice).
3. Copie inventario_posicoes.py para C:\api-dados, ao lado de auth.py e conexao.py.
4. Acrescente na API principal, antes de iniciar o Uvicorn:

    from inventario_posicoes import router as inventario_posicoes_router
    app.include_router(inventario_posicoes_router)

5. Caso Windows nao possua dados IANA para ZoneInfo, instale tzdata no mesmo Python da API. CORS deve permitir Authorization e X-Inventario-Link para o dominio do portal.
6. Reinicie o servidor e homologue em ambiente de teste: gestor cria/revoga link; usuario U_INVENT entra; usuario sem U_INVENT recebe 403; busca sem atribuicao; cache permanece ao recarregar; envio modifica exclusivamente TPRODUTO.LOCALIZACAO_ESTOQUE e TPRODUTO.U_LOCALIZACAO, preservando campos nao editados; conflito de edicao retorna 409 sem gravar o lote; revogacao impede novas gravacoes.

A nova rota grava somente localizacao e log. Nao chama contagem, conferencia, Kardex ou aplicacao de saldo. O link vale por empresa e nao e uma credencial de login. Rascunhos ficam por usuario/empresa no aparelho. Lotes de ate 200 itens; cada lote e atomico. Se o envio for interrompido, apenas lotes confirmados saem do cache. Nao ha envio automatico.
