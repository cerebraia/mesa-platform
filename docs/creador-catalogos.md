# Creador de catálogos — Decisiones y estado por fases

> Documento interno para mantener contexto entre conversaciones.
> Actualizar al completar cada fase.

---

## Fase 1 — Completada (SHA fb84f4f, 2026-12-18)

### Archivos creados
| Archivo | Propósito |
|---|---|
| `supabase/migrations/20261218000054_catalog_sessions.sql` | Tabla `catalog_sessions`, trigger updated_at, índices |
| `scripts/run-migration-054.ts` | Aplica la migración 054 |
| `src/app/api/admin/sessions/route.ts` | GET (listar) / POST (crear) sesiones |
| `src/app/api/admin/sessions/[id]/route.ts` | GET / PATCH / DELETE sesión individual |
| `src/app/api/admin/sessions/[id]/upload/route.ts` | POST upload de imagen por archivo |
| `src/app/api/admin/check-slug/route.ts` | GET disponibilidad de slug |
| `src/app/admin/catalogo-nuevo/page.tsx` | Server component, carga planes y sesión |
| `src/app/admin/catalogo-nuevo/wizard.tsx` | Client wizard (3 pasos) |
| `src/lib/catalog-session-utils.ts` | `sanitizeSessionFields` compartido |
| `tests/catalog-creator.test.ts` | 16 tests estáticos |

### Decisiones clave
- **Sin tienda pública en Fase 1.** `createRestaurantFull` no se llama. Las sesiones viven en `catalog_sessions`. La tienda se crea en Fase 3 (publicación).
- **Upload por archivo individual.** Cada POST a `/upload` procesa un solo archivo. El cliente hace N peticiones en paralelo. Fallo en uno ≠ bloqueo de los demás.
- **Procesamiento de imagen:** Sharp, fit `inside` en canvas 1080×1080, relleno del color de fondo configurado, conversión a WebP, lossless si hay alpha. No cover crop.
- **Originales preservados** en `product-images/sessions/{sessionId}/orig/`. Retención: se limpiarán en Fase 3 al finalizar la publicación o al archivar la sesión. No hay política automática todavía.
- **Aislamiento:** todas las rutas filtran por `created_by = user.id`. Un admin no puede ver ni modificar sesiones de otro.
- **Sin RLS** en `catalog_sessions` — el control es en la capa de servidor con `requireAdmin()`.
- **Slug reservado**: admin, panel, login, api, app, www, mail, r, preview.
- **Auto-guardado**: debounce de 2s al cambiar imágenes. Guardado explícito al pasar de paso.
- **El HTML `WaCatalog_Creador_Catalogos.html`** aún no estaba disponible al implementar; la adaptación visual se hará cuando esté en la raíz del proyecto.

### Pendientes de Fase 1
- [ ] **Adaptación visual al HTML de referencia**: cuando el archivo esté en `/WaCatalog_Creador_Catalogos.html`, revisar paso a paso la disposición, tipografías y micro-interacciones y ajustar el CSS y el wizard.
- [ ] **Reordenamiento con touch**: el drag-to-reorder de thumbnails usa eventos de mouse. En móvil hace falta `touch-action` o una librería de DnD. Pendiente para cuando se pruebe en dispositivo.
- [ ] **Logo / portada en Paso 1**: el wizard tiene colores pero no upload de logo todavía. Usar `/api/menu/upload` con `type=logo` una vez creada la sesión. Añadir en el Paso 1 junto al campo de colores.
- [ ] **Validación de slug en backend al guardar**: el PATCH no revalida el slug (solo lo almacena). La validación real ocurre cuando se llama a `createRestaurantFull`. Podría añadirse un check en PATCH.
- [ ] **Política de retención de originales**: definir cuándo se borran los archivos de `orig/`. Propuesta: al publicar exitosamente o al archivar la sesión tras N días.
- [ ] **Test de integración real** (requiere credenciales TEST_ADMIN): verificar que un non-admin recibe 401/403, que dos admins no se ven las sesiones entre sí, y que la subida de 20+ fotos funciona sin cortar la sesión.

---

## Fase 2 — Pendiente: Interpretación con IA y revisión editable

### Prerequisitos
- Fase 1 completada ✓
- Tabla `catalog_sessions.images` ya tiene las fotos procesadas.
- Tabla `catalog_sessions.client_brief` tiene el texto del cliente.

### Decisiones previas a implementar
1. **Proveedor de IA**: revisar si existe `ANTHROPIC_API_KEY` u otra clave en `.env.local`. Si sí, usar Anthropic Claude con vision. Si no, el módulo debe funcionar en modo manual con mensaje claro.
2. **Esquema de propuesta**: la IA devuelve un JSON validado con zod. Nunca se guarda sin pasar por el validador.
3. **Tabla de fichas**: añadir tabla `catalog_drafts` (o columna `drafts jsonb` en `catalog_sessions`). Propuesta: columna jsonb para mantener la migración simple.
4. **Prompt de IA**: enviar las imágenes procesadas (URL pública de Storage) + texto del cliente. El prompt debe incluir las reglas de no-inventar (ver PROMPT-INTEGRACION de Sexsite como referencia).
5. **Revisión editable**: componente de fichas con estado local, guardado por ficha en PATCH session.

### Nuevos archivos esperados
- `src/app/api/admin/sessions/[id]/analyze/route.ts` — POST invoca IA, valida, guarda en session.drafts
- `src/app/admin/catalogo-nuevo/review.tsx` — componente de revisión de fichas
- Columna `drafts jsonb` en `catalog_sessions` — migración 055

---

## Fase 3 — Pendiente: Vista previa, creación y publicación

### Prerequisitos
- Fase 2 completada
- Fichas confirmadas (status = "confirmed" en drafts)

### Decisiones previas a implementar
1. **Creación del restaurante**: llamar a `createRestaurantFull` de `src/lib/create-restaurant.ts` con los datos de la sesión. Manejar slug ya tomado con mensaje claro.
2. **Publicación idempotente**: cada ficha tiene un `draft_id` (UUID estable). `upsert_product` se usa con ese ID. Re-ejecutar no duplica.
3. **Vista previa**: iframe que apunta a `/r/{slug}/preview?session={id}` con un token de preview. Requiere que el catálogo esté en borrador.
4. **Publicación parcial**: fichas sin confirmar quedan en `is_published=false`. El admin puede publicarlas después desde el panel del restaurante.
5. **Vinculación del propietario**: si se capturó `owner_email`, llamar a `assignOwner` tras crear el restaurante.
6. **Limpieza**: mover la sesión a `status=published`, enlazar `restaurant_id`. Programar limpieza de archivos temporales.

### Nuevos archivos esperados
- `src/app/api/admin/sessions/[id]/publish/route.ts` — POST crea restaurante + productos
- `src/app/admin/catalogo-nuevo/preview.tsx` — componente de vista previa con iframe

---

## Variables de entorno necesarias

| Variable | Propósito | ¿Existe? |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | URL de Supabase | ✅ |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role para operaciones de admin | ✅ |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Anon key | ✅ |
| `MESA_DATABASE_URL` | Conexión directa PostgreSQL para migraciones | ✅ |
| `ANTHROPIC_API_KEY` | Para interpretación con IA en Fase 2 | ❓ verificar |

---

## Referencia de arquitectura

- **Auth guard**: `requireAdmin()` en `src/app/admin/actions.ts` — patrón a reutilizar.
- **Image pipeline**: `processImage()` en `src/lib/image-processing.ts` — Sharp, WebP, never upscale.
- **Restaurant creation**: `createRestaurantFull()` en `src/app/admin/actions.ts`.
- **Plan catalog**: `src/lib/plan-catalog.ts` — `PLAN_CATALOG` fuente de verdad UI.
- **Bucket product-images**: para fotos de sesión y productos finales.
- **Bucket restaurant-assets**: para logos, portadas y guías.
