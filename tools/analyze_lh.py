import json
import sys

path = sys.argv[1] if len(sys.argv) > 1 else "_upstream/lh_local.json"
d = json.load(open(path, encoding="utf-8"))
print("URL", d["finalUrl"])
for k, c in d["categories"].items():
    score = round(c["score"] * 100) if c["score"] is not None else None
    print(f"== {k}: {score}")
    for r in c["auditRefs"]:
        a = d["audits"][r["id"]]
        if a.get("score") is not None and a["score"] < 0.9:
            print(f"   [{a['score']}] {r['id']}: {a.get('displayValue', '')} | {a.get('title', '')}")
print("\n=== METRICS ===")
for k in ["first-contentful-paint", "largest-contentful-paint", "total-blocking-time",
          "cumulative-layout-shift", "speed-index", "interactive", "server-response-time"]:
    a = d["audits"].get(k, {})
    print(k, a.get("displayValue"), a.get("numericValue"))
items = d["audits"]["network-requests"]["details"]["items"]
tot = sum(i.get("transferSize", 0) for i in items)
print("\nrequests:", len(items), "total KB:", round(tot / 1024, 1))
print("top:")
for it in sorted(items, key=lambda x: x.get("transferSize", 0), reverse=True)[:8]:
    print(f"  {it.get('transferSize', 0) / 1024:8.1f} KB {it.get('resourceType')} {it.get('url')[:110]}")
for aid in ["render-blocking-insight", "font-display-insight", "image-delivery-insight",
            "unsized-images", "label", "meta-viewport", "meta-description", "robots-txt",
            "errors-in-console", "inspector-issues", "unused-css-rules", "unused-javascript"]:
    a = d["audits"].get(aid)
    if not a:
        continue
    print(f"\n## {aid}: score={a.get('score')} {a.get('displayValue', '')}")
    det = a.get("details") or {}
    for it in (det.get("items") or [])[:6]:
        print("   ", {k: v for k, v in it.items() if k in ("url", "node", "description", "value", "totalBytes", "wastedBytes")})
