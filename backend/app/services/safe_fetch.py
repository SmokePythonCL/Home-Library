"""Download files from URLs that come from users or external catalogs (SSRF protection)."""

import asyncio
import ipaddress
import socket

import httpx

MAX_REDIRECTS = 5
TOTAL_TIMEOUT_SECONDS = 20.0
_PORTS = {"http": 80, "https": 443}
_GLOBAL_UNICAST = ipaddress.ip_network("2000::/3")


class UnsafeUrlError(ValueError):
    """The URL does not point to a public web server."""


def _is_public(address: str) -> bool:
    ip = ipaddress.ip_address(address)
    if ip.version == 6:
        if ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        elif ip not in _GLOBAL_UNICAST or ip.sixtofour or ip.teredo:
            return False  # NAT64 and other ways to wrap a private IPv4 address
    return ip.is_global and not ip.is_multicast


async def _public_addresses(host: str, port: int) -> list[str]:
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError) as exc:
        raise UnsafeUrlError("No se pudo resolver el dominio") from exc
    addresses = list(dict.fromkeys(info[4][0] for info in infos))
    if not addresses or not all(_is_public(a) for a in addresses):
        raise UnsafeUrlError("La URL apunta a una red privada")
    return addresses


async def _get(
    target: httpx.URL, address: str, max_bytes: int, transport: httpx.AsyncBaseTransport | None
) -> httpx.URL | bytes | None:
    """One request to an address already checked: the next URL if it redirects, or the body.

    The client lives for a single request: connections are pooled by address, so a redirect to
    another site on the same CDN would reuse one whose certificate was checked for the first.
    trust_env=False because a proxy from the environment would resolve the name on its own.
    """
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(8.0, connect=4.0), trust_env=False, transport=transport
    ) as client:
        request = client.build_request(
            "GET",
            target.copy_with(host=address, username=None, password=None),
            # identity: a few compressed KB could otherwise expand past the limit in one chunk.
            headers={
                "Host": target.netloc.decode("ascii").rpartition("@")[2],
                "Accept-Encoding": "identity",
            },
            extensions={"sni_hostname": target.raw_host.decode("ascii")},
        )
        response = await client.send(request, stream=True)
        try:
            location = response.headers.get("location")
            if response.is_redirect and location:
                return target.join(location)
            if response.status_code != 200:
                return None
            body = bytearray()
            async for chunk in response.aiter_raw():
                body += chunk
                if len(body) > max_bytes:
                    return None
            return bytes(body)
        finally:
            await response.aclose()


async def _fetch(url: str, max_bytes: int, transport: httpx.AsyncBaseTransport | None) -> bytes | None:
    target = httpx.URL(url)
    for _ in range(MAX_REDIRECTS + 1):
        port = _PORTS.get(target.scheme)
        if port is None or not target.host or target.port not in (None, port):
            raise UnsafeUrlError("Solo se permiten URLs http y https en su puerto normal")
        # Connect to the addresses just checked: resolving again could give another one.
        addresses = await _public_addresses(target.raw_host.decode("ascii").strip("[]"), port)
        result: httpx.URL | bytes | None = None
        for i, address in enumerate(addresses):
            try:
                result = await _get(target, address, max_bytes, transport)
                break
            except (httpx.ConnectError, httpx.ConnectTimeout):
                # Typically IPv6 listed first on a server without IPv6.
                if i == len(addresses) - 1:
                    raise
        if not isinstance(result, httpx.URL):
            return result
        target = result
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
    except (httpx.HTTPError, httpx.InvalidURL, UnicodeError, TimeoutError):  # UnicodeError: bad IDN
        return None
