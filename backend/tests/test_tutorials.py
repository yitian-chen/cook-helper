from fastapi.testclient import TestClient

from app.main import app


def test_tutorial_catalog_and_video_seek(tmp_path, monkeypatch):
    monkeypatch.setenv("COOK_TUTORIAL_VIDEO_DIR", str(tmp_path))
    content = b"video-fixture"
    (tmp_path / "cucumber_egg.mp4").write_bytes(content)
    (tmp_path / "chicken_mushroom.mp4").write_bytes(content)
    client = TestClient(app)

    response = client.get("/api/tutorials")
    assert response.status_code == 200
    assert list(response.json()) == ["cucumber_egg"]
    tutorial = response.json()["cucumber_egg"]
    assert tutorial["chapters"][1] == {"title": "打蛋", "time": 25}
    assert tutorial["source"] == {
        "creator": "相遇味蕾",
        "url": "https://www.bilibili.com/video/BV1Fi4y1E7pt/",
    }
    assert "file" not in tutorial

    video = client.get(tutorial["src"], headers={"Range": "bytes=2-6"})
    assert video.status_code == 206
    assert video.headers["content-type"] == "video/mp4"
    assert video.headers["content-range"] == f"bytes 2-6/{len(content)}"
    assert video.content == content[2:7]
    assert client.head(tutorial["src"]).headers["content-length"] == str(len(content))
    assert client.get("/api/tutorials/chicken_mushroom/video").status_code == 404
    assert client.get("/api/tutorials/boiled_beef/video").status_code == 404
