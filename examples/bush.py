"""Makes an oak bush: pip install requests, start the server, then run this."""
import json
import requests

URL = "http://127.0.0.1:8765"

bush = {
    "species": "Bigleaf Hydrangea",  # how it grows
    "dress_as": "English Oak",       # what it looks like
    "seed": 32462,
    "changes": {"branchCards": "single", "leafSize": 0.6, "density": 0.9, "branches": 11, "forks": 4},
}

def post(route, **body):
    response = requests.post(URL + route, json=body, timeout=120)
    if not response.ok:
        raise SystemExit(response.json()["error"])
    return response

picture = post("/preview", **bush)
open("bush.png", "wb").write(picture.content)

model = post("/model", format="glb", **bush)
open("bush.glb", "wb").write(model.content)
print(json.loads(model.headers["X-Plant"]))
