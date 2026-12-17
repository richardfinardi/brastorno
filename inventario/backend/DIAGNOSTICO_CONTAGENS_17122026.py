# Diagnostico somente leitura - Brastorno inventario
import json
import sqlite3
from pathlib import Path
from decimal import Decimal

IDS = (
    'BBA52276A1D947E9977FF17D4633DD08',
    '97472098ADB74BA2B8D73B8B7CE6104E',
    '0E3AD097E23345268CB437F62E694AD1',
)
BASE = Path(__file__).resolve().parent
DB = BASE / 'inventario_web_brastorno.sqlite3'

def d(v):
    return Decimal(str(v))

def lotes(v):
    if v is None:
        return None
    if not isinstance(v,list):
        return 'FORMATO DIFERENTE'
    return [{'nome':x.get('nome'),'qtde':str(x.get('qtde'))} for x in v]

def main():
    if not DB.is_file():
        raise RuntimeError('Banco SQLite do inventario nao encontrado.')
    from dotenv import load_dotenv
    load_dotenv(BASE / '.env')
    from inventario_brastorno import _read_products
    con = sqlite3.connect(DB.as_uri()+'?mode=ro', uri=True)
    con.row_factory = sqlite3.Row
    try:
        rows = con.execute('SELECT id,cod_empresa,cod_deposito,cod_produto,status,payload FROM contagens WHERE id IN (?,?,?)', IDS).fetchall()
    finally:
        con.close()
    mapa = {r['id']:r for r in rows}
    for rid in IDS:
        print('\n'+'='*65+'\nID: '+rid)
        row=mapa.get(rid)
        if row is None:
            print('Contagem nao encontrada.')
            continue
        item=json.loads(row['payload'])['itens'][0]
        empresa,deposito,cod = (int(row[k]) for k in ('cod_empresa','cod_deposito','cod_produto'))
        print('Empresa: %s | Deposito: %s | Produto: %s | Status: %s' % (empresa,deposito,cod,row['status']))
        print('Saldo no envio: '+str(item.get('estoque_esperado')))
        print('Contado: '+str(item.get('qtde_inventariada')))
        print('Reservado no envio: '+str(item.get('qtde_reservada_no_envio')))
        try:
            _, produtos=_read_products(empresa,deposito,1,0,cod_produtos=[cod])
            if not produtos:
                print('Produto nao encontrado no CPS.')
                continue
            p=produtos[0]
            print('Codigo interno: '+str(p.get('codigo_interno')))
            print('Saldo atual: '+str(p.get('qtde_total')))
            print('Reservado atual: '+str(p.get('qtde_reservada')))
            print('Solicitada reservada atual: '+str(p.get('qtde_solicitada_reservada')))
            print('Tipo controle: '+str(p.get('tipo_controle')))
            print('Mudanca de saldo: '+str(d(p['qtde_total'])-d(item['estoque_esperado'])))
            print('Diferenca na contagem: '+str(d(item['qtde_inventariada'])-d(item['estoque_esperado'])))
            print('Diferenca contra saldo atual: '+str(d(item['qtde_inventariada'])-d(p['qtde_total'])))
            print('Versao coincide: '+str(bool(item.get('versao')) and item['versao']==p.get('versao')))
            print('Lotes contados: '+json.dumps(lotes(item.get('lotes')),ensure_ascii=True))
            print('Lotes atuais: '+json.dumps(lotes(p.get('lotes')),ensure_ascii=True))
        except Exception as exc:
            print('Falha na leitura CPS: '+type(exc).__name__)
    print('\nDIAGNOSTICO CONCLUIDO. Nenhum ajuste executado.')

if __name__=='__main__':
    try:
        main()
    except Exception as exc:
        print('ERRO: '+type(exc).__name__+'. Confira os arquivos e o ambiente Python da API.')
        raise SystemExit(1)
