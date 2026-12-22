#!/usr/bin/env python3
"""
High-fidelity image compositor for export-native-pptx.mjs.
Pre-blends opacity, CSS cover/focal crop, color filters, and exact linear-gradient
feather masks onto the slide canvas color so PowerPoint (Mac/Win), WPS, Keynote,
QuickLook, and LibreOffice render 100% pixel-identical soft backdrops with zero
alphaModFix or gradFill alpha=0 engine discrepancies.
"""
import sys, json, io, math
from PIL import Image, ImageOps, ImageEnhance

def hex_to_rgb(h):
    s = str(h or "000000").lstrip("#").strip()
    if len(s) != 6:
        return (0, 0, 0)
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))

def render_composited(spec):
    src_path = spec["srcPath"]
    out_w = int(spec.get("outW", 1920))
    out_h = int(spec.get("outH", 1080))
    bg_rgb = hex_to_rgb(spec.get("bgHex", "E7E2DB"))
    mask_rgb = hex_to_rgb(spec.get("maskHex", spec.get("bgHex", "E7E2DB")))
    fit = spec.get("fit", "cover")
    focal = spec.get("focal") or {}
    fx = float(focal.get("x", 50))
    fy = float(focal.get("y", 50))
    zoom = max(0.3, min(4.0, float(focal.get("zoom", 1.0))))
    opacity = max(0.0, min(100.0, float(focal.get("opacity", 100.0)))) / 100.0
    sat = max(0.0, min(200.0, float(focal.get("saturate", 100.0)))) / 100.0
    br = max(30.0, min(180.0, float(focal.get("brightness", 100.0)))) / 100.0
    ct = max(40.0, min(180.0, float(focal.get("contrast", 100.0)))) / 100.0
    masks = spec.get("masks") or []  # list of {x,y,w,h,angDeg,stops:[{pos,alpha}]} in % of box

    with Image.open(src_path) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        iw, ih = im.size
        box_ratio = out_w / float(max(1, out_h))
        img_ratio = iw / float(max(1, ih))

        if fit == "contain":
            if img_ratio > box_ratio:
                nw, nh = out_w, max(1, int(round(out_w / img_ratio)))
            else:
                nh, nw = out_h, max(1, int(round(out_h * img_ratio)))
            resized = im.resize((nw, nh), Image.LANCZOS)
            layer = Image.new("RGB", (out_w, out_h), bg_rgb)
            layer.paste(resized, ((out_w - nw) // 2, (out_h - nh) // 2))
        else:
            # CSS object-fit: cover + focal(x,y,zoom)
            if img_ratio > box_ratio:
                base_vis_w = box_ratio / img_ratio
                base_vis_h = 1.0
            else:
                base_vis_w = 1.0
                base_vis_h = img_ratio / box_ratio
            vis_w = base_vis_w / zoom
            vis_h = base_vis_h / zoom
            dx = (fx - 50.0) / 100.0
            dy = (fy - 50.0) / 100.0
            cx = 0.5 - dx * vis_w
            cy = 0.5 - dy * vis_h
            x0 = int(round((cx - vis_w / 2.0) * iw))
            y0 = int(round((cy - vis_h / 2.0) * ih))
            x1 = int(round((cx + vis_w / 2.0) * iw))
            y1 = int(round((cy + vis_h / 2.0) * ih))
            # Clamp cleanly to image bounds
            x0c, y0c = max(0, x0), max(0, y0)
            x1c, y1c = min(iw, max(x0c + 1, x1)), min(ih, max(y0c + 1, y1))
            cropped = im.crop((x0c, y0c, x1c, y1c))
            layer = cropped.resize((out_w, out_h), Image.LANCZOS)

    if abs(br - 1.0) > 0.01:
        layer = ImageEnhance.Brightness(layer).enhance(br)
    if abs(ct - 1.0) > 0.01:
        layer = ImageEnhance.Contrast(layer).enhance(ct)
    if abs(sat - 1.0) > 0.01:
        layer = ImageEnhance.Color(layer).enhance(sat)

    # Blend opacity onto bg_rgb (exact match to CSS opacity over --bg-canvas / --bg-surface)
    if opacity < 0.999:
        base = Image.new("RGB", (out_w, out_h), bg_rgb)
        layer = Image.blend(base, layer, opacity)

    # Apply CSS linear-gradient feather masks smoothly at 1px precision
    if masks:
        layer_rgba = layer.convert("RGBA")
        for mk in masks:
            mx = int(round(mk.get("x", 0) / 100.0 * out_w))
            my = int(round(mk.get("y", 0) / 100.0 * out_h))
            mw = max(1, int(round(mk.get("w", 100) / 100.0 * out_w)))
            mh = max(1, int(round(mk.get("h", 100) / 100.0 * out_h)))
            ang = int(round(mk.get("angDeg", 90))) % 360
            stops = sorted(mk.get("stops", []), key=lambda s: s["pos"])
            if not stops:
                continue

            def eval_alpha(t_pct):
                if t_pct <= stops[0]["pos"]:
                    return stops[0]["alpha"] / 100.0
                if t_pct >= stops[-1]["pos"]:
                    return stops[-1]["alpha"] / 100.0
                for i in range(len(stops) - 1):
                    s0, s1 = stops[i], stops[i + 1]
                    if s0["pos"] <= t_pct <= s1["pos"]:
                        span = max(1e-6, s1["pos"] - s0["pos"])
                        u = (t_pct - s0["pos"]) / span
                        return (s0["alpha"] + (s1["alpha"] - s0["alpha"]) * u) / 100.0
                return 0.0

            # Build 1D gradient strip and stretch cleanly
            if ang in (90, 270):
                strip = Image.new("L", (1, mh))
                px = strip.load()
                for y in range(mh):
                    t = (y / float(max(1, mh - 1))) * 100.0
                    if ang == 270:
                        t = 100.0 - t
                    px[0, y] = int(round(max(0.0, min(1.0, eval_alpha(t))) * 255))
                alpha_mask = strip.resize((mw, mh), Image.BILINEAR)
            else:
                strip = Image.new("L", (mw, 1))
                px = strip.load()
                for x in range(mw):
                    t = (x / float(max(1, mw - 1))) * 100.0
                    if ang == 180:
                        t = 100.0 - t
                    px[x, 0] = int(round(max(0.0, min(1.0, eval_alpha(t))) * 255))
                alpha_mask = strip.resize((mw, mh), Image.BILINEAR)

            overlay = Image.new("RGBA", (mw, mh), (mask_rgb[0], mask_rgb[1], mask_rgb[2], 255))
            overlay.putalpha(alpha_mask)
            layer_rgba.alpha_composite(overlay, dest=(mx, my))
        layer = layer_rgba.convert("RGB")

    out = io.BytesIO()
    layer.save(out, "JPEG", quality=90, optimize=True)
    return out.getvalue()

if __name__ == "__main__":
    spec = json.loads(sys.stdin.read())
    sys.stdout.buffer.write(render_composited(spec))
