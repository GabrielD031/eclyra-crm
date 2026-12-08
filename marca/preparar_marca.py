"""Gera os arquivos de marca ECLYRA a partir das artes originais.

Uso: python preparar_marca.py <icone.webp> <logo.webp> <pasta_crm>
Gera: crm.ico, static/icone.png e static/logo.png
"""
import os
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter


def preparar_icone(origem, pasta):
    img = Image.open(origem).convert("RGBA")
    w, h = img.size
    # Recorta no quadrado arredondado da arte (ele ocupa ~7% a ~93% da imagem)
    m = round(w * 0.065)
    img = img.crop((m, m, w - m, h - m))
    lado = img.size[0]
    # Máscara arredondada (com anti-serrilhado) para o fundo fora do quadrado ficar transparente
    ss = 4
    mascara = Image.new("L", (lado * ss, lado * ss), 0)
    ImageDraw.Draw(mascara).rounded_rectangle(
        (0, 0, lado * ss - 1, lado * ss - 1), radius=round(lado * 0.19) * ss, fill=255
    )
    mascara = mascara.resize((lado, lado), Image.LANCZOS)
    img.putalpha(ImageChops.multiply(img.getchannel("A"), mascara))

    grande = img.resize((256, 256), Image.LANCZOS)
    grande.save(os.path.join(pasta, "static", "icone.png"), optimize=True)
    # Nos tamanhos pequenos, um leve reforço de nitidez ajuda a letra a aparecer
    tamanhos = [256, 128, 64, 48, 32, 24, 16]
    imgs = []
    for t in tamanhos:
        r = img.resize((t, t), Image.LANCZOS)
        if t <= 48:
            r = r.filter(ImageFilter.UnsharpMask(radius=1, percent=80, threshold=2))
        imgs.append(r)
    imgs[0].save(os.path.join(pasta, "crm.ico"), format="ICO", sizes=[(t, t) for t in tamanhos], append_images=imgs[1:])


def preparar_logo(origem, pasta):
    # A arte já tem fundo transparente: só recorta as sobras vazias em volta.
    img = Image.open(origem).convert("RGBA")
    alfa = img.getchannel("A").point(lambda v: 255 if v > 20 else 0).filter(ImageFilter.MinFilter(3))
    x0, y0, x1, y1 = alfa.getbbox()
    pad = 16  # margem para o brilho roxo não ficar cortado
    img = img.crop((max(0, x0 - pad), max(0, y0 - pad), min(img.width, x1 + pad), min(img.height, y1 + pad)))
    largura = 640
    if img.width > largura:
        img = img.resize((largura, round(img.height * largura / img.width)), Image.LANCZOS)
    img.save(os.path.join(pasta, "static", "logo.png"), optimize=True)
    return img.size


if __name__ == "__main__":
    icone, logo, pasta = sys.argv[1:4]
    preparar_icone(icone, pasta)
    print("logo:", preparar_logo(logo, pasta))
