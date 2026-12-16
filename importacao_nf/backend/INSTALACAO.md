# Importacao de NF - V3 piloto
- Usa JWT e CSENHA.U_IMP_NF ou U_GESTOR da empresa 1, conforme os outros modulos.
- NF-e modelo 55, empresas 1 a 6. Busca notas recentes ou numero exato. Permissao global, como os outros modulos.
- Planilha XLSX, codigo em texto, quantidade e valor unitario; ate 100 itens por NF incluindo os existentes. NCM ausente e aviso; fator de conversao diferente de 1 bloqueado (nao validado).
- Somente INSERT em TNOTA_FISCAL_ITEM, UPDATE TGENERAT e INSERT em BR_IMP_NF_LOG; nenhum calculo fiscal, estoque ou financeiro. Mesmo conjunto de campos do INSERT de teste da NF 14745.
- Janela exclusiva obrigatoria: fechar a NF no CPS e interromper inclusoes de itens de NF por todos os operadores antes de gravar. Locks NOWAIT nas tres tabelas e checagem do contador, rollback integral, revisao da previa e hash do lote. O bloqueio nao protege reservas do contador anteriores a transacao. Nao liberar uso concorrente sem validar a implementacao do sequencial do CPS. O checkbox e confirmacao operacional, nao deteccao de sessoes.
- Sem gravacao de notas com sinais de envio, cancelamento, duplicata gerada ou estoque movimentado. Os criterios foram derivados da estrutura e do teste de NF-e; validar outros estados do CPS, inclusive notas de fornecedor, antes de uso em producao.
- Instalar no servidor Windows: baixar e rodar INSTALAR_IMPORTACAO_NF.bat em C:\api-dados. O instalador valida colunas, registra router, cria apenas tabela de log e faz backup de api.py. Reiniciar API.
- Testar com NF de teste: permissao 0/1, planilha invalida, NCM vazio, repeticao, importacao, mascara de impostos, totais e bloqueios. Nao transmitir NF de teste.
- A autenticacao existente nao foi alterada. Confirmar login com usuario que tenha somente U_IMP_NF.


- Regularizacao fiscal: espelho da NF e alteracao pontual de MOVIMENTA_ESTOQUE para 0, com auditoria, somente apos mascara gravada e confirmacao operacional. Nao modifica ESTOQUE_MOVIMENTADO, financeiro, CFOP ou impostos. Valide o comportamento do CPS na finalizacao em ambiente de teste. O espelho nao libera nem transmite a NF.
- Exportacao antiga do inventario desativada. A previa de divergencias usa contagens aplicadas, mas nao pode gerar arquivos ate confirmar a fonte persistida dos ajustes reais (saldo imediatamente anterior, quantidade efetiva e identificador da movimentacao).

V5: mantem ajustes conciliados visiveis mesmo sem custo fiscal. Sugere valor fiscal do inventario, depois valor fiscal do Cardex e custo do Cardex, nesta ordem; se nenhum positivo, exige valor informado e nova previa. O operador confere a origem; os dados do lote registram valor original e utilizado. Totais parciais enquanto houver pendencias; nenhuma emissao automatica.

V8: a acao de desabilitar estoque em NF vinculada ao lote altera exclusivamente TNOTA_FISCAL_ITEM.TP_MOVIMENTO_DEPOSITO para zero. A verificacao considera esse campo e ESTOQUE_MOVIMENTADO=0; MOVIMENTA_ESTOQUE fica apenas informativo. Permissoes fiscais existentes passam a controlar tambem o link de regularizacao no inventario. Testar a finalizacao CPS antes de transmitir. Nao reverte flags alterados em versoes anteriores.
