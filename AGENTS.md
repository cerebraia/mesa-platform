<!-- BEGIN:project-rules -->

## Identidad visual por tienda

Todo cambio en catálogo público, carrito o componentes compartidos debe respetar la identidad visual configurada para cada tienda. Los estilos de la plataforma Wa Catalog deben quedar separados de los estilos públicos de los clientes. Una modificación funcional del carrito no autoriza cambios en cabecera, tipografía, colores, tarjetas o layout del catálogo. Los componentes nuevos deben consumir el tema de la tienda y mantener sus estilos acotados. No se deben sobrescribir configuraciones visuales de clientes para resolver problemas de presentación. Antes de publicar cambios compartidos, verificar tiendas con identidades diferentes y ambos modos de checkout. Si no se realiza verificación visual, debe constar como pendiente y no declararse resuelta una regresión visual.

**Reglas técnicas clave:**

1. Toda columna nueva en `restaurant_config` que se incluya en el `SELECT` anon de `page.tsx` DEBE tener `GRANT SELECT (<col>) ON restaurant_config TO anon` en la misma migración. Sin el grant, PostgreSQL deniega la query completa → `config = null` → todas las tiendas caen al color de plataforma (`#703BE6`).

2. Componentes con `createPortal` renderizan fuera del árbol del catálogo. No tienen acceso a las variables CSS `--menu-primary` del div raíz. Usar `primaryColor` como inline style o prop explícita.

3. Texto de UI compartido ("Ver pedido", "Ver carrito") afecta a todas las tiendas del modo activo. Hacer condicional el texto entre modos cuando el comportamiento difiere.

4. Clases CSS de nuevos componentes deben usar variables del sistema (`var(--ink)`, `var(--muted)`, `var(--border)`, `var(--menu-primary)`) en lugar de colores hardcodeados.

## Cómo ejecutar las comprobaciones de tema

```bash
# Suite completa (incluye tema, grants, catbar, analytics, pricing)
npm test

# Solo tema e identidad visual
npm run test:theme

# Typecheck + build (detecta errores de compilación)
npm run typecheck && npm run build
```

Los tests de tema (`catalog-theme.test.ts`) verifican estáticamente:
- Que cada columna nueva en el SELECT anon tenga su GRANT correspondiente.
- Que las reglas CSS del catálogo no usen `var(--purple)` directamente.
- Que `CheckoutForm` use `var(--menu-primary, var(--purple))` en radio buttons.
- Que los portales reciban `primaryColor` como prop explícita.
- Que dos tiendas con colores distintos produzcan `menuVars` independientes.

**CI**: `.github/workflows/ci.yml` ejecuta typecheck + tests + build en cada push/PR.
**Protección de rama**: no está configurada en GitHub. Los tests fallan la pipeline pero
no bloquean el merge automáticamente. Para bloquearlo, activar en GitHub →
Settings → Branches → main → "Require status checks to pass before merging".

**Verificación visual** (no automatizada, hacer tras cada cambio en catálogo):
- `/r/bade-essence` → marrón #271c14, fondo #f9f6eb
- `/r/danash-shop`  → dorado #B99042, fondo #FAF9F5, fuente Nunito
- `/r/sexsiteccs`   → rosa #ED1375, sin precios visibles

## Migraciones de base de datos

- Cada columna nueva en tablas leídas por `anon` requiere `GRANT SELECT` explícito en la misma migración.
- Verificar `information_schema.column_privileges` tras aplicar para confirmar grants activos.
- No usar `SELECT *` con rol anon; usar listas explícitas de columnas.
- No ejecutar migraciones destructivas en producción sin autorización específica.

<!-- END:project-rules -->

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
