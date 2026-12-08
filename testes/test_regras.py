"""Testes das regras de pendência. Rodar na raiz do projeto:
    python -m unittest discover -s testes
Usa um banco temporário: nunca toca nos dados reais.
"""
import os
import sys
import tempfile
import unittest
from datetime import date, timedelta

os.environ["CRM_DATA_DIR"] = tempfile.mkdtemp(prefix="crm-teste-")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "crm"))
import server  # noqa: E402

HOJE = date(2026, 1, 15)


def dia(n):
    return (HOJE + timedelta(days=n)).isoformat()


def cliente(**campos):
    base = dict(status="Aguardando", status_desde=dia(0), tentativas=0,
                ultima_tentativa=None, reuniao_em=None, adiado_ate=None)
    base.update(campos)
    return base


class RegrasDePendencia(unittest.TestCase):
    def conferir(self, c, tipo, dias_atraso):
        p = server.calcular_pendencia(c, HOJE)
        self.assertEqual((p["tipo"], p["dias_atraso"]), (tipo, dias_atraso))

    def test_aguardando_vence_em_1_dia(self):
        self.conferir(cliente(), "apresentacao", -1)
        self.conferir(cliente(status_desde=dia(-1)), "apresentacao", 0)

    def test_apresentacao_nova_tentativa_em_3_dias(self):
        c = cliente(status="Apresentação enviada", status_desde=dia(-3), tentativas=1, ultima_tentativa=dia(-3))
        self.conferir(c, "tentativa", 0)

    def test_apresentacao_encerramento_4_dias_apos_segunda_tentativa(self):
        c = cliente(status="Apresentação enviada", status_desde=dia(-7), tentativas=2, ultima_tentativa=dia(-4))
        self.conferir(c, "encerramento", 0)

    def test_status_de_1_dia(self):
        for status, tipo in [("Agendar reunião", "agendar"), ("Aguardando proposta", "proposta"),
                             ("Proposta enviada", "retorno"), ("Revisão de proposta", "revisao")]:
            with self.subTest(status=status):
                self.conferir(cliente(status=status, status_desde=dia(-1)), tipo, 0)

    def test_reuniao_avisa_1_dia_antes(self):
        self.conferir(cliente(status="Reunião agendada", reuniao_em=dia(1) + " 10:00"), "reuniao", 0)
        self.conferir(cliente(status="Reunião agendada", reuniao_em=dia(2) + " 10:00"), "reuniao", -1)

    def test_proposta_negada_vai_para_encerramento_na_hora(self):
        self.conferir(cliente(status="Proposta negada"), "encerramento", 0)

    def test_adiamento(self):
        c = cliente(status="Proposta enviada", status_desde=dia(-1), adiado_ate=dia(3))
        self.conferir(c, "retorno", -3)

    def test_status_finais_sem_pendencia(self):
        for status in ("Proposta aceita", "Contato encerrado"):
            self.assertIsNone(server.calcular_pendencia(cliente(status=status), HOJE))


class TelefoneWhatsApp(unittest.TestCase):
    def test_formato_internacional(self):
        self.assertEqual(server.telefone_whatsapp("(00) 90000-0000"), None)  # zeros à esquerda não valem
        self.assertEqual(server.telefone_whatsapp("(11) 90000-0000"), "5511900000000")
        self.assertIsNone(server.telefone_whatsapp("1234"))


if __name__ == "__main__":
    unittest.main()
