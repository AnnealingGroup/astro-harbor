"""ArtifactStore abstraction (local directory default, OSS/MinIO ready)."""

from __future__ import annotations

from abc import ABC, abstractmethod
from pathlib import Path


class ArtifactStore(ABC):
    @abstractmethod
    def save_bytes(self, rel_path: str, data: bytes) -> Path:
        """Persist bytes under relative path and return concrete path."""

    @abstractmethod
    def read_bytes(self, uri_or_rel: str) -> bytes:
        """Read bytes from relative path or URI."""


class LocalArtifactStore(ArtifactStore):
    def __init__(self, root_dir: Path) -> None:
        self.root_dir = root_dir.resolve()
        self.root_dir.mkdir(parents=True, exist_ok=True)

    def save_bytes(self, rel_path: str, data: bytes) -> Path:
        target = (self.root_dir / rel_path).resolve()
        if not str(target).startswith(str(self.root_dir)):
            raise ValueError("Unsafe artifact path traversal detected")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return target

    def read_bytes(self, uri_or_rel: str) -> bytes:
        p = Path(uri_or_rel)
        target = p.resolve() if p.is_absolute() else (self.root_dir / p).resolve()
        if not str(target).startswith(str(self.root_dir)):
            raise ValueError("Unsafe artifact path traversal detected")
        return target.read_bytes()
