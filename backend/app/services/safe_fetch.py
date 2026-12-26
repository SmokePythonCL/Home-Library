"""Download files from URLs that come from users or external catalogs (SSRF protection)."""

import asyncio
import ipaddress
import socket

import httpx

MAX_REDIRECTS = 5
TOTAL_TIMEOUT_SECONDS = 20.0
_PORTS = {"http": 80, "https": 443}


class UnsafeUrlError(ValueError):
    """The URL does not point to a public web server."""


def _is_public(address: str) -> bool:
    ip = ipaddress.ip_address(address)
    if ip.version == 6 and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return ip.is_global and not ip.is_multicast


async def _public_address(host: str, port: int) -> str:
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError) as exc:
        raise UnsafeUrlError("No se pudo resolver el dominio") from exc
    addresses = [info[4][0] for info in infos]
    if not addresses or not all(_is_public(a) for a in addresses):
        raise UnsafeUrlError("La URL apunta a una red privada")
    return addresses[0]


async def _fetch(url: str, max_bytes: int, transport: httpx.AsyncBaseTransport | None) -> bytes | None:
    # trust_env=False: a proxy from the environment would resolve the name on its own.
    async with httpx.AsyncClient(timeout=10.0, trust_env=False, transport=transport) as client:
        target = httpx.URL(url)
        for _ in range(MAX_REDIRECTS + 1):
            port = _PORTS.get(target.scheme)
            if port is None or not target.host or (target.port or port) != port:
                raise UnsafeUrlError("Solo se permiten URLs http y https en su puerto normal")
            address = await _public_address(target.host, port)
            # Connect to the address just checked: resolving again could give another one.
            request = client.build_request(
                "GET",
                target.copy_with(host=address, username=None, password=None),
                headers={"Host": target.netloc.decode("ascii").rpartition("@")[2]},
                extensions={"sni_hostname": target.host},
            )
            response = await client.send(request, stream=True)
            try:
                location = response.headers.get("location")
                if response.is_redirect and location:
                    target = target.join(location)
                    continue
                if response.status_code != 200:
                    return None
                body = bytearray()
                async for chunk in response.aiter_bytes():
                    body += chunk
                    if len(body) > max_bytes:
                        return None
                return bytes(body)
            finally:
                await response.aclose()
    return None


async def fetch_public_url(
    url: str, max_bytes: int, transport: httpx.AsyncBaseTransport | None = None
) -> bytes | None:
    """Body of a public http(s) URL, or None when it is missing, too big or too slow.

    Every hop, redirects included, must resolve to public addresses.
    """
    try:
        async with asyncio.timeout(TOTAL_TIMEOUT_SECONDS):
            return await _fetch(url, max_bytes, transport)
    except (httpx.HTTPError, httpx.InvalidURL, TimeoutError):
        return None
