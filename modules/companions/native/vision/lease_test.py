"""Exercise the synthetic child with an open, withdrawn and expired pipe."""
import subprocess
import sys
import time

for scenario in ("normal", "owner-loss", "stall", "expired"):
    with subprocess.Popen(
        [sys.argv[1], "--" + scenario], stdin=subprocess.PIPE, stdout=subprocess.PIPE
    ) as child:
        budget = {"expired": -1, "stall": 800}.get(scenario, 3500)
        deadline = time.time_ns() // 1_000_000 + budget
        child.stdin.write(f"synthetic\n{deadline} 0.1 0.1 0.8 0.8\n".encode())
        child.stdin.flush()
        if scenario != "expired":
            assert child.stdout.readline().strip() == b"ready"
        if scenario == "owner-loss":
            child.stdin.close()
        status = child.wait(timeout=2)
        assert status == (0 if scenario == "normal" else 3), scenario
        assert child.stdout.read().strip() == (b"would-open" if scenario == "normal" else b""), scenario
