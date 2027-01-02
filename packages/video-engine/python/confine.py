"""The one check for files a stage reads or writes.

VIDEO_ENGINE_CONFINE=1 (set by Ditto Desktop) keeps them in the project and the
work dir. src/confine.ts is the same check for the TypeScript stages."""
import os
from pathlib import Path


class ConfineError(ValueError):
    pass


def file(path, *roots) -> Path:
    """`path`, which must really be (every link followed) in one of `roots`
    when confined. It may not exist yet; a link to nowhere counts as its target."""
    path = Path(path)
    if os.environ.get("VIDEO_ENGINE_CONFINE") == "1":
        real = path.resolve()
        if not any(real.is_relative_to(Path(r).resolve()) for r in roots if r is not None):
            raise ConfineError(f"{path} leads outside the project")
    return path
