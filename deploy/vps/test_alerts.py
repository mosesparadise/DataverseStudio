"""Exercise a disposable local receiver. No external delivery or real identifiers."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import unittest

from alerts import signals


def event(outcome, latency=b"lt200"):
    return (b"info: Studio.Operations[0] STUDIO_READ v1 page " + outcome +
            b" " + latency + b" 1 0 " + b"x" * 43 + b"\n")


def receive(listener, count, reply):
    received = []
    for _ in range(count):
        conn, _ = listener.accept()
        with conn:
            conn.settimeout(3)
            with conn.makefile("rb") as stream:
                received.append(stream.readline(64))
            conn.sendall(reply)
    return received


class Recovery(unittest.TestCase):
    def run_receiver(self, lines, count, reply=b"OK\n"):
        with tempfile.TemporaryDirectory() as directory, socket.socket(socket.AF_UNIX) as listener:
            path = str(Path(directory) / "alerts.sock")
            listener.bind(path)
            listener.settimeout(4)
            listener.listen()
            with ThreadPoolExecutor(max_workers=1) as pool:
                delivery = pool.submit(receive, listener, count, reply)
                client = subprocess.run([sys.executable, str(Path(__file__).with_name("alerts.py")), path],
                                        input=b"".join(lines), capture_output=True, timeout=6)
                self.assertEqual(client.stdout, b"")
                return client, delivery.result()

    def test_delivery(self):
        result, received = self.run_receiver(
            [event(b"ok"), event(b"error", b"slow"), event(b"partial"),
             event(b"denied"), event(b"throttled"), event(b"cancelled"), event(b"rejected")], 5)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(received, [b"studio.read." + name + b"\n" for name in
                                   (b"error", b"slow", b"partial", b"denied", b"throttled")])

    def test_unacknowledged(self):
        result, _ = self.run_receiver([event(b"error")], 1, b"NO\n")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"delivery failed", result.stderr)

    def test_reject_unstructured_input(self):
        denied = event(b"denied")
        self.assertEqual(list(signals([b"private " + denied, event(b"secret"), event(b"ok", b"invalid"),
                                       denied.replace(b"1 0", b"1 251"), denied.strip() + b" diagnostic"])), [])


if __name__ == "__main__":
    unittest.main()
