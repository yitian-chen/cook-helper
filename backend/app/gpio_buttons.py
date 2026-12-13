"""Optional Raspberry Pi GPIO input bridge for the local web UI."""
import asyncio
import json
import logging
import os
from contextlib import asynccontextmanager
from functools import partial

from fastapi import APIRouter, Request, Response
from fastapi.responses import StreamingResponse

router = APIRouter(prefix="/api/gpio")
logger = logging.getLogger("uvicorn.error").getChild("gpio")
BUTTONS = {17: "voice", 27: "play_pause", 22: "rewind", 23: "forward"}


class ButtonEvents:
    def __init__(self):
        self.listeners = set()

    def publish(self, action: str, pressed: bool):
        logger.info("gpio_button action=%s pressed=%s", action, pressed)
        for queue in self.listeners:
            queue.put_nowait({"action": action, "pressed": pressed})

    async def stream(self):
        queue = asyncio.Queue()
        self.listeners.add(queue)
        try:
            yield ": ready\n\n"
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15)
                except TimeoutError:
                    yield ": keepalive\n\n"
                else:
                    yield f"data: {json.dumps(event)}\n\n"
        finally:
            self.listeners.discard(queue)


def configure_button(device, action, loop, events):
    device.when_pressed = partial(loop.call_soon_threadsafe, events.publish, action, True)
    device.when_released = partial(loop.call_soon_threadsafe, events.publish, action, False)


@asynccontextmanager
async def gpio_lifespan(app):
    app.state.gpio_events = None
    devices = []
    try:
        if os.getenv("COOK_GPIO_BUTTONS") == "1":
            try:
                from gpiozero import Button

                loop = asyncio.get_running_loop()
                events = ButtonEvents()
                active_high = set(os.getenv("COOK_GPIO_ACTIVE_HIGH", "").split(","))
                for pin, action in BUTTONS.items():
                    pull_up = str(pin) not in active_high
                    device = Button(pin, pull_up=pull_up, bounce_time=0.06)
                    devices.append(device)
                    configure_button(device, action, loop, events)
                    logger.info("gpio_button bcm=%d action=%s pull_up=%s level=%d",
                                pin, action, pull_up, device.pin.state)
                app.state.gpio_events = events
            except Exception:
                logger.exception("Unable to start GPIO buttons")
                for device in devices:
                    device.close()
                devices.clear()
        yield
    finally:
        for device in devices:
            device.close()


@router.get("/events")
async def events(request: Request):
    bridge = request.app.state.gpio_events
    if bridge is None:
        return Response(status_code=204)
    return StreamingResponse(bridge.stream(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})
