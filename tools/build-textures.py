#!/usr/bin/env python3
"""Pack the photo-scanned surfaces into assets/ (needs numpy + Pillow).

    python3 tools/build-textures.py <npm packages dir> assets

Reads three npm packages unpacked side by side: aframe-enviropacks (Poly Haven
and ambientCG scans, CC0), @dgreenheck/ez-tree (pine branch photo, MIT) and
ara3d-data (MakeHuman skin, CC0). See assets/CREDITS.md.

Normal maps lose their blue channel - it is rebuilt in the shader - which leaves
room to carry height in the same texture, so one fetch gives the parallax
shader both. Those are stored lossless: lossy chroma turns a normal map to mush.
"""
import sys, os
import numpy as np
from PIL import Image, ImageFilter
S, O = sys.argv[1], sys.argv[2]; E = f'{S}/aframe-enviropacks/package/asset/'; os.makedirs(O, exist_ok=True)
im = lambda f, n, m='RGB': Image.open(f).convert(m).resize((n, n), Image.LANCZOS)
g = lambda f, n: np.asarray(im(f, n, 'L')).astype(float) / 255
norm = lambda a: (a - np.percentile(a, .5)) / (np.percentile(a, 99.5) - np.percentile(a, .5))
def save(a, f, q=None):
    a = a if isinstance(a, Image.Image) else Image.fromarray(np.round(np.clip(a, 0, 1) * 255).astype('u1'))
    a.save(f'{O}/{f}', 'WEBP', **({'quality': q, 'method': 6} if q else {'lossless': True, 'method': 6})); print(f, a.size, os.path.getsize(f'{O}/{f}') // 1024, 'KB')
def nh(h, depth, size):
    """tangent-space normal.xy + height from a tiling height field; depth and size in metres"""
    n = h.shape[0]; px = size / n
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * depth / (2 * px); dy = (np.roll(h, 1, 0) - np.roll(h, -1, 0)) * depth / (2 * px)
    l = np.sqrt(dx * dx + dy * dy + 1); return np.dstack([-dx / l * .5 + .5, -dy / l * .5 + .5, h])
n = 512
# Snow: the scanned lumps of a trodden slope, split by the cracks of a scanned
# dried crust - a wind slab breaks the same way a drying one does.
lump = norm(g(E + 'Snow003_2K-JPG/Snow003_2K_Displacement.jpg', n))
ao = im(E + 'sandstone_cracks_2k_jpg/sandstone_cracks_AO_2k.jpg', n, 'L')
fine = np.asarray(ao.filter(ImageFilter.GaussianBlur(1.1))).astype(float); wide = np.asarray(ao.filter(ImageFilter.GaussianBlur(9))).astype(float)
crack = np.clip((wide - fine - 16) / 46, 0, 1)
h = np.clip(.32 + .62 * lump - .75 * crack, 0, 1)
save(nh(h, .055, 2.6), 'snow-nh.webp')
save(im(E + 'rock_05_2k_jpg/rock_05_diff_2k.jpg', 1024), 'rock.webp', 82)
r = np.asarray(im(E + 'rock_05_2k_jpg/rock_05_nor_2k.jpg', n)).astype(float) / 255
save(np.dstack([r[..., 0], r[..., 1], norm(g(E + 'rock_05_2k_jpg/rock_05_disp_2k.jpg', n))]), 'rock-nh.webp', 90)
save(im(E + 'bark_brown_02_2k_jpg/bark_brown_02_diff_2k.jpg', n), 'bark.webp', 82)
save(im(E + 'bark_brown_02_2k_jpg/bark_brown_02_nor_2k.jpg', n), 'bark-n.webp', 88)
save(im(E + 'Fabric026_2K-JPG/Fabric026_2K_Normal.jpg', n), 'fabric-n.webp', 88)
save(im(f'{S}/ara3d-data/package/assets/web/textures/skin_young_caucasian_male.jpg', 1024), 'skin.webp', 80)
# The branch: bleed the needle colour outward under the cut-out, or mipmapping
# pulls the backdrop in and rims every tree in a halo.
b = Image.open(f'{S}/_dgreenheck_ez-tree/package/src/lib/assets/leaves/pine_color.png').convert('RGBA'); a = np.asarray(b).astype(float) / 255
rgb, al = a[..., :3] * a[..., 3:], a[..., 3]
acc, w = rgb.copy(), al.copy()
for rad in (2, 6, 18, 60, 200):
    q = np.dstack([np.asarray(Image.fromarray((c * 255).astype('u1')).filter(ImageFilter.GaussianBlur(rad))).astype(float) / 255 for c in np.dstack([rgb, al]).transpose(2, 0, 1)])
    m = w < .02; acc[m] = q[m][:, :3]; w[m] = q[m][:, 3]
col = acc / np.maximum(w, 1e-3)[..., None]; out = np.dstack([np.clip(col, 0, 1), al])
save(Image.fromarray((out * 255).astype('u1'), 'RGBA').resize((n, n), Image.LANCZOS), 'pine.webp', 86)
