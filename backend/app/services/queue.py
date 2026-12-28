"""TaskQueueBackend abstraction (in-process asyncio.Queue default, ARQ/Redis ready)."""

from __future__ import annotations

import asyncio
from abc import ABC, abstractmethod
from collections.abc import Awaitable, Callable
from typing import Any


class TaskQueueBackend(ABC):
    @abstractmethod
    async def enqueue(self, job_fn: Callable[[], Awaitable[Any]]) -> None:
        """Enqueue an async verification coroutine."""

    @abstractmethod
    async def shutdown(self) -> None:
        """Gracefully stop background workers."""


class InProcessQueueBackend(TaskQueueBackend):
    def __init__(self, max_workers: int = 2) -> None:
        self._queue: asyncio.Queue[Callable[[], Awaitable[Any]] | None] = asyncio.Queue(maxsize=128)
        self._workers: list[asyncio.Task[None]] = []
        self._max_workers = max_workers
        self._started = False

    def ensure_started(self) -> None:
        if not self._started:
            self._started = True
            for _ in range(self._max_workers):
                self._workers.append(asyncio.create_task(self._worker_loop()))

    async def _worker_loop(self) -> None:
        while True:
            fn = await self._queue.get()
            if fn is None:
                self._queue.task_done()
                break
            try:
                await fn()
            except Exception:
                pass
            finally:
                self._queue.task_done()

    async def enqueue(self, job_fn: Callable[[], Awaitable[Any]]) -> None:
        self.ensure_started()
        await self._queue.put(job_fn)

    async def shutdown(self) -> None:
        if not self._started:
            return
        for _ in self._workers:
            await self._queue.put(None)
        await asyncio.gather(*self._workers, return_exceptions=True)
        self._workers.clear()
        self._started = False
