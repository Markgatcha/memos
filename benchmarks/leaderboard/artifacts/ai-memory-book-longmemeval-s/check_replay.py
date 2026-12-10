"""Compare independent replay rankings and quality metrics; never edit scores."""
import json
import sys

expected, actual = (json.load(open(path)) for path in sys.argv[1:3])
assert len(actual["runs"]) >= 3, "At least three fresh runs required"
for method in ("native", "personal"):
    reference = expected["runs"][0]["methods"][method]
    for run in actual["runs"]:
        result = run["methods"][method]
        assert result["rankingSha256"] == reference["rankingSha256"], (method, run["file"], "ranking drift")
        assert result["full"] == reference["full"], (method, run["file"], "metric drift")
        assert result["abstentions"]["questionCount"] == 30
    assert actual["repeats"][method]["identicalRankings"]
print(json.dumps({"replayVerified": True, "methods": ["native", "personal"],
                  "runs": len(actual["runs"]), "requirement": "exact ranking and metric agreement"}))
