"""Cross-platform compatibility wrapper for Unix ``fcntl`` file locking."""

from __future__ import annotations

import os

try:
    import fcntl as _fcntl

    LOCK_SH = _fcntl.LOCK_SH
    LOCK_EX = _fcntl.LOCK_EX
    LOCK_NB = _fcntl.LOCK_NB
    LOCK_UN = _fcntl.LOCK_UN
    flock = _fcntl.flock
    fcntl = _fcntl.fcntl

    def __getattr__(name: str):
        return getattr(_fcntl, name)
except ImportError:
    import msvcrt

    LOCK_SH = 1
    LOCK_EX = 2
    LOCK_NB = 4
    LOCK_UN = 8

    def _get_fd(file_or_fd) -> int:
        return file_or_fd.fileno() if hasattr(file_or_fd, "fileno") else int(file_or_fd)

    def flock(file_or_fd, operation: int) -> None:
        fd = _get_fd(file_or_fd)
        if operation & LOCK_UN:
            try:
                msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
            except OSError:
                pass
            return
        mode = msvcrt.LK_NBLCK if (operation & LOCK_NB) else msvcrt.LK_LOCK
        try:
            msvcrt.locking(fd, mode, 1)
        except OSError as exc:
            if operation & LOCK_NB:
                raise BlockingIOError(exc.errno, exc.strerror) from exc
            raise

    def fcntl(*_args, **_kwargs) -> int:
        return 0


def fsync_dir(path) -> None:
    """Sync a directory entry on POSIX; no-op on Windows where directory FDs cannot be opened."""
    if os.name == "nt":
        return
    directory = os.open(path, os.O_RDONLY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)
