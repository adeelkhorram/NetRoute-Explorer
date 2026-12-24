/* NetRoute Explorer - Leaflet route rendering and animated route simulation.
   Animated dots are illustrative markers moving along the observed, geolocated
   hop sequence; they are not packet captures or measurements of packet motion. */

const map = L.map("map", { zoomControl: true }).setView([25, 10], 2);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

const routeLayers = L.layerGroup().addTo(map);
const animationLayers = L.layerGroup().addTo(map);

let animationFrame = null;
let animationRunning = false;
let animationStartTime = 0;
let animationElapsed = 0;
let animationDuration = 12000; // Base duration for one complete route pass.
let animationSpeed = 2;         // User-selected default: 2 of 4.
let currentRoutes = [];
let pulseTimers = [];
let lastAnimationFrame = 0;

const animationToggle = document.getElementById("animationToggle");
const animationReplay = document.getElementById("animationReplay");
const animationSpeedInput = document.getElementById("animationSpeed");
const speedLabel = document.getElementById("speedLabel");
const animationState = document.getElementById("animationState");

L.control.scale({ imperial: false, position: "bottomleft" }).addTo(map);

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  })[c]);
}

function formatLatency(values) {
  if (!values || !values.length) return "—";
  return values.map(v => `${v} ms`).join(" / ");
}

function hopLocation(hop) {
  const geo = hop.geo || {};
  if (geo.latitude == null || geo.longitude == null) return null;
  const lat = Number(geo.latitude);
  const lon = Number(geo.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon, geo, hop };
}

function clearPulseClasses() {
  document.querySelectorAll(".hop-marker-shell.pulsing").forEach(el => el.classList.remove("pulsing"));
}

function stopAnimation() {
  if (animationFrame !== null) cancelAnimationFrame(animationFrame);
  animationFrame = null;
  animationRunning = false;
  lastAnimationFrame = 0;
  clearPulseClasses();
  animationToggle.textContent = "▶ Play";
}

function setAnimationStatus(text) {
  animationState.textContent = text;
}

function createHopIcon(isDestination = false, pulsing = false) {
  const destinationClass = isDestination ? " destination" : "";
  const pulseClass = pulsing ? " pulsing" : "";
  return L.divIcon({
    className: "hop-div-icon",
    html: `<div class="hop-marker-shell${destinationClass}${pulseClass}"><span class="hop-marker-ring"></span><span class="hop-marker-core"></span></div>`,
    iconSize: [17, 17],
    iconAnchor: [8.5, 8.5]
  });
}

function createPacketIcon(secondary = false) {
  return L.divIcon({
    className: "packet-marker",
    html: `<div class="packet-dot${secondary ? " packet-secondary" : ""}"></div>`,
    iconSize: [10, 10],
    iconAnchor: [5, 5]
  });
}

/* Each route is split into geographic segments between located hops.
   Missing coordinates do not get invented. If hop numbers are non-adjacent,
   the connecting segment is dashed to communicate that intermediate hops
   were not geographically mapped. */
function buildRouteGeometry(result, routeIndex) {
  const located = (result.hops || [])
    .map(hopLocation)
    .filter(Boolean)
    .sort((a, b) => a.hop.hop - b.hop.hop);

  const segments = [];
  for (let i = 0; i < located.length - 1; i++) {
    const from = located[i];
    const to = located[i + 1];
    segments.push({
      from,
      to,
      inferredGap: to.hop.hop - from.hop.hop > 1,
      routeIndex
    });
  }
  return { located, segments };
}

function renderMap(results) {
  stopAnimation();
  routeLayers.clearLayers();
  animationLayers.clearLayers();
  currentRoutes = [];
  const allBounds = [];

  (results || []).forEach((result, routeIndex) => {
    const geometry = buildRouteGeometry(result, routeIndex);
    const color = routeIndex % 2 === 0 ? "#55d6d0" : "#668cff";
    const route = { result, ...geometry, color, packetMarkers: [] };
    currentRoutes.push(route);

    geometry.located.forEach((point, pointIndex) => {
      const coords = [point.lat, point.lon];
      allBounds.push(coords);
      const g = point.geo;
      const location = [g.city, g.region, g.country].filter(Boolean).join(", ") || "Location unavailable";
      const isDestination = pointIndex === geometry.located.length - 1;
      const marker = L.marker(coords, {
        icon: createHopIcon(isDestination, false),
        keyboard: true,
        title: `Hop ${point.hop.hop}: ${point.hop.ip || "unknown"}`
      });
      marker.bindPopup(
        `<b>Hop ${point.hop.hop}${isDestination ? " · Last mapped hop" : ""}</b><br>` +
        `${escapeHtml(point.hop.ip)}<br>${escapeHtml(location)}<br>` +
        `ISP: ${escapeHtml(g.isp || "Unknown")}<br>` +
        `ASN: ${escapeHtml(g.asn || "Unknown")}<br>` +
        `Latency: ${escapeHtml(formatLatency(point.hop.latency_ms))}<br>` +
        `<small>${escapeHtml(g.message || "Approximate IP geolocation")}</small>`
      );
      marker.addTo(routeLayers);
      point.marker = marker;
    });

    geometry.segments.forEach(segment => {
      const coords = [
        [segment.from.lat, segment.from.lon],
        [segment.to.lat, segment.to.lon]
      ];
      const line = L.polyline(coords, {
        color,
        weight: segment.inferredGap ? 2 : 3,
        opacity: segment.inferredGap ? 0.48 : 0.78,
        dashArray: segment.inferredGap ? "7 8" : null,
        lineCap: "round"
      }).addTo(routeLayers);
      segment.line = line;
    });

    if (geometry.located.length === 1) {
      geometry.located[0].marker.openPopup();
    }
  });

  if (allBounds.length === 1) map.setView(allBounds[0], 6);
  else if (allBounds.length > 1) map.fitBounds(allBounds, { padding: [40, 40], maxZoom: 7 });

  if (currentRoutes.some(route => route.segments.length > 0)) {
    startAnimation();
  } else {
    setAnimationStatus("Not enough mapped hops to animate a route");
    animationToggle.disabled = true;
    animationReplay.disabled = true;
  }
}

function renderTable(result) {
  const body = document.getElementById("hopTable");
  document.getElementById("destinationIp").textContent = result.resolved_ip || "—";
  document.getElementById("totalHops").textContent = result.hop_count ?? "—";
  document.getElementById("respondingHops").textContent = result.responding_hops ?? "—";
  document.getElementById("locatedHops").textContent = result.located_hops ?? "—";
  document.getElementById("hopCountLabel").textContent = `${result.hop_count} HOPS`;

  if (!result.hops.length) {
    body.innerHTML = '<tr><td colspan="5" class="empty">No hop records were parsed. Check raw output.</td></tr>';
    return;
  }

  body.innerHTML = result.hops.map(h => {
    const g = h.geo || {};
    const location = [g.city, g.region, g.country].filter(Boolean).join(", ");
    const extra = g.isp ? `<br><span style="color:#71829b">${escapeHtml(g.isp)}</span>` : "";
    const status = h.status || "unknown";
    return `<tr>
      <td>${h.hop}</td>
      <td><strong>${escapeHtml(h.ip || "—")}</strong></td>
      <td>${escapeHtml(location || g.message || "Unknown")}${extra}</td>
      <td>${escapeHtml(formatLatency(h.latency_ms))}</td>
      <td><span class="status-chip ${escapeHtml(status)}">${escapeHtml(status)}</span></td>
    </tr>`;
  }).join("");
}

function showResult(result) {
  renderTable(result);
  renderMap([result]);
  document.getElementById("rawOutput").textContent = result.raw_output || "No raw output.";
}

async function postJSON(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: {"Content-Type":"application/json"},
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

const traceBtn = document.getElementById("traceBtn");
traceBtn.addEventListener("click", async () => {
  const target = document.getElementById("target").value.trim();
  const status = document.getElementById("traceStatus");
  if (!target) { status.textContent = "Enter a destination first."; return; }
  traceBtn.disabled = true;
  status.textContent = "Tracing route…";
  try {
    const result = await postJSON("/api/trace", {target});
    showResult(result);
    status.textContent = `Completed · ${new Date(result.timestamp).toLocaleTimeString()}`;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    traceBtn.disabled = false;
  }
});

document.getElementById("compareBtn").addEventListener("click", async () => {
  const targets = document.getElementById("compareTargets").value
    .split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const box = document.getElementById("compareResults");
  box.textContent = "Comparing routes…";
  try {
    const data = await postJSON("/api/compare", {targets});
    box.innerHTML = "";
    data.results.forEach(r => {
      const row = document.createElement("div");
      row.className = "mini-row";
      row.innerHTML = `<span>${escapeHtml(r.target)} · ${r.responding_hops} responding hops</span><b>${r.located_hops} mapped</b>`;
      row.addEventListener("click", () => showResult(r));
      row.style.cursor = "pointer";
      box.appendChild(row);
    });
    data.errors.forEach(e => {
      const row = document.createElement("div");
      row.className = "mini-row";
      row.textContent = `${e.target}: ${e.error}`;
      box.appendChild(row);
    });
    if (data.results.length) renderMap(data.results);
  } catch (error) {
    box.textContent = error.message;
  }
});

/* Animation timeline: every route's located hop sequence is converted into
   segment lengths in Leaflet's projected pixel space. Packet positions are
   interpolated in that same map layer coordinate system, so they follow the
   visible line correctly at the current zoom level. */
function routeTimeline(route) {
  const segments = route.segments.map(segment => {
    const a = map.latLngToLayerPoint([segment.from.lat, segment.from.lon]);
    const b = map.latLngToLayerPoint([segment.to.lat, segment.to.lon]);
    const length = a.distanceTo(b);
    return { ...segment, a, b, length: Math.max(length, 1) };
  });
  const total = segments.reduce((sum, s) => sum + s.length, 0);
  return { segments, total };
}

function positionAlongTimeline(timeline, progress) {
  if (!timeline.segments.length || timeline.total <= 0) return null;
  let distance = (progress % 1) * timeline.total;
  for (const segment of timeline.segments) {
    if (distance <= segment.length) {
      const t = distance / segment.length;
      return map.layerPointToLatLng([
        segment.a.x + (segment.b.x - segment.a.x) * t,
        segment.a.y + (segment.b.y - segment.a.y) * t
      ]);
    }
    distance -= segment.length;
  }
  const last = timeline.segments[timeline.segments.length - 1];
  return map.layerPointToLatLng(last.b);
}

function pulseNearestHop(route, progress) {
  if (!route.located.length) return;
  const index = Math.min(
    route.located.length - 1,
    Math.floor((progress % 1) * route.located.length)
  );
  route.located.forEach((point, i) => {
    const el = point.marker.getElement()?.querySelector(".hop-marker-shell");
    if (el) el.classList.toggle("pulsing", i === index);
  });
}

function updateAnimationFrame(timestamp) {
  if (!animationRunning) return;
  if (!animationStartTime) animationStartTime = timestamp - animationElapsed;
  const elapsed = timestamp - animationStartTime;
  const duration = animationDuration / animationSpeed;
  const progress = (elapsed % duration) / duration;

  currentRoutes.forEach((route, index) => {
    const timeline = routeTimeline(route);
    if (!timeline.total) return;

    if (!route.packetMarkers.length) {
      const packetA = L.marker(route.located[0] ? [route.located[0].lat, route.located[0].lon] : map.getCenter(), {
        icon: createPacketIcon(false),
        interactive: false,
        keyboard: false,
        zIndexOffset: 1000
      }).addTo(animationLayers);
      const packetB = L.marker(route.located[0] ? [route.located[0].lat, route.located[0].lon] : map.getCenter(), {
        icon: createPacketIcon(true),
        interactive: false,
        keyboard: false,
        zIndexOffset: 999
      }).addTo(animationLayers);
      route.packetMarkers = [packetA, packetB];
    }

    const p1 = positionAlongTimeline(timeline, progress);
    const p2 = positionAlongTimeline(timeline, (progress + 0.48) % 1);
    if (p1) route.packetMarkers[0].setLatLng(p1);
    if (p2) route.packetMarkers[1].setLatLng(p2);
    pulseNearestHop(route, progress);
  });

  animationElapsed = elapsed;
  lastAnimationFrame = timestamp;
  animationFrame = requestAnimationFrame(updateAnimationFrame);
}

function startAnimation() {
  stopAnimation();
  animationToggle.disabled = false;
  animationReplay.disabled = false;
  animationRunning = true;
  animationStartTime = 0;
  animationElapsed = 0;
  animationLayers.clearLayers();
  currentRoutes.forEach(route => { route.packetMarkers = []; });
  animationToggle.textContent = "Ⅱ Pause";
  setAnimationStatus("Animating estimated route flow");
  animationFrame = requestAnimationFrame(updateAnimationFrame);
}

function pauseAnimation() {
  if (!animationRunning) return;
  animationRunning = false;
  if (animationFrame !== null) cancelAnimationFrame(animationFrame);
  animationFrame = null;
  clearPulseClasses();
  animationToggle.textContent = "▶ Play";
  setAnimationStatus("Animation paused");
}

function resumeAnimation() {
  if (animationRunning) return;
  animationRunning = true;
  animationStartTime = 0;
  animationToggle.textContent = "Ⅱ Pause";
  setAnimationStatus("Animating estimated route flow");
  animationFrame = requestAnimationFrame(updateAnimationFrame);
}

animationToggle.addEventListener("click", () => {
  if (animationRunning) pauseAnimation();
  else if (currentRoutes.some(route => route.segments.length > 0)) resumeAnimation();
});

animationReplay.addEventListener("click", () => {
  if (currentRoutes.some(route => route.segments.length > 0)) startAnimation();
});

animationSpeedInput.addEventListener("input", () => {
  animationSpeed = Number(animationSpeedInput.value);
  speedLabel.textContent = `${animationSpeed}×`;
  if (animationRunning) {
    // Preserve the current animation's approximate position when speed changes.
    animationStartTime = 0;
    animationElapsed = 0;
  }
});

/* Reproject packet positions after pan/zoom so markers remain on route lines. */
map.on("zoomend moveend", () => {
  if (animationRunning) {
    // The next animation frame recalculates the route timeline in current map pixels.
    lastAnimationFrame = 0;
  }
});

const startBtn = document.getElementById("startMonitor");
const stopBtn = document.getElementById("stopMonitor");
const monitorStatus = document.getElementById("monitorStatus");

startBtn.addEventListener("click", async () => {
  const target = document.getElementById("target").value.trim();
  const interval = Number(document.getElementById("monitorInterval").value);
  try {
    await postJSON("/api/monitor/start", {target, interval});
    monitorStatus.textContent = `Starting monitoring: ${target}`;
    startBtn.disabled = true;
    stopBtn.disabled = false;
  } catch (error) {
    monitorStatus.textContent = error.message;
  }
});

stopBtn.addEventListener("click", async () => {
  try {
    await postJSON("/api/monitor/stop", {});
    monitorStatus.textContent = "Stop requested…";
    stopBtn.disabled = true;
  } catch (error) {
    monitorStatus.textContent = error.message;
  }
});

async function refreshMonitor() {
  try {
    const response = await fetch("/api/monitor/status");
    const data = await response.json();
    if (data.running) {
      startBtn.disabled = true;
      stopBtn.disabled = false;
      monitorStatus.textContent = `Monitoring ${data.target} every ${data.interval}s`;
    } else {
      startBtn.disabled = false;
      stopBtn.disabled = true;
      if (data.last_error) monitorStatus.textContent = data.last_error;
    }

    const history = document.getElementById("monitorHistory");
    history.innerHTML = data.history.map(item => {
      const latency = item.average_latency_ms == null ? "No latency data" : `${item.average_latency_ms} ms avg`;
      return `<div class="history-row"><span>${new Date(item.timestamp).toLocaleTimeString()}</span><b>${escapeHtml(latency)}</b></div>`;
    }).join("");

    if (data.last_result) {
      showResult(data.last_result);
    }
  } catch (_) {
    // Keep the dashboard usable if a status refresh fails.
  }
}
setInterval(refreshMonitor, 5000);
refreshMonitor();
