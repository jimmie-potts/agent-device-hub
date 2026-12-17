"""Exit successfully only for the selected Desktop execution helper layout."""

import ctypes
import sys


def matches_count(pid, expected):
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
    # Executable, one or two configuration pairs, subcommand and three option pairs.
    return ctypes.c_int.from_buffer(result).value == expected


if __name__ == "__main__":
    if sys.platform != "darwin" or len(sys.argv) != 3 or not sys.argv[1].isdigit() or sys.argv[2] not in ("10", "12"):
        sys.exit(1)
    candidate = int(sys.argv[1])
    sys.exit(0 if 1 < candidate < 2**31 and matches_count(candidate, int(sys.argv[2])) else 1)
