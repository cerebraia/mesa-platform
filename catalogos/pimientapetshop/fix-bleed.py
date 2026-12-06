#!/usr/bin/env python3
"""
fix-bleed.py — Elimina bleeds de producto adyacente en imágenes 1080x1080.

La técnica: detecta el bounding box del contenido no-blanco, busca la columna
más a la izquierda de la franja de contenido PRINCIPAL (separada del bleed por
una brecha de blanco), recorta y recentra en lienzo blanco 1080x1080.

No inventa detalles: sólo elimina contaminación de borde.
"""
from PIL import Image, ImageChops
import os, sys

WHITE_THRESHOLD = 245   # pixel >= este valor en todos los canales → "blanco"
MIN_GAP_WIDTH   = 8     # columnas blancas consecutivas para separar bleed del producto
CANVAS          = 1080
MARGIN          = 80    # margen mínimo al recentrar

BASE = os.path.dirname(os.path.abspath(__file__))

TARGETS = [
    "productos/01-pechera-roxi/menta.jpg",
    "productos/01-pechera-roxi/beige.jpg",
    "productos/01-pechera-roxi/azul.jpg",
    "productos/01-pechera-roxi/negro.jpg",
    "productos/02-combo-roxi/beige.jpg",
    "productos/02-combo-roxi/negro.jpg",
]

def is_white_col(img_data, x, w, h):
    for y in range(h):
        px = img_data[x, y]
        if px[0] < WHITE_THRESHOLD or px[1] < WHITE_THRESHOLD or px[2] < WHITE_THRESHOLD:
            return False
    return True

def find_product_start(img):
    """Returns the x offset where the main product begins (after the bleed gap)."""
    px = img.load()
    w, h = img.size
    gap = 0
    for x in range(w):
        if is_white_col(px, x, w, h):
            gap += 1
            if gap >= MIN_GAP_WIDTH:
                # We found a white gap; product starts after bleed
                # Return x - gap + 1 (start of gap, not product)
                # But we want the x AFTER the gap ends
                # Keep scanning to find non-white after this gap
                for x2 in range(x + 1, w):
                    if not is_white_col(px, x2, w, h):
                        return x2
                return 0  # fully white after gap? shouldn't happen
        else:
            gap = 0
    return 0

def bounding_box(img):
    """Tight bounding box of non-white content."""
    rgb = img.convert("RGB")
    px = rgb.load()
    w, h = rgb.size
    min_x, min_y, max_x, max_y = w, h, 0, 0
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            if r < WHITE_THRESHOLD or g < WHITE_THRESHOLD or b < WHITE_THRESHOLD:
                if x < min_x: min_x = x
                if x > max_x: max_x = x
                if y < min_y: min_y = y
                if y > max_y: max_y = y
    return min_x, min_y, max_x, max_y

def fix(path):
    full = os.path.join(BASE, path)
    img = Image.open(full).convert("RGB")
    w, h = img.size
    assert w == CANVAS and h == CANVAS, f"Unexpected size {w}x{h}"

    start_x = find_product_start(img)
    if start_x == 0:
        print(f"  [SKIP] {path} — no bleed gap found, leaving as-is")
        return

    # Crop from start_x onward
    cropped = img.crop((start_x, 0, w, h))

    # Find tight bounding box of product
    bx0, by0, bx1, by1 = bounding_box(cropped)
    if bx1 <= bx0 or by1 <= by0:
        print(f"  [SKIP] {path} — empty crop")
        return

    product = cropped.crop((bx0, by0, bx1 + 1, by1 + 1))
    pw, ph = product.size

    # Scale down if needed to respect margins
    max_dim = CANVAS - 2 * MARGIN
    scale = min(max_dim / pw, max_dim / ph, 1.0)
    if scale < 1.0:
        product = product.resize((int(pw * scale), int(ph * scale)), Image.LANCZOS)
        pw, ph = product.size

    # Center on white canvas
    canvas = Image.new("RGB", (CANVAS, CANVAS), (255, 255, 255))
    ox = (CANVAS - pw) // 2
    oy = (CANVAS - ph) // 2
    canvas.paste(product, (ox, oy))

    canvas.save(full, "JPEG", quality=92)
    print(f"  [FIX]  {path} — bleed removed, product centered (start_x={start_x}, scale={scale:.2f})")

print("── Corrigiendo bleeds ──")
for t in TARGETS:
    fix(t)
print("Listo.\n")
