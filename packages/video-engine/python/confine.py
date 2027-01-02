"""The one check for files a stage reads or writes.

VIDEO_ENGINE_CONFINE=1 (set by Ditto Desktop) keeps them in the project and the
work dir. src/confine.ts is the same check for the TypeScript stages, and
test/confine-cases.json holds what both must answer."""
import os
from pathlib import Path


class ConfineError(ValueError):
    pass


def _place(path) -> tuple[Path, tuple[str, ...]] | None:
    """Where a path really ends up: the deepest part that exists, every link
    followed, and the names below it. None when that cannot be told, as for a
    link to nowhere: writing there would create its target. A ".." counts as
    one too, as after a link it is not the folder the text suggests."""
    at, rest = Path(path).absolute(), ()
    if ".." in at.parts:
        return None
    while True:
        try:
            return at.resolve(strict=True), rest
        except (OSError, RuntimeError):  # RuntimeError: a loop of links
            pass
        try:
            os.lstat(at)
            return None
        except FileNotFoundError:
            pass
        except OSError:
            return None
        if at.parent == at:
            return None
        at, rest = at.parent, (at.name, *rest)


def _same(path, other) -> bool:
    """Whether two paths are one place. The disk decides, as a folder can have
    several spellings."""
    a, b = _place(path), _place(other)
    return bool(a and b) and a[1] == b[1] and a[0].samefile(b[0])


def _leads_inside(path, root) -> bool:
    place = _place(path)
    if place is None:
        return False
    at = place[0].joinpath(*place[1])
    return any(_same(p, root) for p in (at, *at.parents))


def file(path, *roots) -> Path:
    """`path`, which must really be (every link followed) in one of `roots`
    when confined. It may not exist yet."""
    path = Path(path)
    if os.environ.get("VIDEO_ENGINE_CONFINE") == "1" and not any(
        _leads_inside(path, r) for r in roots if r is not None
    ):
        raise ConfineError(f"{path} leads outside the project")
    return path


def caller_file(path, work) -> Path:
    """A file the caller named: anywhere, unless its path goes through the work
    dir, however that is spelled. Then it has to stay there."""
    path = Path(path)
    at = path.absolute()
    unknown = ".." in at.parts or _place(work) is None
    if unknown or any(_leads_inside(p, work) for p in (at, *at.parents)):
        return file(path, work)
    return path
