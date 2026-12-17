"""Exit successfully only for Desktop's ten-argument execution helper layout."""

import ctypes
import sys


def matches_count(pid):
    # Darwin sys/sysctl.h: CTL_KERN, KERN_PROCARGS2. XNU requires a
    # nonempty buffer beyond the count. Request only that word and one
    # padding byte. Never enlarge the buffer or request process text.
    selector = (ctypes.c_int * 3)(1, 49, pid)
    size = ctypes.c_size_t(ctypes.sizeof(ctypes.c_int) + 1)
    result = ctypes.create_string_buffer(size.value)
    sysctl = ctypes.CDLL(None).sysctl
    status = sysctl(selector, 3, result, ctypes.byref(size), None, ctypes.c_size_t(0))
    if status != 0 or size.value != len(result) or result[-1] != b"\x00":
        return False
    # Executable, configuration pair, subcommand and three option pairs.
    return ctypes.c_int.from_buffer(result).value == 10


if __name__ == "__main__":
    if sys.platform != "darwin" or len(sys.argv) != 2 or not sys.argv[1].isdigit():
        sys.exit(1)
    candidate = int(sys.argv[1])
    sys.exit(0 if 1 < candidate < 2**31 and matches_count(candidate) else 1)
