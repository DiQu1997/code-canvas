"""Import shims for running SGLang's pure-CPU pieces on a Mac without a GPU.

Usage: `import stubs; stubs.install()` before importing anything from sglang.

What it does:
- Puts the SGLang checkout (`.src/python`) on sys.path.
- Provides a small `msgspec` shim (Struct -> keyword-only dataclass, field,
  structs.replace/fields/asdict, UNSET, msgpack Encoder/Decoder via pickle),
  because msgspec is not installed here.
- Any other third-party module that is missing (sgl_kernel, triton, flashinfer,
  pybase64, ...) becomes a permissive stub: attributes are stub classes that can
  be subclassed, called, subscripted, and used as decorators.
Nothing in the SGLang tree is modified.
"""

from __future__ import annotations

import dataclasses
import importlib.abc
import importlib.machinery
import importlib.util
import os
import pickle
import sys
import types

SRC = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "3d", "projects", "sglang", ".src", "python")
)

STUBBED: list[str] = []


# --------------------------------------------------------------------------- #
# Permissive stub objects
# --------------------------------------------------------------------------- #
class _StubMeta(type):
    def __getattr__(cls, name):
        if name.startswith("__") and name.endswith("__"):
            raise AttributeError(name)
        return _make_stub(f"{cls.__name__}.{name}")

    def __call__(cls, *args, **kwargs):
        # Used as a bare decorator: give the function back unchanged.
        if len(args) == 1 and not kwargs and callable(args[0]):
            return args[0]
        inst = super().__call__()
        return inst

    def __getitem__(cls, item):
        return cls

    def __setitem__(cls, key, value):
        pass

    def __contains__(cls, item):
        return False

    def __or__(cls, other):
        return cls

    def __ror__(cls, other):
        return cls

    def __iter__(cls):
        return iter(())

    def __bool__(cls):
        return False

    def __mro_entries__(cls, bases):
        return (cls,)


class _StubBase(metaclass=_StubMeta):
    def __init__(self, *a, **k):
        pass

    def __init_subclass__(cls, **kwargs):
        super().__init_subclass__()

    @classmethod
    def __get_pydantic_core_schema__(cls, source, handler):
        from pydantic_core import core_schema

        return core_schema.any_schema()

    def __getattr__(self, name):
        if name.startswith("__") and name.endswith("__"):
            raise AttributeError(name)
        return _make_stub(name)()

    def __call__(self, *args, **kwargs):
        if len(args) == 1 and not kwargs and callable(args[0]):
            return args[0]
        return _StubBase()

    def __getitem__(self, item):
        return _StubBase()

    def __setitem__(self, key, value):
        pass

    def __contains__(self, item):
        return False

    def __iter__(self):
        return iter(())

    def __bool__(self):
        return False

    def __int__(self):
        return 0

    def __index__(self):
        return 0

    def __eq__(self, other):
        return False

    def __hash__(self):
        return id(self)


def _make_stub(name: str):
    return _StubMeta(name.rsplit(".", 1)[-1], (_StubBase,), {})


class _StubModule(types.ModuleType):
    def __init__(self, name):
        super().__init__(name)
        self.__path__ = []  # behave as a package so submodules import
        self.__file__ = f"<stub {name}>"
        self.__version__ = "99.0.0"

    def __getattr__(self, name):
        if name.startswith("__") and name.endswith("__"):
            raise AttributeError(name)
        obj = _make_stub(f"{self.__name__}.{name}")
        setattr(self, name, obj)
        return obj


class _StubLoader(importlib.abc.Loader):
    def create_module(self, spec):
        return _StubModule(spec.name)

    def exec_module(self, module):
        pass


def _imported_from_sglang() -> bool:
    """Whether the nearest non-importlib frame doing this import is SGLang code."""
    f = sys._getframe(2)
    while f is not None:
        fn = f.f_code.co_filename
        if "importlib" in fn or fn.startswith("<frozen"):
            f = f.f_back
            continue
        return fn.startswith(SRC)
    return False


class _StubFinder(importlib.abc.MetaPathFinder):
    """Last-resort finder: anything not found elsewhere and not ours is stubbed."""

    OWN = ("sglang",)

    def find_spec(self, fullname, path, target=None):
        top = fullname.split(".")[0]
        parent = fullname.rpartition(".")[0]
        if parent and isinstance(sys.modules.get(parent), _StubModule):
            STUBBED.append(fullname)  # submodule of a module cut off on purpose
            return importlib.machinery.ModuleSpec(
                fullname, _StubLoader(), is_package=True
            )
        if top in self.OWN or top == "msgspec":
            return None
        if top.startswith("_") or top in sys.stdlib_module_names:
            return None  # platform-specific stdlib probes must keep failing
        if not _imported_from_sglang():
            return None  # third-party optional probes (gmpy2, ...) must keep failing
        if top != fullname:
            # A submodule: stub it only when its top-level package is a stub.
            if not isinstance(sys.modules.get(top), _StubModule):
                return None
        else:
            for finder in sys.meta_path:
                if finder is self or isinstance(finder, _ForceStubFinder):
                    continue
                find = getattr(finder, "find_spec", None)
                if find is not None and find(fullname, None) is not None:
                    return None
        STUBBED.append(fullname)
        return importlib.machinery.ModuleSpec(fullname, _StubLoader(), is_package=True)


# --------------------------------------------------------------------------- #
# msgspec shim
# --------------------------------------------------------------------------- #
def _build_msgspec():
    ms = types.ModuleType("msgspec")
    ms.__path__ = []

    class _UnsetType:
        _inst = None

        def __new__(cls):
            if cls._inst is None:
                cls._inst = super().__new__(cls)
            return cls._inst

        def __bool__(self):
            return False

        def __repr__(self):
            return "UNSET"

    NODEFAULT = object()

    def field(*, default=NODEFAULT, default_factory=NODEFAULT, name=None):
        if default_factory is not NODEFAULT:
            return dataclasses.field(default_factory=default_factory)
        if default is not NODEFAULT:
            return _fix_default(default)
        return dataclasses.field()

    def _fix_default(value):
        if isinstance(value, (list, dict, set, bytearray)):
            snapshot = value
            return dataclasses.field(
                default_factory=lambda: type(snapshot)(snapshot)
            )
        return value

    class Struct:
        __struct_config__ = None

        def __init_subclass__(cls, **kwargs):
            super().__init_subclass__()
            ann = cls.__dict__.get("__annotations__", {})
            for k in list(ann):
                if k in cls.__dict__:
                    v = cls.__dict__[k]
                    if not isinstance(v, dataclasses.Field):
                        fixed = _fix_default(v)
                        if fixed is not v:
                            setattr(cls, k, fixed)
            dataclasses.dataclass(
                cls,
                kw_only=kwargs.get("kw_only", False),
                eq=kwargs.get("eq", True),
                unsafe_hash=bool(kwargs.get("frozen", False)),
            )
            cls.__struct_fields__ = tuple(
                f.name for f in dataclasses.fields(cls)
            )

    def _replace(obj, **changes):
        return dataclasses.replace(obj, **changes)

    def _fields(obj_or_cls):
        return dataclasses.fields(obj_or_cls)

    def _asdict(obj):
        return {f.name: getattr(obj, f.name) for f in dataclasses.fields(obj)}

    def _astuple(obj):
        return tuple(getattr(obj, f.name) for f in dataclasses.fields(obj))

    structs = types.ModuleType("msgspec.structs")
    structs.replace = _replace
    structs.fields = _fields
    structs.asdict = _asdict
    structs.astuple = _astuple
    structs.force_setattr = lambda obj, name, value: object.__setattr__(
        obj, name, value
    )

    class _Enc:
        def __init__(self, *a, **k):
            pass

        def encode(self, obj):
            return pickle.dumps(obj)

    class _Dec:
        def __init__(self, *a, **k):
            pass

        def decode(self, data):
            return pickle.loads(data)

    msgpack = types.ModuleType("msgspec.msgpack")
    msgpack.Encoder = _Enc
    msgpack.Decoder = _Dec
    msgpack.Ext = type("Ext", (), {"__init__": lambda self, code, data: None})
    msgpack.encode = lambda obj, **k: pickle.dumps(obj)
    msgpack.decode = lambda data, **k: pickle.loads(data)

    json = types.ModuleType("msgspec.json")
    json.Encoder = _Enc
    json.Decoder = _Dec
    json.encode = lambda obj, **k: pickle.dumps(obj)
    json.decode = lambda data, **k: pickle.loads(data)

    class Meta:
        def __init__(self, *a, **k):
            pass

    ms.Struct = Struct
    ms.field = field
    ms.UNSET = _UnsetType()
    ms.UnsetType = _UnsetType
    ms.NODEFAULT = NODEFAULT
    ms.Meta = Meta
    ms.Raw = bytes
    ms.ValidationError = ValueError
    ms.DecodeError = ValueError
    ms.EncodeError = ValueError
    ms.MsgspecError = ValueError
    ms.convert = lambda obj, type=None, **k: obj
    ms.to_builtins = lambda obj, **k: obj
    ms.structs = structs
    ms.msgpack = msgpack
    ms.json = json
    sys.modules["msgspec"] = ms
    sys.modules["msgspec.structs"] = structs
    sys.modules["msgspec.msgpack"] = msgpack
    sys.modules["msgspec.json"] = json


class _ForceStubFinder(importlib.abc.MetaPathFinder):
    """First finder: stubs installed-but-unusable packages (transformers here
    fails its own huggingface-hub version check on import)."""

    def __init__(self, tops):
        self.tops = set(tops)

    def find_spec(self, fullname, path, target=None):
        if fullname.split(".")[0] in self.tops:
            STUBBED.append(fullname)
            return importlib.machinery.ModuleSpec(
                fullname, _StubLoader(), is_package=True
            )
        return None


def _patch_torch_infer_schema():
    """torch 2.6 cannot infer a custom-op schema from PEP 604 unions (X | None),
    which SGLang uses; rewrite them to typing.Optional/Union and retry."""
    import typing

    import torch.library

    orig = torch.library.infer_schema

    def infer_schema(fn, *args, **kwargs):
        try:
            return orig(fn, *args, **kwargs)
        except Exception:
            pass
        try:
            fixed = {k: _to_typing(v) for k, v in typing.get_type_hints(fn).items()}
            clone = types.FunctionType(
                fn.__code__, fn.__globals__, fn.__name__, fn.__defaults__, fn.__closure__
            )
            clone.__kwdefaults__ = fn.__kwdefaults__
            clone.__annotations__ = fixed
            return orig(clone, *args, **kwargs)
        except Exception:
            # Never executed on this Mac: register a placeholder signature.
            return "() -> ()"

    def _to_typing(t):
        origin = typing.get_origin(t)
        targs = typing.get_args(t)
        if isinstance(t, types.UnionType) or origin is typing.Union:
            return typing.Union[tuple(_to_typing(a) for a in targs)]
        if origin is list:
            return typing.List[tuple(_to_typing(a) for a in targs)]
        if origin is tuple:
            return typing.Tuple[tuple(_to_typing(a) for a in targs)]
        if origin is dict:
            return typing.Dict[tuple(_to_typing(a) for a in targs)]
        return t

    torch.library.infer_schema = infer_schema

    # torch 2.6 lacks the check_available kwarg SGLang (torch 2.15) passes.
    acc = getattr(torch, "accelerator", None)
    if acc is not None and hasattr(acc, "current_accelerator"):
        orig_cur = acc.current_accelerator

        def current_accelerator(*a, check_available=False, **k):
            return orig_cur()

        acc.current_accelerator = current_accelerator


def install(force_stub=("transformers", "triton", "sgl_kernel", "flashinfer")):
    if SRC not in sys.path:
        sys.path.insert(0, SRC)
    _patch_torch_infer_schema()
    try:
        import msgspec  # noqa: F401
    except ModuleNotFoundError:
        _build_msgspec()
    if not any(isinstance(f, _ForceStubFinder) for f in sys.meta_path):
        sys.meta_path.insert(0, _ForceStubFinder(force_stub))
    if not any(isinstance(f, _StubFinder) for f in sys.meta_path):
        sys.meta_path.append(_StubFinder())
