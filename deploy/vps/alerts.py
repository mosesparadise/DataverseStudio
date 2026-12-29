"""Read plain Studio web logs on stdin. Emit only fixed codes to a local receiver."""
import re
import socket
import sys


EVENT = re.compile(
    rb"(?:info: Studio\.Operations\[0\] )?STUDIO_READ v1 "
    rb"(?:search|expand|page|detail) "
    rb"(ok|denied|throttled|rejected|partial|cancelled|error) "
    rb"(lt200|lt1000|lt3000|lt5000|slow) [01] (?:0|[1-9][0-9]?|1[0-9]{2}|2[0-4][0-9]|250) "
    rb"[A-Za-z0-9_-]{43}"
)


def signals(lines):
    for line in lines:
        match = EVENT.fullmatch(line.rstrip(b"\r\n"))
        if match is None:
            continue
        outcome, latency = match.groups()
        if outcome in (b"denied", b"throttled", b"error", b"partial"):
            yield b"studio.read." + outcome
        if latency == b"slow":
            yield b"studio.read.slow"


def deliver(path, lines):
    for code in signals(lines):
        # One connection per signal. A closed socket or timeout never counts as delivery.
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as receiver:
            receiver.settimeout(2)
            receiver.connect(path)
            receiver.sendall(code + b"\n")
            with receiver.makefile("rb") as incoming:
                if incoming.readline(4) != b"OK\n":
                    raise OSError("Missing acknowledgement")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Specify the local receiver socket.")
    try:
        deliver(sys.argv[1], sys.stdin.buffer)
    except OSError:
        sys.exit("Studio alert delivery failed. Check the local receiver and replay the restricted window.")
