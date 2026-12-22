"""Makes the DXF sample drawings used by MossPDF's tests (tests/fixtures/cad/).

Everything here is drawn by this script: no real project or client drawing is used.
Needs ezdxf (MIT, https://ezdxf.mozman.at): python3 -m pip install ezdxf==1.4.2
Run from the repo root: python3 -I scripts/cad/make-sample-dxf.py
"""
import math
import sys
from pathlib import Path

import ezdxf
from ezdxf.enums import TextEntityAlignment

DIMS = {"dimlfac": 1, "dimtxt": 150, "dimasz": 120, "dimexo": 60, "dimexe": 120, "dimgap": 40, "dimdec": 0}
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "tests/fixtures/cad")


def plan():
    """A small one-bedroom flat in millimetres: walls, doors as blocks, windows, furniture, text, dimensions, hatches."""
    doc = ezdxf.new("R2018", setup=True)
    doc.header["$INSUNITS"] = 4
    layers = [
        ("A-WALL", 7, 50), ("A-DOOR", 1, 25), ("A-GLAZ", 4, 18), ("A-FURN", 8, 18),
        ("A-ANNO-TEXT", 2, 25), ("A-ANNO-DIMS", 3, 18), ("A-HATCH", 253, 13), ("A-GRID", 9, 13),
    ]
    for name, color, lw in layers:
        doc.layers.add(name, color=color, lineweight=lw)
    doc.layers.get("A-GRID").dxf.plot = 0
    doc.layers.add("A-OLD", color=6).freeze()

    door = doc.blocks.new("DOOR-900", base_point=(0, 0))
    door.add_line((0, 0), (900, 0), dxfattribs={"layer": "0", "color": 0})
    door.add_arc((0, 0), 900, 0, 90, dxfattribs={"layer": "0", "color": 0})
    door.add_line((0, 0), (0, 900), dxfattribs={"layer": "0"})

    msp = doc.modelspace()
    outer = [(0, 0), (9000, 0), (9000, 7000), (0, 7000)]
    inner = [(200, 200), (8800, 200), (8800, 6800), (200, 6800)]
    msp.add_lwpolyline(outer, close=True, dxfattribs={"layer": "A-WALL"})
    msp.add_lwpolyline(inner, close=True, dxfattribs={"layer": "A-WALL"})
    msp.add_line((5000, 200), (5000, 6800), dxfattribs={"layer": "A-WALL"})
    msp.add_blockref("DOOR-900", (1000, 0), dxfattribs={"layer": "A-DOOR"})
    msp.add_blockref("DOOR-900", (5000, 3000), dxfattribs={"layer": "A-DOOR", "rotation": 90})
    msp.add_blockref("DOOR-900", (8000, 7000), dxfattribs={"layer": "A-DOOR", "xscale": -1, "rotation": 180})
    for x in (2500, 6500):
        msp.add_line((x, 7000), (x + 1500, 7000), dxfattribs={"layer": "A-GLAZ"})
        msp.add_line((x, 6800), (x + 1500, 6800), dxfattribs={"layer": "A-GLAZ"})
    msp.add_circle((2500, 3500), 600, dxfattribs={"layer": "A-FURN"})
    msp.add_ellipse((7000, 2000), major_axis=(900, 0), ratio=0.5, dxfattribs={"layer": "A-FURN"})
    msp.add_spline([(6000, 4500), (6500, 5200), (7300, 4800), (8200, 5500)], dxfattribs={"layer": "A-FURN"})
    pl = msp.add_lwpolyline([(600, 600, 0, 0, 0), (1800, 600, 0, 0, 0.5), (1800, 1400)], dxfattribs={"layer": "A-FURN"})
    pl.dxf.const_width = 0
    msp.add_text("LIVING", height=250, dxfattribs={"layer": "A-ANNO-TEXT"}).set_placement((2500, 5000), align=TextEntityAlignment.MIDDLE_CENTER)
    msp.add_mtext("BED\\PROOM 1", dxfattribs={"layer": "A-ANNO-TEXT", "char_height": 200, "insert": (7000, 3500), "attachment_point": 5})
    msp.add_text("%%c600 TABLE", height=120, dxfattribs={"layer": "A-ANNO-TEXT", "insert": (2000, 2700)})
    dim = msp.add_linear_dim(base=(0, -600), p1=(0, 0), p2=(9000, 0), override=DIMS, dxfattribs={"layer": "A-ANNO-DIMS"})
    dim.render()
    dim = msp.add_linear_dim(base=(-600, 0), p1=(0, 0), p2=(0, 7000), angle=90, override=DIMS, dxfattribs={"layer": "A-ANNO-DIMS"})
    dim.render()
    h = msp.add_hatch(color=253, dxfattribs={"layer": "A-HATCH"})
    h.paths.add_polyline_path([(5000, 200), (8800, 200), (8800, 1200), (5000, 1200)], is_closed=True)
    h = msp.add_hatch(dxfattribs={"layer": "A-HATCH"})
    h.set_pattern_fill("ANSI31", scale=20)
    h.paths.add_polyline_path(outer + [(0, 0), (200, 200)] + inner[::-1] + [(200, 200)], is_closed=True)
    h = msp.add_hatch(color=5, dxfattribs={"layer": "A-HATCH"})
    ep = h.paths.add_edge_path()
    ep.add_line((3000, 1000), (4000, 1000))
    ep.add_arc((4000, 1500), 500, 270, 90, ccw=True)
    ep.add_line((4000, 2000), (3000, 2000))
    ep.add_arc((3000, 1500), 500, 90, 270, ccw=True)
    for x in range(0, 9001, 3000):
        msp.add_line((x, -1000), (x, 8000), dxfattribs={"layer": "A-GRID"})
    msp.add_line((0, 0), (100, 100), dxfattribs={"layer": "A-OLD"})
    msp.add_point((0, 0), dxfattribs={"layer": "Defpoints"})
    doc.paperspace().add_line((0, 0), (100, 0))
    return doc


def old_r12():
    """An R12 file in the Windows-1252 code page, with a POLYLINE, an arc and an accented name."""
    doc = ezdxf.new("R12")
    doc.header["$INSUNITS"] = 6
    doc.header["$DWGCODEPAGE"] = "ANSI_1252"
    msp = doc.modelspace()
    msp.add_polyline2d([(0, 0), (4, 0), (4, 3), (0, 3)], close=True)
    msp.add_arc((2, 3), 2, 0, 180)
    msp.add_text("Café", height=0.3, dxfattribs={"insert": (1, 1)})
    return doc


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    plan().saveas(OUT / "sample-plan.dxf")
    old_r12().saveas(OUT / "sample-r12.dxf", encoding="cp1252")
    print("wrote", OUT / "sample-plan.dxf", OUT / "sample-r12.dxf")
