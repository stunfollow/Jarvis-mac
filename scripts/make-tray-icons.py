#!/usr/bin/env python3
"""生成菜单栏状态图标(音柱 4B)。

输出 electron/tray/<state>.png (18px) 和 <state>@2x.png (36px)。
Electron 的 nativeImage.createFromPath 会自动挑选 @2x 版本。

颜色与悬浮球的 STATE_COLORS 保持一致(web/app.js)。
改图标形状只改这里,重跑:python3 scripts/make-tray-icons.py
"""
import os
from PIL import Image, ImageDraw

S = 12                              # 超采样倍数,下采样后边缘平滑
STATES = {                          # 状态 → 颜色(与球一致)
    "standby":   (0, 240, 255),
    "listening": (0, 255, 136),
    "thinking":  (255, 136, 0),
    "speaking":  (167, 139, 250),
}
HEIGHTS = [9, 16, 12, 21]           # 4 根柱的高度(32 单位坐标)
BAR_W, GAP, TOP_TINT = 3.0, 2.1, 0.42
OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "electron", "tray")


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def render(color, px):
    u = px / 32.0                   # 32 单位坐标 → 实际像素
    W = px * S
    im = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    total = len(HEIGHTS) * BAR_W + (len(HEIGHTS) - 1) * GAP
    x0 = (32 - total) / 2

    for i, h in enumerate(HEIGHTS):
        x = (x0 + i * (BAR_W + GAP)) * u * S
        w = BAR_W * u * S
        y0 = (16 - h / 2) * u * S
        y1 = (16 + h / 2) * u * S
        mask = Image.new("L", (W, W), 0)
        ImageDraw.Draw(mask).rounded_rectangle([x, y0, x + w, y1], radius=w / 2, fill=255)

        grad = Image.new("RGB", (1, W))
        for yy in range(W):
            t = max(0.0, min(1.0, (yy - y0) / max(1, y1 - y0)))
            grad.putpixel((0, yy), lerp(lerp(color, (255, 255, 255), TOP_TINT), color, t))
        bar = grad.resize((W, W)).convert("RGBA")
        bar.putalpha(mask)
        im.alpha_composite(bar)

    return im.resize((px, px), Image.LANCZOS)


def main():
    out = os.path.abspath(OUT_DIR)
    os.makedirs(out, exist_ok=True)
    for state, color in STATES.items():
        render(color, 18).save(os.path.join(out, f"{state}.png"))
        render(color, 36).save(os.path.join(out, f"{state}@2x.png"))
    print("✓ 已生成:", ", ".join(sorted(os.listdir(out))))


if __name__ == "__main__":
    main()
