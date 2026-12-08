from app.web import mount_frontend
from fastapi import FastAPI
from starlette.testclient import TestClient


def test_same_origin_frontend_preserves_backend_and_missing_asset_routes(tmp_path):
    (tmp_path / "index.html").write_text("<html>Studio</html>", encoding="utf-8")
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "app.js").write_text("// bundled app", encoding="utf-8")
    app = FastAPI()

    @app.get("/api/health")
    async def health():
        return {"status": "ok"}

    mount_frontend(app, tmp_path)
    client = TestClient(app)
    for path in ("/", "/join?code=EXAMPLE", "/session/room_example"):
        response = client.get(path)
        assert response.status_code == 200
        assert response.text == "<html>Studio</html>"
        assert response.headers["cache-control"] == "no-cache"
    assert client.get("/assets/app.js").text == "// bundled app"
    assert client.get("/api/health").json() == {"status": "ok"}
    for path in ("/api/missing", "/ws/missing", "/assets/missing.js", "/missing.pdf"):
        assert client.get(path).status_code == 404
