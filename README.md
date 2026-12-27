# Librería Digital (`Home-Library`)

Aplicación web progresiva (**PWA móvil-first**) autoalojada en un único contenedor Docker (`arm64` / `amd64`) para catalogar y gestionar la biblioteca física y digital del hogar.

---

## Capturas de pantalla

| Catálogo principal y *Seguir leyendo* | Ficha de libro (físico + digital) |
| :---: | :---: |
| ![Catálogo principal](docs/screenshots/catalog-desktop.png) | ![Ficha de libro](docs/screenshots/book-detail.png) |

| Lector integrado (EPUB / PDF) | Búsqueda global (`Ctrl/Cmd+K`) |
| :---: | :---: |
| ![Lector integrado](docs/screenshots/reader.png) | ![Búsqueda global](docs/screenshots/global-search.png) |

| Estanterías por habitación | Control de préstamos |
| :---: | :---: |
| ![Estanterías](docs/screenshots/shelves.png) | ![Préstamos activos](docs/screenshots/loans.png) |

---

## Características principales

- **Escaneo de ISBN individual y en Modo Ráfaga (Lote)**:
  - Cámara trasera en vivo con detección dual: **`BarcodeDetector`** nativo (Chrome Android) y lector propio a resolución completa con **`@zxing/library`** donde no existe (Safari en iPhone y iPad, Firefox).
  - Validación estricta de códigos `EAN-13` de libros (`978` / `979`) con dígito verificador, vibración, pitido y bloqueo anti-rebote de 2 segundos.
  - Detección de duplicados locales (suma **+1 ejemplar** en un toque sin duplicar la ficha).
  - Consulta concurrente a **Google Books API** y **Open Library API** con fusión inteligente y descarga/caché local de portadas en `.webp` (máx. 800 px de alto).
- **Completar ficha desde foto (cuando el ISBN no aparece o el libro no tiene)**:
  - Si el ISBN no se encuentra, el botón **Completar con foto** abre la cámara y conserva el ISBN escaneado como pista; también disponible en el modo ráfaga.
  - Motores en cascada: **Gemini** (`GEMINI_API_KEY`, portada + contraportada opcional, salida JSON con esquema) → **VLM local** OpenAI-compatible (`LOCAL_VLM_BASE_URL`) → **RapidOCR** 100% local sin conexión.
  - El resultado rellena el formulario para revisarlo; nunca se guarda automáticamente.
  - **Ajustar con Gemini**: en el formulario de alta y en "Editar libro", un chat con Gemini propone cambios a la ficha (autores, año, sinopsis, etc.) que solo se aplican si los marcas; nada se guarda hasta pulsar Guardar. Usa la portada guardada como contexto.
- **Importación y exportación Excel / CSV / JSON**:
  - Asistente de 3 pasos para `.xlsx` y `.csv` con vista previa, mapeo automático de columnas (ES/EN), deduplicación, creación automática de estanterías/etiquetas y enriquecimiento opcional por ISBN.
  - Exportación completa del catálogo a `.xlsx`, `.csv` o `.json`.
- **Catálogo, Estanterías, Lectura y Préstamos**:
  - Búsqueda parcial sin tildes (fragmentos dentro de palabras: «critura» encuentra «Escritura») por título, autor, editorial, ISBN (con o sin guiones) y etiquetas; la sinopsis se sigue buscando con **FTS5**.
  - **Búsqueda global** (`Ctrl/Cmd+K`, `/` o la lupa del header) con resultados agrupados: libros, autores, estanterías, etiquetas y préstamos activos.
  - **Estanterías** en árbol habitación → estante, con una página por estante (libros, inventario imprimible y "Agregar libro aquí").
  - **Etiquetas curadas**: un set común en español más las que crees a mano. **Ordenar categorías con IA** (Estanterías → Etiquetas) envía la biblioteca a Gemini (título, autores, año, temas y sinopsis) y propone cambios que revisas antes de guardar: *Reorganizar todo* corrige las etiquetas que no calzan y une las repetidas, sin tocar tus etiquetas propias; *Solo libros sin etiquetas* completa lo que falta. Los temas de los catálogos externos ya no crean etiquetas.
  - Múltiples ejemplares por libro con ubicación física, estado físico y propietario.
  - Registro personal de lectura por usuario (estado, calificación 1–5 estrellas, notas).
  - **Retirar** un libro a nombre de tu cuenta y devolverlo, o prestarlo a alguien sin cuenta.
  - Control de préstamos activos, alertas de vencimiento e historial de devoluciones.
- **Servidor MCP con OAuth 2.1** (`/api/mcp`):
  - Conecta Claude, Gemini o Antigravity a la biblioteca para buscar, agregar y editar libros, préstamos y lectura (sin borrados). Registro dinámico de clientes, PKCE S256 y revocación desde Ajustes. Ver [docs/MCP_SETUP.md](docs/MCP_SETUP.md).
- **Libros digitales multi-formato, Lector integrado, Send-to-Kindle y OPDS**:
  - Sube **EPUB, PDF, AZW3, MOBI, CBZ y FB2** sobre el mismo catálogo híbrido (solo físico, solo digital o ambos), con extracción automática de metadatos y portada.
  - Lector integrado en pantalla completa (`foliate-js` + `pdfjs-dist`) con TOC, temas Claro/Sepia/Oscuro, tipografía/zoom y progreso sincronizado por usuario.
  - Envío en 1 clic a Kindle por SMTP (EPUB con saneamiento UTF-8 y PDF) y catálogo **OPDS 1.2** (`/opds`) para KOReader y apps compatibles, con una contraseña por dispositivo. Ver [docs/EBOOKS_SETUP.md](docs/EBOOKS_SETUP.md).
- **Multiusuario familiar**:
  - Asistente inicial para crear la cuenta administradora; gestión de usuarios (`admin` / `member`) con contraseñas en `bcrypt` y sesiones JWT en cookie `httpOnly`.
  - Verificación en dos pasos (TOTP) opcional con códigos de recuperación, cierre de otras sesiones, límite de intentos y captcha opcional. Si alguien pierde su teléfono y sus códigos: `docker exec libreria-digital python -m app.cli disable-2fa <usuario>`. Para una contraseña olvidada: `docker exec -it libreria-digital python -m app.cli reset-password <usuario>`.
  - Detrás de un túnel usa `docker-compose.prod.yml` (red del host): con la red bridge de `docker-compose.yml` todas las visitas llegan con la misma IP y comparten el límite de intentos.

---

## Despliegue rápido con Docker

1. Crea tu archivo `.env` a partir de la plantilla:

```bash
cp .env.example .env
```

2. Edita `.env` y define una `SECRET_KEY` segura.
3. Construye y levanta el contenedor:

```bash
docker compose up -d --build
```

4. Abre `http://localhost:8080` (o tu dominio HTTPS) y completa el asistente inicial.

> [!IMPORTANT]
> **Acceso a la cámara en celulares**: `getUserMedia` requiere **HTTPS** (o `localhost`). Al acceder mediante tu dominio con HTTPS funcionará la cámara en vivo; si accedes por IP local HTTP (`http://192.168.x.x`), la pestaña **Foto (Sin ISBN)** seguirá funcionando mediante la cámara nativa del teléfono.

> [!NOTE]
> **Persistencia y respaldos**: Toda la base de datos (`/data/library.db`) y las portadas cacheadas (`/data/covers/*.webp`) se almacenan en la carpeta `./data` mapeada al contenedor.

---

## CI/CD y Despliegue en Servidor (GitHub Actions + GHCR + Tailscale SSH)

El flujo [.github/workflows/deploy.yml](.github/workflows/deploy.yml) ejecuta automáticamente en cada `push` a `main`:
1. **Pruebas Backend (`pytest`)** y **Build Frontend (`npm run build`)**.
2. **Build multi-arquitectura (`linux/arm64`, `linux/amd64`)** publicado en `ghcr.io/smokepythoncl/home-library:latest`.
3. **Despliegue automático por Tailscale SSH** (`100.68.42.14`) copiando [docker-compose.prod.yml](docker-compose.prod.yml) (configurado con `network_mode: host` para Docker `--bridge=none` en el Edge 50 Pro). El contenedor corre sin root (UID 5010), así que `./data` debe pertenecerle: en una instalación nueva, `mkdir -p data && chown -R 5010:5010 data`.
4. **Versiones fijas**: la imagen instala `backend/requirements.lock`. Tras cambiar `requirements.txt`, regenéralo con el comando de su cabecera. Una auditoría semanal avisa de vulnerabilidades conocidas.

### Configuración inicial en el servidor

```bash
mkdir -p ~/home-library && cd ~/home-library
# Crea .env basado en .env.example con SECRET_KEY y PORT (ej. 8080)
```

### Secrets en GitHub (`Settings > Secrets and variables > Actions`)

| Secret | Descripción | Requerido |
| :--- | :--- | :--- |
| `TS_OAUTH_CLIENT_ID` | Client ID OAuth de Tailscale (`tag:ci`) | Sí |
| `TS_OAUTH_SECRET` | Secret OAuth de Tailscale | Sí |
| `SSH_HOST` | IP Tailscale del servidor (por defecto `100.68.42.14`) | Opcional |
| `SSH_USER` | Usuario SSH en el servidor | Sí |
| `SSH_KEY` | Llave privada SSH autorizada en el servidor | Sí |
| `SSH_PORT` | Puerto SSH (por defecto `22`) | Opcional |
| `DEPLOY_PATH` | Carpeta en el servidor (ej. `/home/usuario/home-library`) | Sí |

---

## Variables de entorno (`.env`)

| Variable | Descripción | Valor por defecto |
| :--- | :--- | :--- |
| `SECRET_KEY` | Clave secreta para firmar tokens JWT | *(obligatorio cambiar en prod)* |
| `APP_NAME` | Título de la aplicación | `Librería Digital` |
| `DATA_DIR` | Ruta de datos dentro del contenedor | `/data` |
| `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET` | Captcha en el login desde internet (no en la red local) | *(vacío = sin captcha)* |
| `PUBLIC_URL` | URL pública HTTPS; issuer OAuth y resource del MCP | *(vacío = se infiere de los headers)* |
| `PORT` | Puerto expuesto en `docker-compose.yml` | `8080` |
| `GOOGLE_BOOKS_API_KEY` | API key opcional para mayor cuota en Google Books | *(vacío)* |
| `LOCAL_VLM_BASE_URL` | URL base de VLM local OpenAI-compatible (ej. `http://host.docker.internal:11434`) | *(vacío = usa RapidOCR)* |
| `LOCAL_VLM_API_KEY` | Token opcional del VLM local | *(vacío)* |
| `LOCAL_VLM_MODEL` | Nombre del modelo VLM | *(vacío)* |
| `GEMINI_API_KEY` | API key de Gemini para leer portadas (se intenta antes que el VLM local) | *(vacío = desactivado)* |
| `GEMINI_MODEL` | Modelo Gemini (Interactions API) | `gemini-helium` |
| `GEMINI_FALLBACK_MODEL` | Modelo de respaldo si el principal falla o no responde a tiempo | `gemini-3.5-flash-lite` |
| `GEMINI_TIMEOUT_SECONDS` | Tiempo máximo de espera de Gemini antes de pasar al siguiente motor | `25` |
| `MAX_EBOOK_MB` | Tamaño máximo por archivo digital subido (MB) | `150` |
| `SMTP_HOST` / `SMTP_PORT` | Servidor y puerto SMTP para Send-to-Kindle (ej. `smtp.gmail.com` / `587`) | *(vacío = desactivado)* |
| `SMTP_USER` / `SMTP_PASSWORD` | Credenciales SMTP (ej. Gmail App Password) | *(vacío)* |
| `SMTP_FROM` | Remitente autorizado en Amazon Send-to-Kindle (por defecto `SMTP_USER`) | *(vacío)* |
| `SMTP_MAX_ATTACHMENT_MB` | Límite de adjunto SMTP en MB (25 MB Gmail, hasta 50 MB Amazon) | `25` |

---

## Desarrollo local

### Backend (FastAPI — Python 3.12)

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
uvicorn app.main:app --reload --port 8000
```

Ejecutar suite de pruebas:

```bash
cd backend
python -m pytest -v
```

### Frontend (React + Vite + Tailwind v4)

```bash
cd frontend
npm install
npm run dev
```

Build de producción (PWA):

```bash
cd frontend
npm run build
```

---

## Estructura del proyecto

```text
├── backend/
│   ├── app/
│   │   ├── routers/         # Endpoints REST (auth, books, locations, tags, reading, loans, import_export, stats, search, oauth, mcp)
│   │   ├── mcp/             # Herramientas MCP (delegan en los handlers REST)
│   │   ├── services/        # Metadatos ISBN, visión (Gemini/VLM/RapidOCR), búsqueda, OAuth, Excel/CSV
│   │   ├── auth.py          # JWT, bcrypt y dependencias de rol
│   │   ├── config.py        # Configuración con pydantic-settings
│   │   ├── database.py      # SQLite WAL + FTS5 + triggers
│   │   ├── main.py          # App FastAPI + estáticos PWA
│   │   ├── models.py        # Modelos ORM SQLAlchemy
│   │   └── schemas.py       # Esquemas Pydantic
│   └── tests/               # Suite pytest
├── frontend/
│   ├── public/              # Manifest PWA e ícono
│   └── src/
│       ├── components/      # Layout responsivo, BookCard, IsbnScanner
│       ├── context/         # AuthContext, ThemeContext
│       └── pages/           # Catálogo, Escáner, Ficha, Préstamos, Estanterías, Import/Export, Ajustes
├── Dockerfile               # Build multi-etapa (Node 22 + Python 3.12 + modelos RapidOCR)
├── docker-compose.yml
└── .env.example
```

> El código original del prototipo CLI previo se conserva en la rama Git `legacy-backup`.
