# NetRoute Explorer

A local Python and Flask network diagnostic dashboard that runs Windows `tracert`, parses responding hops, enriches public IP addresses with approximate geolocation, and visualizes the route on a Leaflet map.

## Features

- Windows traceroute using `tracert -d`
- Hop-by-hop IP and latency parsing
- Approximate public IP geolocation (city, region, country, ISP and ASN)
- Leaflet map with hop markers and connecting lines
- Compare 2–4 destinations
- Repeated traceroute monitoring with a configurable interval
- Dark responsive dashboard

## Requirements

- Windows 10/11
- Python 3.10+
- Internet access for public-IP geolocation and map tiles

## Installation

```powershell
git clone https://github.com/YOUR-USERNAME/NetRoute-Explorer.git
cd NetRoute-Explorer
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
python app.py
```

Open http://127.0.0.1:5000 in your browser.

## Notes and limitations

- IP geolocation is an estimate, not the physical location of a router.
- Private IP addresses (for example 192.168.x.x and 10.x.x.x) are intentionally not geolocated.
- Some routers do not reply to traceroute probes, so hops may be missing.
- The route shown is the path observed from this computer at the time of the test. It is not a list of all possible internet routes.
- Monitoring repeats traceroutes; use a sensible interval (minimum 30 seconds).
- Public IP addresses are sent to the configured geolocation provider (ipwho.is). Review its privacy terms before using this with sensitive environments.
- OpenStreetMap map tiles are provided by the OpenStreetMap tile service and are subject to its usage policy.
- This development version stores monitoring history in memory only. Restarting the app clears it.

## Safety

This application is intended for diagnostics on networks you own or are authorized to test. The Flask development server binds to localhost only.

## License

MIT
