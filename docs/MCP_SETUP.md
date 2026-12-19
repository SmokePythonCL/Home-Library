# Servidor MCP (`/api/mcp`) con OAuth 2.1

La biblioteca expone un servidor **MCP** sobre Streamable HTTP (JSON-RPC 2.0, respuestas JSON, sin estado) protegido con **OAuth 2.1**: descubrimiento (RFC 8414 / RFC 9728), registro dinámico de clientes (RFC 7591) y código de autorización con **PKCE S256**. Es el mismo esquema del MCP del sitio personal, portado a FastAPI.

## 1. Configuración en el servidor

En el `.env` del servidor define la URL pública HTTPS por la que entra el Cloudflare Tunnel:

```env
PUBLIC_URL=https://biblioteca.tu-dominio.cl
```

`PUBLIC_URL` es el `issuer` OAuth y el `resource` del MCP. Sin ella se infiere de `X-Forwarded-Proto/Host`, que funciona en local pero no conviene en producción.

No hay tokens estáticos: cada asistente obtiene los suyos al autorizarse.

## 2. Cloudflare

- El túnel debe enrutar el hostname completo al contenedor (incluidas `/.well-known/*`, `/api/oauth/*` y `/api/mcp`).
- Si el hostname está detrás de **Cloudflare Access**, crea una aplicación/política **Bypass** para esas tres rutas. El resto de la app puede seguir detrás de Access. Sin el bypass, el cliente MCP recibe la página de login de Access en vez del JSON de descubrimiento.
- Si **Bot Fight Mode** está activo, revisa que no bloquee las peticiones del cliente MCP (llegan desde la infraestructura de Anthropic/Google, no desde tu navegador).

## 3. Conectar un asistente

URL del servidor: `https://biblioteca.tu-dominio.cl/api/mcp` (también aparece en **Ajustes → Conexiones MCP** con botón para copiar).

- **Claude (web/escritorio)**: Ajustes → Conectores → Agregar conector personalizado → pega la URL.
- **Claude Code**:

  ```bash
  claude mcp add --transport http home-library https://biblioteca.tu-dominio.cl/api/mcp
  ```

- **Gemini / Antigravity**:

  ```json
  { "mcpServers": { "home-library": { "url": "https://biblioteca.tu-dominio.cl/api/mcp" } } }
  ```

Al conectar se abre `/oauth/authorize`: si no hay sesión pide usuario y contraseña de la biblioteca, luego muestra qué podrá hacer el asistente y pide **Autorizar acceso**. El access token dura 1 hora y el refresh token 30 días (rota en cada uso); una autorización vence a los 90 días aunque se use a diario, y entonces hay que volver a autorizar. Los préstamos y el estado de lectura quedan a nombre de quien autorizó.

Las conexiones activas se ven y revocan en **Ajustes → Conexiones MCP** (cada usuario ve las suyas; un administrador ve todas).

## 4. Herramientas

| Lectura | Escritura (sin borrados) |
| :--- | :--- |
| `search_books`, `get_book`, `lookup_isbn`, `list_locations`, `list_tags`, `list_loans`, `get_stats`, `get_reading_list` | `create_book` (completa desde catálogos si hay ISBN), `update_book`, `add_copy`, `update_copy`, `create_loan`, `return_loan`, `set_reading_status` |

Las herramientas reutilizan los mismos handlers de la API REST, así que validaciones y reglas son idénticas a las de la app.

## 5. Verificación

```bash
curl -i https://biblioteca.tu-dominio.cl/.well-known/oauth-protected-resource
```

```bash
curl -i https://biblioteca.tu-dominio.cl/.well-known/oauth-authorization-server
```

```bash
curl -i -X POST https://biblioteca.tu-dominio.cl/api/mcp
```

La última debe responder `401` con `WWW-Authenticate: Bearer resource_metadata="https://…/.well-known/oauth-protected-resource"`.

Para probar el flujo completo en local: `npx @modelcontextprotocol/inspector` apuntando a `http://localhost:8000/api/mcp`.

## Notas de seguridad

- Tokens y códigos son opacos y solo se guarda su SHA-256. Un código que falla PKCE queda inutilizado; si un código ya canjeado se vuelve a presentar, se revocan los tokens que emitió.
- Si llega un refresh token que ya fue rotado (señal de copia robada), se revoca la conexión completa.
- La página de consentimiento muestra el dominio real de retorno y advierte que el nombre del cliente no está verificado; no se aceptan `redirect_uri` con usuario/contraseña (`https://claude.ai@otro.dominio`). No puede embeberse en iframes (`frame-ancestors 'none'`).
- Los tokens OAuth no sirven para la API REST, y la cookie/JWT de sesión no sirve para `/api/mcp`.
- `redirect_uri` debe ser `https` o `http://localhost`/`127.0.0.1`; se compara exactamente con lo registrado.
- El consentimiento (`POST /api/oauth/authorize`) solo acepta JSON con la cookie de sesión, por lo que un formulario de otro sitio no puede autorizar en tu nombre.
- Límite de peticiones en memoria por IP (registro, token) y por usuario+IP (MCP). `CF-Connecting-IP`/`X-Forwarded-For` solo se creen si la conexión viene de loopback (cloudflared en el mismo host); un equipo de la LAN que hable directo al puerto no puede falsearlos.
- Los registros de clientes que no completan una autorización en 24 h y los códigos vencidos se borran solos.
