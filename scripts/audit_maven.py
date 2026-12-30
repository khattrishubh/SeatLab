#!/usr/bin/env python3
"""Query OSV for the resolved project dependency versions, including test scope.

First run: mvn dependency:list -DoutputFile=target/dependencies.txt
Only public package coordinates and versions are sent to OSV. Build plugins and
container-installed libraries are outside this report.
"""
import json
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

queries = []
for line in Path("target/dependencies.txt").read_text().splitlines():
    parts = line.strip().split(" ")[0].split(":")
    if len(parts) == 5:
        queries.append({"package": {"ecosystem": "Maven", "name": ":".join(parts[:2])}, "version": parts[3]})
if not queries:
    sys.exit("No dependencies found; generate target/dependencies.txt first")
request = urllib.request.Request("https://api.osv.dev/v1/querybatch",
    data=json.dumps({"queries": queries}).encode(), headers={"Content-Type": "application/json"})
with urllib.request.urlopen(request, timeout=30) as response:
    results = json.load(response)["results"]
if len(results) != len(queries):
    sys.exit("Incomplete OSV response")
report = {"checked_at": datetime.now(timezone.utc).isoformat(), "queries": queries, "results": results}
Path("target/maven-osv-audit.json").write_text(json.dumps(report, indent=2))
found = False
for query, result in zip(queries, results):
    if result.get("vulns"):
        found = True
        print(query, [v["id"] for v in result["vulns"]])
print(f"Checked {len(queries)} resolved Maven dependencies; report: target/maven-osv-audit.json")
sys.exit(1 if found else 0)
