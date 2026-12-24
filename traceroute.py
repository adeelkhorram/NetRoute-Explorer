import ipaddress
import re
import socket
import subprocess


IPV4_RE = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")
IPV6_RE = re.compile(r"\b(?:[0-9a-fA-F]{0,4}:){2,}[0-9a-fA-F:]+\b")
TIME_RE = re.compile(r"(<\s*1|\d+(?:\.\d+)?)\s*ms", re.IGNORECASE)


def resolve_target(target):
    """Resolve a hostname to an IP address before tracing."""
    try:
        return socket.getaddrinfo(target, None, type=socket.SOCK_STREAM)[0][4][0]
    except socket.gaierror as exc:
        raise ValueError(f"Could not resolve destination '{target}': {exc}") from exc


def run_traceroute(target, max_hops=20, timeout_ms=1000):
    """Run Windows tracert without shell=True."""
    command = [
        "tracert", "-d", "-h", str(max_hops),
        "-w", str(timeout_ms), target
    ]
    try:
        completed = subprocess.run(
            command,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=max_hops * timeout_ms / 1000 + 15,
            check=False,
        )
        output = completed.stdout or completed.stderr
        return output, completed.returncode
    except subprocess.TimeoutExpired as exc:
        output = exc.stdout or ""
        if isinstance(output, bytes):
            output = output.decode(errors="replace")
        return output + "\nTraceroute process timed out.", -1
    except FileNotFoundError as exc:
        raise RuntimeError("The Windows tracert command was not found.") from exc


def _extract_ip(text):
    for candidate in IPV4_RE.findall(text):
        try:
            return str(ipaddress.ip_address(candidate))
        except ValueError:
            continue

    for candidate in IPV6_RE.findall(text):
        try:
            address = ipaddress.ip_address(candidate)
            if address.version == 6:
                return str(address)
        except ValueError:
            continue
    return None


def parse_traceroute(output):
    """Parse standard Windows tracert -d output into hop dictionaries."""
    hops = []

    for line in output.splitlines():
        match = re.match(r"^\s*(\d+)\s+(.*)$", line)
        if not match:
            continue

        hop_number = int(match.group(1))
        remainder = match.group(2)

        # Ignore non-hop lines that happen to begin with a number.
        if hop_number < 1 or hop_number > 255:
            continue

        latency_values = []
        for value in TIME_RE.findall(remainder):
            value = value.replace(" ", "")
            latency_values.append(0.99 if value.startswith("<") else float(value))

        ip = _extract_ip(remainder)
        hops.append({
            "hop": hop_number,
            "ip": ip,
            "latency_ms": latency_values,
            "status": "responding" if ip else (
                "timeout" if "*" in remainder else "unresolved"
            ),
            "raw": line.strip(),
        })

    return hops
