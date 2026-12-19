"""Makes the IFC sample model used by MossPDF's tests (tests/fixtures/cad/sample-house.ifc).

Everything here is written by this script: no real project, client model or third-party sample is used.
Standard library only. Run from the repo root: python3 -I scripts/cad/make-sample-ifc.py

The model is a small two-storey house in millimetres (IFC4): outer and inner walls with door and window openings,
doors, windows, columns, floor slabs, a table and two chairs, a stair, and named rooms (IfcSpace) with floor areas.
"""
import hashlib
import sys
from pathlib import Path

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "tests/fixtures/cad") / "sample-house.ifc"
GUID_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$"


class Ifc:
    def __init__(self):
        self.lines = []
        self.n = 0

    def add(self, text):
        self.n += 1
        self.lines.append(f"#{self.n}={text};")
        return f"#{self.n}"

    def guid(self, seed):
        """A stable 22-character IFC GlobalId from a name, so the file is the same on every run."""
        h = int.from_bytes(hashlib.sha256(seed.encode()).digest()[:17], "big")
        out = GUID_CHARS[h % 4]  # the first character only holds 2 bits
        h //= 4
        for _ in range(21):
            out += GUID_CHARS[h % 64]
            h //= 64
        return f"'{out}'"


def f(v):
    return f"{float(v):.1f}"


def build():
    m = Ifc()
    pt = lambda x, y, z: m.add(f"IFCCARTESIANPOINT(({f(x)},{f(y)},{f(z)}))")
    pt2 = lambda x, y: m.add(f"IFCCARTESIANPOINT(({f(x)},{f(y)}))")
    origin = pt(0, 0, 0)
    zdir = m.add("IFCDIRECTION((0.,0.,1.))")
    xdir = m.add("IFCDIRECTION((1.,0.,0.))")
    world = m.add(f"IFCAXIS2PLACEMENT3D({origin},{zdir},{xdir})")
    ctx = m.add(f"IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,{world},$)")
    body = m.add(f"IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,{ctx},$,.MODEL_VIEW.,$)")
    units = [
        m.add("IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)"),
        m.add("IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)"),
        m.add("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)"),
    ]
    ua = m.add(f"IFCUNITASSIGNMENT(({','.join(units)}))")
    project = m.add(f"IFCPROJECT({m.guid('project')},$,'Sample house',$,$,$,$,({ctx}),{ua})")

    def placement(rel, x=0, y=0, z=0):
        axes = m.add(f"IFCAXIS2PLACEMENT3D({pt(x, y, z)},$,$)")
        return m.add(f"IFCLOCALPLACEMENT({rel or '$'},{axes})")

    def box_shape(cx, cy, dx, dy, z0, h, along_y=False):
        """A box: rectangle dx by dy centred on (cx, cy), from z0 up by h, in the element's own frame."""
        d2 = m.add("IFCDIRECTION((0.,1.))") if along_y else "$"
        at2 = m.add(f"IFCAXIS2PLACEMENT2D({pt2(cx, cy)},{d2})")
        prof = m.add(f"IFCRECTANGLEPROFILEDEF(.AREA.,$,{at2},{f(dx)},{f(dy)})")
        at3 = m.add(f"IFCAXIS2PLACEMENT3D({pt(0, 0, z0)},$,$)")
        solid = m.add(f"IFCEXTRUDEDAREASOLID({prof},{at3},{zdir},{f(h)})")
        rep = m.add(f"IFCSHAPEREPRESENTATION({body},'Body','SweptSolid',({solid}))")
        return m.add(f"IFCPRODUCTDEFINITIONSHAPE($,$,({rep}))")

    site_plc = placement(None)
    site = m.add(f"IFCSITE({m.guid('site')},$,'Site',$,$,{site_plc},$,$,.ELEMENT.,$,$,$,$,$)")
    bldg_plc = placement(site_plc)
    bldg = m.add(f"IFCBUILDING({m.guid('building')},$,'House',$,$,{bldg_plc},$,$,.ELEMENT.,$,$,$)")
    m.add(f"IFCRELAGGREGATES({m.guid('agg-project')},$,$,$,{project},({site}))")
    m.add(f"IFCRELAGGREGATES({m.guid('agg-site')},$,$,$,{site},({bldg}))")

    W, D, T, H = 9000.0, 7000.0, 250.0, 3000.0  # outside size, wall thickness, storey height
    storeys = []
    for level, (name, elev) in enumerate([("Ground floor", 0.0), ("First floor", H)]):
        plc = placement(bldg_plc, 0, 0, elev)
        s = m.add(f"IFCBUILDINGSTOREY({m.guid('storey' + name)},$,'{name}',$,$,{plc},$,$,.ELEMENT.,{f(elev)})")
        storeys.append(s)
        items, spaces = [], []
        tag = lambda what: m.guid(f"{name}/{what}/{len(items)}")

        def element(kind, what, x, y, shape, extra=""):
            e = m.add(f"{kind}({tag(what)},$,'{what}',$,$,{placement(plc, x, y, 0)},{shape},${extra})")
            items.append(e)
            return e

        # Floor slab under the storey (top at the storey level).
        element("IFCSLAB", "Floor slab", 0, 0, box_shape(W / 2, D / 2, W, D, -200, 200), ",.FLOOR.")
        # Outer walls: south and north along x, west and east along y, then an inner wall at x = 5000.
        walls = {
            "South wall": (W / 2, T / 2, W, T, False),
            "North wall": (W / 2, D - T / 2, W, T, False),
            "West wall": (T / 2, D / 2, D - 2 * T, T, True),
            "East wall": (W - T / 2, D / 2, D - 2 * T, T, True),
            "Inner wall": (5000, D / 2, D - 2 * T, 150, True),
        }
        wall_ids = {}
        for wname, (cx, cy, length, thick, along_y) in walls.items():
            wall_ids[wname] = element("IFCWALL", wname, 0, 0, box_shape(cx, cy, length, thick, 0, H - 200, along_y), ",.STANDARD.")

        def opening(wall, what, x0, y0, dx, dy, z0, h):
            o = m.add(f"IFCOPENINGELEMENT({tag(what)},$,'{what}',$,$,{placement(plc)},{box_shape(x0 + dx / 2, y0 + dy / 2, dx, dy, z0, h)},$,.OPENING.)")
            m.add(f"IFCRELVOIDSELEMENT({tag('voids' + what)},$,$,$,{wall},{o})")
            return o

        def door(wall, x0, y0, dx, dy, width):
            o = opening(wall, "Door opening", x0, y0, dx, dy, 0, 2100)
            along_x = dx > dy
            panel = box_shape(x0 + dx / 2, y0 + dy / 2, dx if along_x else 50, 50 if along_x else dy, 0, 2100)
            d = element("IFCDOOR", "Door", 0, 0, panel, f",2100.,{f(width)},.DOOR.,.SINGLE_SWING_LEFT.,$")
            m.add(f"IFCRELFILLSELEMENT({tag('fills')},$,$,$,{o},{d})")

        def window(wall, x0, y0, dx, dy):
            o = opening(wall, "Window opening", x0, y0, dx, dy, 900, 1200)
            w = element("IFCWINDOW", "Window", 0, 0, box_shape(x0 + dx / 2, y0 + dy / 2, dx if dx > dy else 60, 60 if dx > dy else dy, 900, 1200), f",1200.,{f(max(dx, dy))},.WINDOW.,.SINGLE_PANEL.,$")
            m.add(f"IFCRELFILLSELEMENT({tag('fills')},$,$,$,{o},{w})")

        if level == 0:
            door(wall_ids["South wall"], 2000, 0, 1000, T, 1000)
        door(wall_ids["Inner wall"], 4925, 3000, 150, 900, 900)
        window(wall_ids["South wall"], 6000, 0, 1800, T)
        window(wall_ids["North wall"], 1500, D - T, 2400, T)
        window(wall_ids["East wall"], W - T, 2500, T, 1500)

        for i, (cx, cy) in enumerate([(T + 200, T + 200), (W - T - 200, D - T - 200)]):
            element("IFCCOLUMN", f"Column {i + 1}", 0, 0, box_shape(cx, cy, 300, 300, 0, H - 200), ",.COLUMN.")
        if level == 0:
            element("IFCFURNITURE", "Table", 0, 0, box_shape(2500, 4500, 1600, 900, 700, 40), ",.TABLE.")
            element("IFCFURNITURE", "Chair", 0, 0, box_shape(2500, 3700, 450, 450, 0, 450), ",.CHAIR.")
            element("IFCFURNITURE", "Chair", 0, 0, box_shape(2500, 5300, 450, 450, 0, 450), ",.CHAIR.")
            # A straight stair rising along y in the east room: one box per step, the top steps above the plan cut.
            for step in range(14):
                element("IFCSTAIRFLIGHT", f"Stair step {step + 1}", 0, 0, box_shape(8000, 1500 + step * 260 + 130, 1000, 260, step * 200, 200), ",14,14,200.,260.,.STRAIGHT.")

        for sid, (long_name, x0, x1) in enumerate([("Living room", T, 5000 - 75), ("Kitchen" if level == 0 else "Bedroom", 5000 + 75, W - T)]):
            y0, y1 = T, D - T
            shape = box_shape((x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0, 0, H - 200)
            sp = m.add(f"IFCSPACE({tag('space')},$,'{level}0{sid + 1}',$,$,{placement(plc)},{shape},'{long_name}',.ELEMENT.,.INTERNAL.,$)")
            spaces.append(sp)
            area = (x1 - x0) * (y1 - y0) / 1e6
            q = m.add(f"IFCQUANTITYAREA('NetFloorArea',$,$,{area:.2f},$)")
            eq = m.add(f"IFCELEMENTQUANTITY({tag('qto')},$,'Qto_SpaceBaseQuantities',$,$,({q}))")
            m.add(f"IFCRELDEFINESBYPROPERTIES({tag('defq')},$,$,$,({sp}),{eq})")

        m.add(f"IFCRELCONTAINEDINSPATIALSTRUCTURE({tag('contains')},$,$,$,({','.join(items)}),{s})")
        m.add(f"IFCRELAGGREGATES({tag('spaces')},$,$,$,{s},({','.join(spaces)}))")
    m.add(f"IFCRELAGGREGATES({m.guid('agg-building')},$,$,$,{bldg},({','.join(storeys)}))")

    head = [
        "ISO-10303-21;",
        "HEADER;",
        "FILE_DESCRIPTION(('ViewDefinition [DesignTransferView]'),'2;1');",
        "FILE_NAME('sample-house.ifc','2026-12-17T00:00:00',('MossPDF tests'),('MossPDF'),'make-sample-ifc.py','make-sample-ifc.py','');",
        "FILE_SCHEMA(('IFC4'));",
        "ENDSEC;",
        "DATA;",
    ]
    return "\n".join(head + m.lines + ["ENDSEC;", "END-ISO-10303-21;", ""])


if __name__ == "__main__":
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(build(), encoding="ascii", newline="\n")
    print(f"wrote {OUT}")
