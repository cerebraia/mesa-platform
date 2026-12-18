#!/usr/bin/env python3
"""
Normaliza las imágenes de Aliños Carmela:
- Detecta el empaque real usando threshold de gris
- Añade margen de seguridad (60 px) para capturas transparentes
- Escala el lado más largo al 85 % de 1080 px (= 918 px)
- Compone sobre lienzo cuadrado 1080 x 1080 px con fondo blanco
- Preserva píxeles originales; NO regenera con IA
"""

import os, shutil
from pathlib import Path
from PIL import Image

SRC_DIR  = Path('/Users/fernandao2307/Documents/Proyectos/mesa-platform/catalogos/Alinos_Carmela_Completo/imagenes/productos')
BAK_DIR  = Path('/Users/fernandao2307/Documents/Proyectos/mesa-platform/catalogos/Alinos_Carmela_Completo/imagenes/productos_pre_norm')
TMP_DIR  = Path('/tmp/carmela_normalized')
CANVAS   = 1080
TARGET   = int(0.85 * CANVAS)   # 918 px
THRESH   = 240                   # pixeles con gris > THRESH son fondo
MARGIN   = 60                    # margen de seguridad en px

BAK_DIR.mkdir(parents=True, exist_ok=True)
TMP_DIR.mkdir(parents=True, exist_ok=True)

files = sorted(SRC_DIR.glob('CAR-*.webp'))

results = []

for src in files:
    img = Image.open(src).convert('RGB')
    gray = img.convert('L')
    W, H = img.size

    # Mascara binaria: contenido (< THRESH) -> 255, fondo -> 0
    mask_l = gray.point(lambda x: 255 if x <= THRESH else 0, 'L')
    bbox = mask_l.getbbox()

    if bbox is None:
        bbox = (0, 0, W, H)
        note = 'sin contenido detectado - lienzo completo'
    else:
        note = ''

    x0, y0, x1, y1 = bbox

    # Cobertura antes
    cov_before = max(x1 - x0, y1 - y0) / CANVAS * 100

    # Expandir con margen de seguridad
    x0e = max(0, x0 - MARGIN)
    y0e = max(0, y0 - MARGIN)
    x1e = min(W, x1 + MARGIN)
    y1e = min(H, y1 + MARGIN)

    crop = img.crop((x0e, y0e, x1e, y1e))
    cw, ch = crop.size

    # Escalar: lado mas largo -> TARGET
    scale = TARGET / max(cw, ch)
    new_w = round(cw * scale)
    new_h = round(ch * scale)

    resized = crop.resize((new_w, new_h), Image.LANCZOS)

    # Componer sobre lienzo blanco 1080 x 1080
    canvas = Image.new('RGB', (CANVAS, CANVAS), (255, 255, 255))
    px = (CANVAS - new_w) // 2
    py = (CANVAS - new_h) // 2
    canvas.paste(resized, (px, py))

    cov_after = max(new_w, new_h) / CANVAS * 100

    # Backup del original si no existe
    bak = BAK_DIR / src.name
    if not bak.exists():
        shutil.copy2(src, bak)

    # Guardar normalizado en src y en /tmp/
    canvas.save(str(src), 'WEBP', quality=93, method=6)
    canvas.save(str(TMP_DIR / src.name), 'WEBP', quality=93, method=6)

    results.append((src.name, cov_before, cov_after, scale, note))
    print(f"{src.name}  {cov_before:4.0f}% -> {cov_after:4.0f}%  x{scale:.2f}  {note}")

print(f"\nDone. {len(results)} imagenes normalizadas.")
print(f"Backup en:       {BAK_DIR}")
print(f"Tmp para upload: {TMP_DIR}")
