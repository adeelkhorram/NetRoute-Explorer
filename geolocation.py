import ipaddress
import time

import requests


class GeoLocator:
    """
    Approximate public-IP geolocation using ipwho.is.
    Private, loopback, link-local and reserved IPs are not sent to the API.
    Results are cached in memory to reduce repeated requests.
    """

    API_URL = "https://ipwho.is/{}"

    def __init__(self, cache_seconds=86400):
        self.cache_seconds = cache_seconds
        self.cache = {}
        self.session = requests.Session()
        self.session.headers.update({
            "User-Agent": "NetRoute-Explorer/0.1 (local network diagnostic tool)"
        })

    def lookup(self, ip):
        try:
            address = ipaddress.ip_address(ip)
        except ValueError:
            return {"status": "invalid", "message": "Invalid IP address."}

        if not address.is_global:
            return {
                "status": "private",
                "city": None,
                "region": None,
                "country": None,
                "isp": None,
                "asn": None,
                "latitude": None,
                "longitude": None,
                "message": "Private or non-public IP; no public geolocation.",
            }

        now = time.time()
        cached = self.cache.get(ip)
        if cached and now - cached["time"] < self.cache_seconds:
            return cached["data"]

        try:
            response = self.session.get(self.API_URL.format(ip), timeout=6)
            response.raise_for_status()
            payload = response.json()

            if not payload.get("success", False):
                result = {
                    "status": "unavailable",
                    "message": payload.get("message", "Geolocation unavailable."),
                }
            else:
                connection = payload.get("connection") or {}
                result = {
                    "status": "located",
                    "city": payload.get("city"),
                    "region": payload.get("region"),
                    "country": payload.get("country"),
                    "isp": connection.get("isp"),
                    "asn": connection.get("asn"),
                    "latitude": payload.get("latitude"),
                    "longitude": payload.get("longitude"),
                    "message": "Approximate IP-based location.",
                }

            self.cache[ip] = {"time": now, "data": result}
            return result

        except requests.RequestException as exc:
            return {"status": "error", "message": f"Geolocation request failed: {exc}"}
        except (ValueError, TypeError):
            return {"status": "error", "message": "Invalid geolocation response."}
