from flask import Flask, jsonify
from workers import wsgi

app = Flask(__name__)


@app.get("/api/health")
def health():
    return jsonify(
        status="ok",
        runtime="cloudflare-python-worker",
        phase="isolated-prototype",
    )


Default = wsgi.entrypoint(app)
