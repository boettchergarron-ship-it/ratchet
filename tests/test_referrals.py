"""Checks referrals.py: every vendor link is <GO_BASE>/<vendor>?process=<slug> and carries no other data. Usage: python tests/test_referrals.py"""
import json, os, re, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # the app folder (referrals.py)
import referrals as R

SLUG = re.compile(r"^[a-z0-9]+$")
assert set(R.PROCESS_SLUG) == set(R.FILES), "every process the panel can show needs a short slug"
assert all(SLUG.match(s) for s in R.PROCESS_SLUG.values()) and len(set(R.PROCESS_SLUG.values())) == len(R.PROCESS_SLUG)

# hand-worked: the link for oshcut on profile_2d is GO_BASE/oshcut?process=2d
assert R.link("oshcut", "profile_2d") == R.GO_BASE + "/oshcut?process=2d", R.link("oshcut", "profile_2d")
assert R.link("pcbway", "am_sls") == R.GO_BASE + "/pcbway?process=sls"
for bad in (("nope", "cnc_3axis"), ("oshcut", "nope")):
    try:
        R.link(*bad)
    except KeyError:
        pass
    else:
        raise AssertionError(f"link{bad} should raise KeyError")

# options(): each vendor link for the part's process, the same form, nothing else in the query
for proc in R.FILES:
    with tempfile.TemporaryDirectory() as d:
        with open(os.path.join(d, "dfm.json"), "w", encoding="utf-8") as f:
            json.dump({"process": proc}, f)
        o = R.options(d)
    assert o["process"] == proc and o["vendors"], (proc, o)
    for v in o["vendors"]:
        assert proc in R.VENDORS[v["id"]]["processes"], (v["id"], proc)
        assert v["url"] == f"{R.GO_BASE}/{v['id']}?process={R.PROCESS_SLUG[proc]}", v["url"]
        assert re.fullmatch(re.escape(R.GO_BASE) + r"/[a-z0-9]+\?process=[a-z0-9]+", v["url"]), v["url"]
print("referrals OK:", len(R.FILES), "processes, link format checked")
