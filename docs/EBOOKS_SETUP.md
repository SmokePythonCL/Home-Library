# Libros digitales, Lector integrado, Send-to-Kindle y OPDS

Home-Library soporta libros digitales en **EPUB, PDF, AZW3, MOBI, CBZ y FB2** sobre el mismo catálogo híbrido que tus libros físicos.

## 1. Formatos soportados

| Formato | Lectura en la app | Send to Kindle (SMTP) | Catálogo OPDS (KOReader / apps) |
| :--- | :---: | :---: | :---: |
| **EPUB** (`.epub`) | Sí (`foliate-js`) | Sí *(con saneamiento UTF-8)* | Sí |
| **PDF** (`.pdf`) | Sí (`pdfjs-dist`) | Sí | Sí |
| **AZW3 / MOBI** | Sí (`foliate-js`) | No *(retirado por Amazon)* | Sí |
| **CBZ** (cómics) | Sí (`foliate-js`) | No | Sí |
| **FB2** | Sí (`foliate-js`) | No | Sí |

- Un mismo libro puede tener ejemplares físicos y uno o más archivos digitales adjuntos.
- Los archivos con protección DRM o contraseña se rechazan al subir.
- Los archivos se guardan en `/data/ebooks` (persistidos en `./data/ebooks`) y se excluyen del respaldo semanal `.zip` para mantenerlo liviano.

## 2. Configurar Send to Kindle (SMTP)

Agrega tus credenciales SMTP al `.env` del servidor (por ejemplo con una **Contraseña de aplicación de Gmail** o **Resend SMTP**):

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=tu-correo@gmail.com
SMTP_PASSWORD=xxxx xxxx xxxx xxxx
SMTP_FROM=tu-correo@gmail.com
SMTP_USE_TLS=true
SMTP_MAX_ATTACHMENT_MB=25
```

1. En **Amazon** (`amazon.com/mycd` → *Preferencias* → *Configuración de documentos personales*):
   - Agrega el correo exacto de `SMTP_FROM` en la **Lista de correos electrónicos aprobados para documentos personales** (Amazon exige la dirección completa, no solo el dominio).
   - Copia tu dirección `@kindle.com`.
2. En **Librería Digital → Ajustes → Kindle y catálogo OPDS**, guarda tu correo `@kindle.com` (cada usuario familiar puede configurar el suyo).
3. En la ficha de cualquier libro con EPUB o PDF (o desde la barra superior del lector), pulsa **Kindle**.

> [!NOTE]
> Gmail limita los adjuntos a **25 MB** y Amazon Send-to-Kindle por correo a **50 MB**. Si usas un servidor SMTP que permita hasta 50 MB, sube `SMTP_MAX_ATTACHMENT_MB=50`. Para archivos más grandes, descárgalos y súbelos en `amazon.com/sendtokindle` (hasta 200 MB).

## 3. Catálogo OPDS 1.2 (KOReader y apps de lectura)

La biblioteca expone un catálogo **OPDS 1.2** en `/opds` autenticado con **HTTP Basic Auth**. Cada lector usa tu usuario y **su propia contraseña**: la de tu cuenta no sirve aquí, porque se saltaría el captcha y la verificación en dos pasos. Sin dispositivos agregados, el catálogo queda cerrado.

1. En **Ajustes → Kindle y catálogo OPDS**, escribe un nombre (por ejemplo «Kobo») y pulsa **Agregar dispositivo**.
2. Copia la contraseña en el lector; se muestra una sola vez. Mayúsculas, espacios y guiones no importan.
3. Si pierdes el lector, quítalo ahí mismo. Cambiar la contraseña de tu cuenta también los desconecta a todos.

- **URL**: `https://tu-dominio.cl/opds` (copiable en **Ajustes → Kindle y catálogo OPDS**).
- **KOReader**: Menú → *Buscar* → *Catálogo OPDS* → `+` → pega la URL, tu usuario y la contraseña del dispositivo.
- **Cloudflare Access**: si el hostname está detrás de Cloudflare Access, agrega una regla **Bypass** para `/opds*` (igual que para `/api/mcp`). Las portadas del feed se sirven en `/opds/cover/{book_id}` con Basic Auth, por lo que cargan normalmente en KOReader.
