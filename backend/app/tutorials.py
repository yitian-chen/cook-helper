"""Local recipe tutorial catalog and byte-range video serving."""
import os
from pathlib import Path

import yaml
from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import Field, HttpUrl, TypeAdapter

from .domain import ROOT, Strict
from .menu import CATALOG


class Chapter(Strict):
    title: str = Field(min_length=1)
    time: float = Field(ge=0)


class Source(Strict):
    creator: str = Field(min_length=1)
    url: HttpUrl


class Tutorial(Strict):
    title: str = Field(min_length=1)
    file: str = Field(pattern=r"^[A-Za-z0-9_-]+\.mp4$")
    chapters: list[Chapter] = Field(default_factory=list)
    source: Source | None = None


manifest = yaml.safe_load((ROOT / "data/tutorials.yaml").read_text(encoding="utf-8"))
TUTORIALS = {
    recipe_id: tutorial
    for recipe_id, tutorial in TypeAdapter(dict[str, Tutorial]).validate_python(manifest).items()
    if recipe_id in CATALOG
}
router = APIRouter(prefix="/api/tutorials")


def video_directory() -> Path:
    return Path(os.environ.get("COOK_TUTORIAL_VIDEO_DIR") or ROOT.parent / "videos").expanduser().resolve()


def available_video(directory: Path, tutorial: Tutorial) -> Path | None:
    path = (directory / tutorial.file).resolve()
    if path.is_relative_to(directory) and path.is_file():
        return path
    return None


@router.get("")
def list_tutorials():
    directory = video_directory()
    return {
        recipe_id: {
            **tutorial.model_dump(mode="json", exclude={"file"}, exclude_none=True),
            "src": f"/api/tutorials/{recipe_id}/video",
        }
        for recipe_id, tutorial in TUTORIALS.items()
        if available_video(directory, tutorial)
    }


@router.get("/{recipe_id}/video")
@router.head("/{recipe_id}/video", include_in_schema=False)
def tutorial_video(recipe_id: str):
    tutorial = TUTORIALS.get(recipe_id)
    path = available_video(video_directory(), tutorial) if tutorial else None
    if path is None:
        raise HTTPException(404, "当前菜谱没有可用的视频教程")
    return FileResponse(path, media_type="video/mp4")
