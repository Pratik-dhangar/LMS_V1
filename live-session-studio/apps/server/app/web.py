"""Serve the built frontend without swallowing unknown API or asset routes."""
from pathlib import Path

from fastapi import FastAPI, Request
from starlette.exceptions import HTTPException
from starlette.responses import Response
from starlette.staticfiles import StaticFiles


class FrontendFiles(StaticFiles):
    async def get_response(self, path: str, scope) -> Response:
        path = path.replace("\\", "/")
        parts = path.strip("/").split("/")
        if parts[0] in {"api", "ws", "healthz", "readyz"}:
            raise HTTPException(status_code=404)
        try:
            return await super().get_response(path, scope)
        except HTTPException as exc:
            # Only actual browser routes receive the SPA shell. Missing JS/PDFs
            # and unknown endpoints must keep their real 404 status.
            if exc.status_code != 404 or not (
                path.strip("/") in {"", ".", "join", "icons", "harness"}
                or parts[0] == "session"
            ):
                raise
            response = await super().get_response("index.html", scope)
            response.headers["Cache-Control"] = "no-cache"
            return response


def mount_frontend(app: FastAPI, directory: Path) -> None:
    if not (directory / "index.html").is_file():
        raise RuntimeError(f"Built frontend index.html missing in {directory}")

    @app.middleware("http")
    async def revalidate_html(request: Request, call_next):
        response = await call_next(request)
        if response.headers.get("content-type", "").startswith("text/html"):
            response.headers["Cache-Control"] = "no-cache"
        return response

    app.mount("/", FrontendFiles(directory=directory), name="frontend")
