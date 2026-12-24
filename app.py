from collections import deque
from datetime import datetime, timezone
from threading import Lock, Event, Thread
import time

from flask import Flask, jsonify, render_template, request

from geolocation import GeoLocator
from traceroute import run_traceroute, parse_traceroute, resolve_target

app = Flask(__name__)
geo = GeoLocator()

monitor_lock = Lock()
monitor_state = {
    "running": False,
    "target": None,
    "interval": 60,
    "history": deque(maxlen=30),
    "last_result": None,
    "last_error": None,
    "stop_event": None,
    "thread": None,
}


def trace_target(target):
    target = (target or "").strip()
    if not target or len(target) > 253:
        raise ValueError("Enter a valid domain name or IP address.")
    if any(ch.isspace() for ch in target):
        raise ValueError("The target must not contain spaces.")

    resolved_ip = resolve_target(target)
    raw_output, return_code = run_traceroute(target)
    hops = parse_traceroute(raw_output)

    for hop in hops:
        ip = hop.get("ip")
        if ip:
            hop["geo"] = geo.lookup(ip)
        else:
            hop["geo"] = None

    located = [
        h for h in hops
        if h.get("geo") and h["geo"].get("latitude") is not None
        and h["geo"].get("longitude") is not None
    ]

    return {
        "target": target,
        "resolved_ip": resolved_ip,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "return_code": return_code,
        "hop_count": len(hops),
        "responding_hops": sum(1 for h in hops if h.get("ip")),
        "located_hops": len(located),
        "hops": hops,
        "raw_output": raw_output,
    }


def monitor_worker(target, interval, stop_event):
    while not stop_event.is_set():
        try:
            result = trace_target(target)
            summary = {
                "timestamp": result["timestamp"],
                "target": target,
                "resolved_ip": result["resolved_ip"],
                "hop_count": result["hop_count"],
                "responding_hops": result["responding_hops"],
                "average_latency_ms": average_latency(result["hops"]),
                "hops": result["hops"],
            }
            with monitor_lock:
                monitor_state["last_result"] = result
                monitor_state["last_error"] = None
                monitor_state["history"].appendleft(summary)
        except Exception as exc:
            with monitor_lock:
                monitor_state["last_error"] = str(exc)
        stop_event.wait(interval)

    with monitor_lock:
        monitor_state["running"] = False


def average_latency(hops):
    values = [
        latency
        for hop in hops
        for latency in hop.get("latency_ms", [])
        if latency is not None
    ]
    return round(sum(values) / len(values), 2) if values else None


@app.get("/")
def index():
    return render_template("index.html")


@app.post("/api/trace")
def api_trace():
    data = request.get_json(silent=True) or {}
    try:
        return jsonify(trace_target(data.get("target")))
    except Exception as exc:
        return jsonify({"error": str(exc)}), 400


@app.post("/api/compare")
def api_compare():
    data = request.get_json(silent=True) or {}
    targets = data.get("targets", [])
    if not isinstance(targets, list):
        return jsonify({"error": "Targets must be a list."}), 400

    targets = [str(t).strip() for t in targets if str(t).strip()]
    if len(targets) < 2 or len(targets) > 4:
        return jsonify({"error": "Provide between 2 and 4 destinations."}), 400

    results, errors = [], []
    for target in targets:
        try:
            results.append(trace_target(target))
        except Exception as exc:
            errors.append({"target": target, "error": str(exc)})

    return jsonify({"results": results, "errors": errors})


@app.post("/api/monitor/start")
def api_monitor_start():
    data = request.get_json(silent=True) or {}
    target = str(data.get("target", "")).strip()
    try:
        interval = int(data.get("interval", 60))
    except (TypeError, ValueError):
        return jsonify({"error": "Interval must be a number."}), 400

    if interval < 30 or interval > 3600:
        return jsonify({"error": "Monitoring interval must be 30–3600 seconds."}), 400

    with monitor_lock:
        if monitor_state["running"]:
            return jsonify({"error": "Monitoring is already running."}), 409

        try:
            resolve_target(target)
        except Exception as exc:
            return jsonify({"error": str(exc)}), 400

        stop_event = Event()
        monitor_state.update({
            "running": True,
            "target": target,
            "interval": interval,
            "history": deque(maxlen=30),
            "last_result": None,
            "last_error": None,
            "stop_event": stop_event,
        })
        thread = Thread(
            target=monitor_worker,
            args=(target, interval, stop_event),
            daemon=True,
        )
        monitor_state["thread"] = thread
        thread.start()

    return jsonify({"status": "started", "target": target, "interval": interval})


@app.post("/api/monitor/stop")
def api_monitor_stop():
    with monitor_lock:
        event = monitor_state.get("stop_event")
        if event:
            event.set()
    return jsonify({"status": "stopping"})


@app.get("/api/monitor/status")
def api_monitor_status():
    with monitor_lock:
        return jsonify({
            "running": monitor_state["running"],
            "target": monitor_state["target"],
            "interval": monitor_state["interval"],
            "history": list(monitor_state["history"]),
            "last_result": monitor_state["last_result"],
            "last_error": monitor_state["last_error"],
        })


if __name__ == "__main__":
    # Local-only development server. Do not expose this debug server to the internet.
    app.run(host="127.0.0.1", port=5000, debug=False, threaded=True)
