import asyncio
import json
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.gpio_buttons import BUTTONS, ButtonEvents, configure_button
from app.main import app


def test_gpio_endpoint_stops_reconnecting_when_disabled(monkeypatch):
    monkeypatch.delenv("COOK_GPIO_BUTTONS", raising=False)
    with TestClient(app) as client:
        assert client.get("/api/gpio/events").status_code == 204


def test_gpio_input_edges_are_streamed():
    assert BUTTONS == {17: "voice", 27: "play_pause", 22: "rewind", 23: "forward"}

    async def exercise():
        bridge = ButtonEvents()
        stream = bridge.stream()
        assert await anext(stream) == ": ready\n\n"
        for action in BUTTONS.values():
            device = SimpleNamespace()
            configure_button(device, action, asyncio.get_running_loop(), bridge)
            for edge, pressed in ((device.when_pressed, True), (device.when_released, False)):
                edge()
                message = await asyncio.wait_for(anext(stream), timeout=1)
                assert json.loads(message.removeprefix("data: ")) == {
                    "action": action, "pressed": pressed,
                }
        await stream.aclose()
        assert not bridge.listeners

    asyncio.run(exercise())
