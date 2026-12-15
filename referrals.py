"""Get it made: which online manufacturers fit a part, and the files to send them. The one source for the console panel
and the MCP tool `manufacturing_options`.

Every vendor link goes through the Ratchet site (GO_BASE/<vendor id>?process=<slug>), never straight to the vendor. The
site's go/<id>.html page holds the real destination and any referral code, so a referral deal or a vendor can change
without anyone updating their copy of the app. The only data in the link is the vendor and the process slug. Stdlib only.
Usage: python referrals.py <part_dir>   (prints the options as JSON)"""
import json, os, sys
from pathlib import Path

GO_BASE = os.environ.get("RATCHET_GO_BASE", "https://ratchetdesign.com/go").rstrip("/")
DISCLOSURE = ("Ratchet may earn a referral fee if you order through these links. "
              "Your order, price and contract are with the manufacturer.")

# name, what the user can order there (shown in the panel), and the dfm.py processes it fits
VENDORS = {
    "oshcut": {"name": "OSH Cut", "does": "laser cutting, bending and tapping of sheet metal",
               "processes": ("profile_2d", "sheet_metal")},
    "sendcutsend": {"name": "SendCutSend", "does": "laser and waterjet cutting, bending and finishing",
                    "processes": ("profile_2d", "sheet_metal")},
    "ponoko": {"name": "Ponoko", "does": "laser cutting, bending and 3D printing",
               "processes": ("profile_2d", "sheet_metal")},
    "xometry": {"name": "Xometry", "does": "CNC machining, turning, sheet metal and 3D printing",
                "processes": ("cnc_3axis", "turning", "mill_turn", "sheet_metal", "profile_2d",
                              "am_fdm", "am_sla", "am_sls", "am_metal")},
    "emachineshop": {"name": "eMachineShop", "does": "CNC milling and turning, sheet metal and 3D printing",
                     "processes": ("cnc_3axis", "turning", "mill_turn", "sheet_metal")},
    "craftcloud": {"name": "Craftcloud", "does": "3D printing from many print shops, compared on price",
                   "processes": ("am_fdm", "am_sla", "am_sls", "am_metal")},
    "jlc3dp": {"name": "JLC3DP", "does": "low-cost 3D printing",
               "processes": ("am_fdm", "am_sla", "am_sls", "am_metal")},
    "pcbway": {"name": "PCBWay", "does": "CNC machining and 3D printing",
               "processes": ("cnc_3axis", "am_fdm", "am_sla", "am_sls", "am_metal")},
}
ORDER = ("oshcut", "sendcutsend", "xometry", "craftcloud", "emachineshop", "jlc3dp", "pcbway", "ponoko")  # panel order
FILES = {  # file formats to send for each process, best first
    "profile_2d": ("dxf", "step"), "sheet_metal": ("step", "dxf"),
    "cnc_3axis": ("step",), "turning": ("step",), "mill_turn": ("step",),
    "am_fdm": ("3mf", "stl", "step"), "am_sla": ("stl", "3mf", "step"),
    "am_sls": ("stl", "3mf", "step"), "am_metal": ("stl", "step"),
}
DEFAULT_PROCESS = "cnc_3axis"  # dfm.py's default when a brief names no process
PROCESS_SLUG = {  # the short process name in the vendor link's ?process= (lowercase letters and digits only)
    "profile_2d": "2d", "sheet_metal": "sheet", "cnc_3axis": "cnc", "turning": "turn", "mill_turn": "millturn",
    "am_fdm": "fdm", "am_sla": "sla", "am_sls": "sls", "am_metal": "metal",
}


def link(vendor, process):
    """The tracked link for one vendor and the process it is listed for (the Ratchet site's redirect page)."""
    if vendor not in VENDORS:
        raise KeyError(f"unknown vendor {vendor!r}")
    if process not in PROCESS_SLUG:
        raise KeyError(f"unknown process {process!r}")
    return f"{GO_BASE}/{vendor}?process={PROCESS_SLUG[process]}"


def process_of(pd):
    """The part's manufacturing process: dfm.json when a DFM check ran, else dfm.py's classification of brief.json."""
    pd = Path(pd)
    try:
        p = json.loads((pd / "dfm.json").read_text(encoding="utf-8")).get("process")
        if p in FILES:
            return p
    except (OSError, ValueError, AttributeError):
        pass
    try:
        import dfm  # lazy: dfm.py pulls in the geometry stack, which the plain list does not need
        brief = json.loads((pd / "brief.json").read_text(encoding="utf-8"))
        p = dfm.process(brief if isinstance(brief, dict) else {})
        return p if p in FILES else DEFAULT_PROCESS
    except Exception:
        return DEFAULT_PROCESS


def files_for(pd, process):
    """Files in the part folder worth uploading, in the process's preferred formats (paths relative to the part folder)."""
    pd, out = Path(pd), []
    for ext in FILES[process]:
        hits = sorted(p for p in (pd / "export").glob(f"*.{ext}") if p.is_file()) if (pd / "export").is_dir() else []
        if not hits and ext == "step":  # no export yet: the solved geometry, else the uploaded STEP
            hits = [p for p in (pd / "cad" / "part.step", pd / "inputs" / "part.step") if p.is_file()][:1]
        out += [p.relative_to(pd).as_posix() for p in hits]
    return out


def options(pd):
    """Everything the panel and the MCP tool show: process, files to send, vendors that fit, and the disclosure."""
    process = process_of(pd)
    vendors = [{"id": v, "name": VENDORS[v]["name"], "does": VENDORS[v]["does"], "url": link(v, process)}
               for v in ORDER if process in VENDORS[v]["processes"]]
    return {"process": process, "formats": list(FILES[process]), "files": files_for(pd, process),
            "vendors": vendors, "disclosure": DISCLOSURE}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    print(json.dumps(options(sys.argv[1]), indent=1))
