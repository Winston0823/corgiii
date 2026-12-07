"""Poll Tripo tasks and download finished models. Key is injected by the network proxy.
Usage: python3 tripo_poll.py <name>=<task_id> ..."""
import json, sys, time, urllib.request

API = "https://api.tripo3d.ai/v2/openapi/task/"
HDR = {"Authorization": "Bearer proxy-injected", "User-Agent": "corgi-skate-tools/0.1"}

def get(tid):
    req = urllib.request.Request(API + tid, headers=HDR)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)["data"]

def fetch(url, path):
    req = urllib.request.Request(url, headers={"User-Agent": HDR["User-Agent"]})
    with urllib.request.urlopen(req, timeout=300) as r, open(path, "wb") as f:
        f.write(r.read())

pending = dict(a.split("=", 1) for a in sys.argv[1:])
deadline = time.time() + 900
while pending and time.time() < deadline:
    for name, tid in list(pending.items()):
        d = get(tid)
        st = d.get("status")
        print(name, st, d.get("progress"), flush=True)
        if st == "success":
            out = d.get("output", {})
            url = out.get("pbr_model") or out.get("model") or out.get("base_model")
            fetch(url, f"{name}.glb")
            if out.get("rendered_image"):
                fetch(out["rendered_image"], f"{name}_render.webp")
            json.dump(d, open(f"{name}.task.json", "w"), indent=1)
            print("downloaded", name, flush=True)
            del pending[name]
        elif st in ("failed", "cancelled", "banned", "expired", "unknown"):
            print("FAILED", name, json.dumps(d)[:500], flush=True)
            del pending[name]
    if pending:
        time.sleep(10)
