"""Read the regional Worker's public visitor allowlists for release tooling."""
import json
from pathlib import Path
import subprocess


def visitor_contract():
    module = Path(__file__).resolve().parents[2] / "lib/public-program-path.mjs"
    script = ("const {visitorPages, visitorMedia} = await import(process.argv[1]);"
              "console.log(JSON.stringify([visitorPages, visitorMedia]));")
    data = subprocess.check_output(["node", "--input-type=module", "-e", script, module.as_uri()])
    return json.loads(data)
